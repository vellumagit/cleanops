/**
 * The same-day reminder text, through its real cron route against a real
 * database behind the real PostgREST. Only Twilio is caught instead of
 * called: every gate in sendOrgSms (the company's switches, opt-in, the
 * ledger) is the real one.
 *
 * The clock is fixed at 11:00 AM in America/Regina, so a 1:00 PM visit is
 * exactly two hours away.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPostgrest, startApi, type Api } from "./api";
import { addClient, addOrg } from "./harness";

const outbox = vi.hoisted(() => ({ sms: [] as Array<{ to: string; body: string }>, fail: false }));
vi.mock("@/lib/twilio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/twilio")>()),
  sendSms: async (to: string, body: string) => {
    if (outbox.fail) return { ok: false, error: "timed out" };
    outbox.sms.push({ to, body });
    return { ok: true, sid: "SM_test", status: "sent", segments: 1 };
  },
}));

const SECRET = "same-day-texts-test-cron-secret";
const TZ = "America/Regina";
let api: Api;
let restoreEnv: () => void;
let previousSecret: string | undefined;

beforeAll(async () => {
  if (!hasPostgrest) return;
  api = await startApi();
  restoreEnv = api.useAsSupabase();
  previousSecret = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
}, 240_000);
afterAll(async () => {
  if (previousSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousSecret;
  restoreEnv?.();
  await api?.stop();
});

/** `hhmm` in Regina on the fixed day (or `days` after it). */
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const at = (hhmm: string, days = 0) =>
  new Date(Date.parse(`${today}T${hhmm}:00-06:00`) + days * 86_400_000).toISOString();

beforeEach(() => {
  outbox.sms.length = 0;
  outbox.fail = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("11:00")));
});
afterEach(() => vi.useRealTimers());

type Settings = Record<string, unknown>;
async function company(
  settings: Settings = { same_day_reminder_sms: { enabled: true } },
  opts: { master?: boolean; sms?: boolean; houseDefault?: string } = {},
): Promise<string> {
  const org = await addOrg(api.sql, "Velluma");
  await api.sql(
    `update public.organizations
        set name = 'Velluma', timezone = $2, automations_enabled = $3, automation_settings = $4::jsonb,
            sms_enabled = $5, sms_from_number = '+15005550006', billing_override = 'comp',
            default_contact_preference = $6
      where id = $1`,
    [org, TZ, opts.master ?? true, JSON.stringify(settings), opts.sms ?? true, opts.houseDefault ?? "both"],
  );
  return org;
}

let seq = 0;
async function visit(
  org: string,
  start: string,
  opts: {
    status?: string;
    optedIn?: boolean;
    overrides?: Settings;
    preference?: string;
    created?: string;
    client?: { id: string; phone: string };
  } = {},
): Promise<{ booking: string; client: string; phone: string }> {
  const phone = opts.client?.phone ?? `+1780555${String(1000 + ++seq)}`;
  const client = opts.client?.id ?? (await addClient(api.sql, org, `Client ${seq}`));
  await api.sql(
    `update public.clients set phone = $2, sms_opted_in = $3, contact_preference = $4, contact_overrides = $5::jsonb where id = $1`,
    [client, phone, opts.optedIn ?? true, opts.preference ?? "inherit", JSON.stringify(opts.overrides ?? {})],
  );
  const [b] = await api.sql<{ id: string }>(
    `insert into public.bookings (organization_id, client_id, scheduled_at, duration_minutes, service_type, status, created_at)
     values ($1, $2, $3::timestamptz, 120, 'standard', $4::public.booking_status, $5::timestamptz) returning id`,
    [org, client, start, opts.status ?? "confirmed", opts.created ?? at("09:00", -3)],
  );
  return { booking: b.id, client, phone };
}

async function run(): Promise<Record<string, unknown>> {
  const { GET } = await import("@/app/api/cron/same-day-texts/route");
  const res = await GET(
    new Request("https://sollos3.com/api/cron/same-day-texts", { headers: { authorization: `Bearer ${SECRET}` } }),
  );
  expect(res.status, api.log()).toBe(200);
  return (await res.json()) as Record<string, unknown>;
}
const textsTo = (phone: string) => outbox.sms.filter((s) => s.to === phone);

describe.skipIf(!hasPostgrest)("same-day reminder text", { timeout: 120_000 }, () => {
  it("texts the client two hours before, once however often the cron runs", async () => {
    const org = await company();
    const v = await visit(org, at("13:00"));
    const later = await visit(org, at("14:00"));

    await run();
    expect(outbox.sms).toEqual([
      {
        to: v.phone,
        body: "Hi, this is Velluma checking in. Your clean is scheduled for 1:00 PM today. See you then! Reply STOP to opt out.",
      },
    ]);
    vi.setSystemTime(new Date(at("11:15")));
    await run();
    expect(outbox.sms).toHaveLength(1);
    expect(textsTo(later.phone), "not due for another 45 minutes").toEqual([]);
  });

  it("is off until an owner turns it on, and off when texting or automations are", async () => {
    const visits = [
      await visit(await company({}), at("13:00")),
      await visit(await company({ booking_reminder_client_sms: { enabled: true } }), at("13:00")),
      await visit(await company(undefined, { master: false }), at("13:00")),
      await visit(await company(undefined, { sms: false }), at("13:00")),
    ];
    await run();
    for (const v of visits) expect(textsTo(v.phone)).toEqual([]);
  });

  it("leaves alone anyone who hasn't opted in, gets email only, or has this one muted", async () => {
    const org = await company();
    const visits = [
      await visit(org, at("13:00"), { optedIn: false }),
      await visit(org, at("13:00"), { preference: "do_not_contact" }),
      await visit(org, at("13:00"), { preference: "custom", overrides: { booking: "email" } }),
      await visit(org, at("13:00"), { preference: "custom", overrides: { booking: "both", muted_events: ["same_day_reminder"] } }),
      // Muted while still following the company's default.
      await visit(org, at("13:00"), { overrides: { muted_events: ["same_day_reminder"] } }),
      await visit(await company(undefined, { houseDefault: "email" }), at("13:00")),
    ];
    await run();
    for (const v of visits) expect(textsTo(v.phone)).toEqual([]);
  });

  it("only confirmed visits: not pending, under way, done or cancelled", async () => {
    const org = await company();
    const visits = [];
    for (const status of ["pending", "in_progress", "completed", "cancelled"])
      visits.push(await visit(org, at("13:00"), { status: status === "in_progress" || status === "completed" ? "confirmed" : status }).then(async (v) => {
        // The database refuses to insert a future visit as started, so set it after.
        if (status === "in_progress" || status === "completed")
          await api.sql("update public.bookings set status = $2::public.booking_status where id = $1", [v.booking, status]);
        return v;
      }));
    await run();
    for (const v of visits) expect(textsTo(v.phone)).toEqual([]);
  });

  it("waits out quiet hours, and honours the company's own times", async () => {
    vi.setSystemTime(new Date(at("07:15")));
    const usual = await visit(await company(), at("09:00"));
    const early = await visit(
      await company({ same_day_reminder_sms: { enabled: true, lead_minutes: 180, quiet_until_hour: 7 } }),
      at("10:00"),
    );
    const late = await visit(
      await company({ same_day_reminder_sms: { enabled: true, quiet_until_hour: 10 } }),
      at("11:30"),
    );
    await run();
    expect(textsTo(usual.phone)).toEqual([]);
    expect(textsTo(early.phone)).toHaveLength(1);
    vi.setSystemTime(new Date(at("08:00")));
    await run();
    expect(textsTo(usual.phone)).toHaveLength(1);
    vi.setSystemTime(new Date(at("09:45")));
    await run();
    expect(textsTo(late.phone)).toEqual([]);
    vi.setSystemTime(new Date(at("10:00")));
    await run();
    expect(textsTo(late.phone)).toHaveLength(1);
  });

  it("a visit moved to later today is texted again for its new time, unless a text just said so", async () => {
    const org = await company();
    const moved = await visit(org, at("13:00"));
    await run();
    expect(textsTo(moved.phone)).toHaveLength(1);
    await api.sql("update public.bookings set scheduled_at = $2::timestamptz where id = $1", [moved.booking, at("16:00")]);
    vi.setSystemTime(new Date(at("14:00")));
    await run();
    expect(textsTo(moved.phone).map((s) => s.body.includes("4:00 PM"))).toEqual([false, true]);

    const told = await visit(org, at("16:00"));
    await api.sql(
      `insert into public.sms_messages (organization_id, direction, to_number, body, segments, status, automation_key, created_at)
       values ($1, 'outbound', $2, 'moved', 1, 'sent', 'booking_rescheduled_sms', $3::timestamptz)`,
      [org, told.phone, at("13:30")],
    );
    await run();
    expect(textsTo(told.phone)).toEqual([]);
  });

  it("two visits for one client at the same time are one text", async () => {
    const org = await company();
    const a = await visit(org, at("13:00"));
    await visit(org, at("13:00"), { client: { id: a.client, phone: a.phone } });
    await run();
    await run();
    expect(textsTo(a.phone)).toHaveLength(1);
  });

  it("skips a visit booked after its text was due", async () => {
    const v = await visit(await company(), at("12:30"), { created: at("10:50") });
    await run();
    expect(textsTo(v.phone)).toEqual([]);
  });

  it("a send that fails is not tried again: it may have gone through", async () => {
    const v = await visit(await company(), at("13:00"));
    outbox.fail = true;
    await run();
    outbox.fail = false;
    vi.setSystemTime(new Date(at("11:15")));
    await run();
    expect(textsTo(v.phone)).toEqual([]);
  });

  it("refuses a caller without the cron secret", async () => {
    const { GET } = await import("@/app/api/cron/same-day-texts/route");
    const res = await GET(new Request("https://sollos3.com/api/cron/same-day-texts"));
    expect(res.status).toBe(401);
  });
});
