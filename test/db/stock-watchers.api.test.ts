/**
 * Supply alerts for someone outside the company (a host, a client), and the
 * cleaner's Supplies screen, pressed against a real database behind the real
 * PostgREST. Outbound email and texts are caught instead of sent.
 *
 *   the office adds a person to an item     they are asked, once; nothing else goes
 *   the person says yes from their link     email or text, their choice
 *   the count crosses to low                one message; none while it stays low
 *   the person stops                        from the link, or by replying STOP
 *   a cleaner changes a count               only with the company's switch on
 *
 * The rule under all of it: the office chooses who is ASKED, never who is
 * told. Only the person's own answer turns the messages on.
 */
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPostgrest, startApi, type Api } from "./api";
import { addClient, addMember, addOrg, type Member } from "./harness";
import { request } from "./next-stubs";

type Mail = { to: string; subject: string; text?: string; html?: string };
const outbox = vi.hoisted(() => ({ email: [] as Mail[], sms: [] as Array<{ to: string; body: string }> }));
vi.mock("next/headers", async () => (await import("./next-stubs")).nextHeaders());
vi.mock("next/cache", async () => (await import("./next-stubs")).nextCache());
vi.mock("next/navigation", async () => (await import("./next-stubs")).nextNavigation());
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  ...(await import("./next-stubs")).nextServer(),
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendOrgEmail: async (_o: string, a: Mail) => {
    outbox.email.push(a);
    return true;
  },
  sendOrgEmailDetailed: async (_o: string, a: Mail) => {
    outbox.email.push(a);
    return { ok: true };
  },
}));
vi.mock("@/lib/twilio", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/twilio")>()),
  sendSms: async (to: string, body: string) => {
    outbox.sms.push({ to, body });
    return { ok: true, sid: "SM_test", status: "sent", segments: 1 };
  },
}));

const TOKEN = "test-twilio-auth-token";
const HOST = "sms.test.local";
let api: Api;
let restoreEnv: () => void;
const savedToken = process.env.TWILIO_AUTH_TOKEN;

beforeAll(async () => {
  if (!hasPostgrest) return;
  api = await startApi();
  restoreEnv = api.useAsSupabase();
  process.env.TWILIO_AUTH_TOKEN = TOKEN;
}, 240_000);

afterAll(async () => {
  if (savedToken === undefined) delete process.env.TWILIO_AUTH_TOKEN;
  else process.env.TWILIO_AUTH_TOKEN = savedToken;
  restoreEnv?.();
  await api?.stop();
});

beforeEach(() => {
  request.cookies = [];
  request.after = [];
  outbox.email.length = 0;
  outbox.sms.length = 0;
});

async function as<T>(m: Member | null, press: () => Promise<T>): Promise<T | { redirected: string }> {
  request.cookies = m ? api.sessionCookies(m.userId) : [];
  try {
    return await press();
  } catch (err) {
    const r = /^redirected to (.*)$/.exec(err instanceof Error ? err.message : "");
    if (r) return { redirected: r[1] };
    throw err;
  } finally {
    request.cookies = [];
  }
}

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

type Co = { org: string; number: string; owner: Member; cleaner: Member };
let n = 0;
async function company(opts: { sms?: boolean; cleanersUpdate?: boolean } = {}): Promise<Co> {
  const org = await addOrg(api.sql, "Brightside");
  const number = `+1587556${String(1000 + ++n)}`;
  await api.sql(
    `update public.organizations
        set name = 'Brightside Cleaning', sms_enabled = $2, sms_from_number = $3, billing_override = 'comp',
            automation_settings = $4::jsonb
      where id = $1`,
    [org, opts.sms ?? false, number, JSON.stringify(opts.cleanersUpdate ? { cleaners_update_supplies: { enabled: true } } : {})],
  );
  return { org, number, owner: await addMember(api.sql, org, "owner", "Owner"), cleaner: await addMember(api.sql, org, "employee", "Cleaner") };
}

async function item(org: string, name: string, quantity: number, threshold: number): Promise<string> {
  const [row] = await api.sql<{ id: string }>(
    "insert into public.inventory_items (organization_id, name, category, quantity, reorder_threshold) values ($1, $2, 'consumable', $3, $4) returning id",
    [org, name, quantity, threshold],
  );
  return row.id;
}

const contacts = (org: string) =>
  api.sql<{ id: string; name: string; email: string | null; phone: string | null; status: string; channel: string | null; invite_via: string | null }>(
    "select id, name, email, phone, status, channel, invite_via from public.stock_contacts where organization_id = $1 order by created_at",
    [org],
  );
const qty = async (id: string) => (await api.sql<{ quantity: number }>("select quantity from public.inventory_items where id = $1", [id]))[0].quantity;

/** The office saves the item's form with a new count. */
async function officeSaves(c: Co, id: string, name: string, quantity: number, threshold: number) {
  const { updateInventoryAction } = await import("@/app/app/inventory/actions");
  return as(c.owner, () =>
    updateInventoryAction(id, {}, form({ name, category: "consumable", quantity: String(quantity), reorder_threshold: String(threshold), assigned_to: "", notes: "" })),
  );
}

async function addTyped(c: Co, itemId: string, fields: { name: string; email?: string; phone?: string }, who: Member = c.owner) {
  const { addWatcherAction } = await import("@/app/app/inventory/watcher-actions");
  return as(who, () => addWatcherAction(itemId, {}, form({ name: fields.name, email: fields.email ?? "", phone: fields.phone ?? "" })));
}

async function tokenFor(contactId: string) {
  const { stockLinkToken } = await import("@/lib/stock-alerts");
  return stockLinkToken(contactId);
}

let sid = 0;
async function text(fields: { From: string; To: string; Body: string }) {
  const { POST } = await import("@/app/api/sms/inbound/route");
  const params = new URLSearchParams({ MessageSid: `SMstock${++sid}`, ...fields });
  const sorted = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const signature = createHmac("sha1", TOKEN)
    .update(`https://${HOST}/api/sms/inbound` + sorted.map(([k, v]) => k + v).join(""))
    .digest("base64");
  const res = await POST(
    new Request(`https://${HOST}/api/sms/inbound`, {
      method: "POST",
      headers: { host: HOST, "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature, "x-forwarded-for": "203.0.113.9" },
      body: params.toString(),
    }) as never,
  );
  return res.status;
}

describe.skipIf(!hasPostgrest)("supply alerts for someone outside the company", { timeout: 120_000 }, () => {
  it("asks by email, tells nobody until they say yes, then tells them once each time it goes low", async () => {
    const c = await company();
    const rolls = await item(c.org, "Toilet paper", 10, 4);

    expect(await addTyped(c, rolls, { name: "Pia Host", email: "Pia@Example.test" }), api.log()).toMatchObject({ ok: expect.any(String) });
    const [pia] = await contacts(c.org);
    expect(pia).toMatchObject({ name: "Pia Host", email: "pia@example.test", status: "invited", channel: null, invite_via: "email" });
    const token = await tokenFor(pia.id);
    expect(outbox.email).toHaveLength(1);
    expect(outbox.email[0].to).toBe("pia@example.test");
    expect(`${outbox.email[0].text} ${outbox.email[0].html}`).toContain(`/supplies/${token}`);

    // Asked, not answered: going low tells the office and nobody outside.
    outbox.email.length = 0;
    await officeSaves(c, rolls, "Toilet paper", 3, 4);
    expect(outbox.email.filter((e) => e.to === "pia@example.test")).toEqual([]);
    await officeSaves(c, rolls, "Toilet paper", 10, 4);

    // Her page shows her items and nothing else in the stockroom.
    await item(c.org, "Bleach (office only)", 1, 5);
    const { stockPageByToken, answerStockInvite } = await import("@/lib/stock-alerts");
    const page = await stockPageByToken(token);
    expect(page?.items.map((i) => i.name)).toEqual(["Toilet paper"]);

    // Yes, by email.
    const { suppliesAnswerAction, suppliesStopAction } = await import("@/app/supplies/[token]/actions");
    expect(await suppliesAnswerAction({}, form({ token, channel: "email", email: "pia@example.test" }))).toMatchObject({ ok: expect.any(String) });
    expect((await contacts(c.org))[0]).toMatchObject({ status: "active", channel: "email" });

    // Still above the level: nothing. Crossing it: one. Staying low: none.
    outbox.email.length = 0;
    await officeSaves(c, rolls, "Toilet paper", 6, 4);
    expect(outbox.email).toEqual([]);
    await officeSaves(c, rolls, "Toilet paper", 4, 4);
    const toPia = () => outbox.email.filter((e) => e.to === "pia@example.test");
    expect(toPia()).toHaveLength(1);
    expect(toPia()[0].subject).toContain("Toilet paper");
    expect(`${toPia()[0].text} ${toPia()[0].html}`).toContain(`/supplies/${token}`);
    await officeSaves(c, rolls, "Toilet paper", 2, 4);
    await officeSaves(c, rolls, "Toilet paper", 2, 4);
    expect(toPia()).toHaveLength(1);

    // Restocked, then low again: told again.
    await officeSaves(c, rolls, "Toilet paper", 12, 4);
    await officeSaves(c, rolls, "Toilet paper", 1, 4);
    expect(toPia()).toHaveLength(2);

    // She stops from the link. The office asking again does not undo that.
    expect(await suppliesStopAction({}, form({ token }))).toMatchObject({ ok: expect.any(String) });
    await officeSaves(c, rolls, "Toilet paper", 12, 4);
    await officeSaves(c, rolls, "Toilet paper", 1, 4);
    expect(toPia()).toHaveLength(2);
    const { resendWatcherInviteAction } = await import("@/app/app/inventory/watcher-actions");
    const again = await as(c.owner, () => resendWatcherInviteAction(rolls, {}, form({ contact_id: pia.id })));
    expect(again).toMatchObject({ error: expect.any(String) });
    expect((await contacts(c.org))[0].status).toBe("stopped");

    // Only she turns it back on.
    expect(await answerStockInvite(token, { channel: "email", email: "pia@example.test" })).toEqual({ ok: true });
    expect((await contacts(c.org))[0].status).toBe("active");
  });

  it("a made-up or altered link opens nothing and changes nothing", async () => {
    const c = await company();
    const rolls = await item(c.org, "Paper towel", 10, 4);
    await addTyped(c, rolls, { name: "Host", email: "host@example.test" });
    const [host] = await contacts(c.org);
    const token = await tokenFor(host.id);
    const { stockPageByToken, answerStockInvite, stopStockAlerts } = await import("@/lib/stock-alerts");

    const forged = [`s1.${host.id}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`, `s1.${host.id}.`, host.id, token.slice(0, -2) + "zz", ""];
    for (const bad of forged) {
      expect(await stockPageByToken(bad), bad).toBeNull();
      expect((await answerStockInvite(bad, { channel: "email", email: "x@example.test" })).ok, bad).toBe(false);
      expect((await stopStockAlerts(bad)).ok, bad).toBe(false);
    }
    expect((await contacts(c.org))[0]).toMatchObject({ status: "invited", email: "host@example.test" });
  });

  it("a cleaner cannot add, remove or re-ask anyone, and one company cannot attach to another's item", async () => {
    const a = await company();
    const b = await company();
    const rolls = await item(a.org, "Soap", 10, 4);

    expect(await addTyped(a, rolls, { name: "Sneaky", email: "sneaky@example.test" }, a.cleaner)).toMatchObject({ error: expect.any(String) });
    expect(await addTyped(b, rolls, { name: "Other co", email: "other@example.test" })).toMatchObject({ error: expect.any(String) });
    expect(await contacts(a.org)).toEqual([]);
    expect(await contacts(b.org)).toEqual([]);
    expect(outbox.email).toEqual([]);

    await addTyped(a, rolls, { name: "Host", email: "host@example.test" });
    const [host] = await contacts(a.org);
    const { removeWatcherAction } = await import("@/app/app/inventory/watcher-actions");
    expect(await as(a.cleaner, () => removeWatcherAction(rolls, {}, form({ contact_id: host.id })))).toMatchObject({ error: expect.any(String) });
    expect(await as(b.owner, () => removeWatcherAction(rolls, {}, form({ contact_id: host.id })))).toMatchObject({ error: expect.any(String) });
    expect(await contacts(a.org)).toHaveLength(1);

    // A cleaner reading the tables as themselves sees no outside people.
    const { createSupabaseServerClient } = await import("@/lib/supabase/server");
    const read = async (m: Member) =>
      as(m, async () => {
        const supabase = await createSupabaseServerClient();
        const { data, error } = await supabase.from("stock_contacts" as never).select("id");
        return error ? `error: ${error.message}` : (data ?? []).length;
      });
    expect(await read(a.cleaner)).toBe(0);
    expect(await read(b.owner)).toBe(0);
    expect(await read(a.owner)).toBe(1);
  });

  it("picks a client, asks them once across two items, and removal forgets an unanswered person", async () => {
    const c = await company();
    const client = await addClient(api.sql, c.org, "Dana");
    await api.sql("update public.clients set name = 'Dana Lee', email = 'dana@example.test' where id = $1", [client]);
    const rolls = await item(c.org, "Toilet paper", 10, 4);
    const soap = await item(c.org, "Hand soap", 10, 2);
    const { addWatcherAction, removeWatcherAction } = await import("@/app/app/inventory/watcher-actions");

    expect(await as(c.owner, () => addWatcherAction(rolls, {}, form({ client_id: client }))), api.log()).toMatchObject({ ok: expect.any(String) });
    expect(await as(c.owner, () => addWatcherAction(soap, {}, form({ client_id: client })))).toMatchObject({ ok: expect.any(String) });
    // Adding the same person to the same item twice is refused, not doubled.
    expect(await as(c.owner, () => addWatcherAction(soap, {}, form({ client_id: client })))).toMatchObject({ error: expect.any(String) });
    const people = await contacts(c.org);
    expect(people).toHaveLength(1);
    expect(people[0]).toMatchObject({ name: "Dana Lee", email: "dana@example.test", status: "invited" });
    expect(outbox.email).toHaveLength(1);
    const links = () => api.sql("select id from public.inventory_item_watchers where organization_id = $1", [c.org]);
    expect(await links()).toHaveLength(2);

    await as(c.owner, () => removeWatcherAction(rolls, {}, form({ contact_id: people[0].id })));
    expect(await contacts(c.org)).toHaveLength(1);
    await as(c.owner, () => removeWatcherAction(soap, {}, form({ contact_id: people[0].id })));
    expect(await links()).toEqual([]);
    expect(await contacts(c.org)).toEqual([]);
  });

  it("by text: one invitation, YES turns it on, the alert is a text, STOP ends it", async () => {
    const c = await company({ sms: true });
    const rolls = await item(c.org, "Toilet paper", 10, 4);

    expect(await addTyped(c, rolls, { name: "Sam Host", phone: "(403) 555-0188" }), api.log()).toMatchObject({ ok: expect.any(String) });
    const [sam] = await contacts(c.org);
    expect(sam).toMatchObject({ status: "invited", invite_via: "sms", email: null });
    expect(outbox.sms).toHaveLength(1);
    expect(outbox.sms[0].to).toBe("+14035550188");
    expect(outbox.sms[0].body).toContain(`/supplies/${await tokenFor(sam.id)}`);
    expect(outbox.sms[0].body).toContain("Brightside Cleaning");

    // Low before the answer: no text.
    await officeSaves(c, rolls, "Toilet paper", 2, 4);
    expect(outbox.sms).toHaveLength(1);
    await officeSaves(c, rolls, "Toilet paper", 10, 4);

    expect(await text({ From: "+14035550188", To: c.number, Body: "YES" })).toBe(200);
    expect((await contacts(c.org))[0]).toMatchObject({ status: "active", channel: "sms" });

    outbox.sms.length = 0;
    await officeSaves(c, rolls, "Toilet paper", 3, 4);
    const alerts = () => outbox.sms.filter((s) => s.to === "+14035550188" && s.body.includes("Toilet paper"));
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].body).toContain("3");

    expect(await text({ From: "+14035550188", To: c.number, Body: "STOP" })).toBe(200);
    expect((await contacts(c.org))[0].status).toBe("stopped");
    await officeSaves(c, rolls, "Toilet paper", 10, 4);
    await officeSaves(c, rolls, "Toilet paper", 1, 4);
    expect(alerts()).toHaveLength(1);

    // Someone else's STOP to another company's line touches nobody here.
    const other = await company({ sms: true });
    const theirs = await item(other.org, "Soap", 10, 4);
    await addTyped(other, theirs, { name: "Sam again", phone: "403-555-0188" });
    await text({ From: "+14035550188", To: other.number, Body: "YES" });
    expect((await contacts(other.org))[0].status).toBe("active");
    expect((await contacts(c.org))[0].status).toBe("stopped");
  });

  it("a company with texting off cannot ask by text, and its person cannot choose text", async () => {
    const c = await company({ sms: false });
    const rolls = await item(c.org, "Toilet paper", 10, 4);
    expect(await addTyped(c, rolls, { name: "No email", phone: "403 555 0190" })).toMatchObject({ error: expect.any(String) });
    expect(outbox.sms).toEqual([]);

    await addTyped(c, rolls, { name: "Has email", email: "has@example.test" });
    const has = (await contacts(c.org)).find((p) => p.email === "has@example.test")!;
    const { answerStockInvite } = await import("@/lib/stock-alerts");
    expect((await answerStockInvite(await tokenFor(has.id), { channel: "sms", phone: "403 555 0191" })).ok).toBe(false);
    expect((await contacts(c.org)).find((p) => p.id === has.id)!.status).toBe("invited");
  });
});

describe.skipIf(!hasPostgrest)("the cleaner's Supplies screen", { timeout: 120_000 }, () => {
  it("does nothing until the company turns it on", async () => {
    const c = await company();
    const rolls = await item(c.org, "Toilet paper", 10, 4);
    const { setSupplyCountAction, markSupplyLowAction } = await import("@/app/field/supplies/actions");
    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 10, 9))).toMatchObject({ ok: false });
    expect(await as(c.cleaner, () => markSupplyLowAction(rolls))).toMatchObject({ ok: false });
    expect(await qty(rolls)).toBe(10);
  });

  it("changes the count, writes who did it, and a cross to low tells the outside person once", async () => {
    const c = await company({ cleanersUpdate: true });
    const rolls = await item(c.org, "Toilet paper", 6, 4);
    await addTyped(c, rolls, { name: "Pia", email: "pia@example.test" });
    const [pia] = await contacts(c.org);
    const { answerStockInvite } = await import("@/lib/stock-alerts");
    await answerStockInvite(await tokenFor(pia.id), { channel: "email", email: "pia@example.test" });
    outbox.email.length = 0;
    const { setSupplyCountAction, markSupplyLowAction } = await import("@/app/field/supplies/actions");
    const toPia = () => outbox.email.filter((e) => e.to === "pia@example.test");

    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 6, 5)), api.log()).toMatchObject({ ok: true, quantity: 5, low: false });
    expect(toPia()).toEqual([]);

    // A stale screen is told to look again; the count is not written over.
    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 6, 5))).toMatchObject({ ok: false });
    expect(await qty(rolls)).toBe(5);

    expect(await as(c.cleaner, () => markSupplyLowAction(rolls))).toMatchObject({ ok: true, quantity: 4, low: true });
    expect(toPia()).toHaveLength(1);
    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 4, 3))).toMatchObject({ ok: true, quantity: 3 });
    expect(toPia()).toHaveLength(1);

    const log = await api.sql<{ delta: number; reason: string; actor_id: string }>(
      "select delta, reason, actor_id from public.inventory_log where item_id = $1 order by created_at",
      [rolls],
    );
    expect(log.filter((l) => l.actor_id === c.cleaner.membershipId).map((l) => l.delta)).toEqual([-1, -1, -1]);

    // Never below zero, never a fraction, never another company's item.
    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 3, -1))).toMatchObject({ ok: false });
    expect(await as(c.cleaner, () => setSupplyCountAction(rolls, 3, 2.5))).toMatchObject({ ok: false });
    const other = await company({ cleanersUpdate: true });
    expect(await as(other.cleaner, () => setSupplyCountAction(rolls, 3, 0))).toMatchObject({ ok: false });
    expect(await qty(rolls)).toBe(3);

    // An item with no low-stock level has nothing to mark.
    const mop = await item(c.org, "Mop heads", 5, 0);
    expect(await as(c.cleaner, () => markSupplyLowAction(mop))).toMatchObject({ ok: false });
    expect(await qty(mop)).toBe(5);
  });
});
