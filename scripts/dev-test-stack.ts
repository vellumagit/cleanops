/**
 * Run the app locally against a throwaway database instead of production.
 *
 *   npx tsx scripts/dev-test-stack.ts          (or the "cleanops-teststack" preview)
 *
 * `npm run dev` reads .env.local, which points at the live Supabase project:
 * every click in a local preview is a click on real data. This starts the
 * same stack the API tests use (test/db/api.ts: an in-process Postgres built
 * from the migrations, behind a real PostgREST), seeds one small company, and
 * runs `next dev` pointed at it. Nothing here can reach production: the
 * Supabase URL and keys are replaced, and every other secret in .env.local
 * (Stripe, Resend, Twilio, Google, Sentry...) is blanked for the child
 * process, so a saved booking cannot send a real email or charge a real card.
 *
 * There is no login server. Sign in by setting the session cookie this
 * prints (also written to node_modules/.cache/sollos-test-db/dev-session.json):
 * paste the `document.cookie = ...` line for the person you want to be into
 * the browser console, then load /app or /field.
 *
 * The database lives in memory. Stop the script and it is gone.
 */
import { createHmac } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";
import { startApi } from "../test/db/api";
import { spawnApp } from "../test/db/app-process";
import { addBooking, addClient, addMember, addOrg } from "../test/db/harness";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT ?? 3100);

/** Signs the supply-alert links below; the app is started with the same one. */
const STOCK_LINK_SECRET = "test-stack-stock-links";

async function main() {
  const api = await startApi();
  const sql = api.sql;
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  // ── One small company ────────────────────────────────────────────────────
  const org = await addOrg(sql, "Test Cleaning Co");
  await sql(
    `update public.organizations
       set name = 'Test Cleaning Co', timezone = 'America/Edmonton', onboarding_completed_at = now(),
           automations_enabled = true, automation_settings = $2::jsonb, booking_auto_complete_hours = 2
     where id = $1`,
    [
      org,
      JSON.stringify({
        divide_crew_hours: { enabled: true },
        auto_complete_past_bookings: { enabled: true },
        auto_invoice_on_job_complete: { enabled: true },
      }),
    ],
  );
  const owner = await addMember(sql, org, "owner", "Olivia Owner");
  const manager = await addMember(sql, org, "manager", "Mara Manager");
  const anna = await addMember(sql, org, "employee", "Anna Cleaner");
  const bea = await addMember(sql, org, "employee", "Bea Cleaner");
  for (const [m, name] of [
    [owner, "Olivia Owner"],
    [manager, "Mara Manager"],
    [anna, "Anna Cleaner"],
    [bea, "Bea Cleaner"],
  ] as const) {
    await sql("update public.memberships set display_name = $2 where id = $1", [m.membershipId, name]);
    await sql("update public.profiles set full_name = $2 where id = $1", [m.userId, name]);
  }

  await sql(
    `insert into public.service_types (organization_id, name, default_duration_minutes, default_price_cents, sort_order)
     values ($1, 'Standard clean', 120, 14000, 1), ($1, 'Deep clean', 240, 32000, 2)`,
    [org],
  );
  const client = await addClient(sql, org, "Jordan Client");
  await sql("update public.clients set name = 'Jordan Client', address = '12 Test Street', email = 'jordan@example.test' where id = $1", [client]);

  // Today, under way: Anna on the clock, Bea not here yet.
  const today = await addBooking(sql, org, client, { scheduledAt: ago(90), durationMinutes: 240, status: "in_progress" });
  // Yesterday, finished and invoiced.
  const done = await addBooking(sql, org, client, { scheduledAt: ago(60 * 26), durationMinutes: 120, status: "completed" });
  // Tomorrow.
  const next = await addBooking(sql, org, client, {
    scheduledAt: new Date(Date.now() + 22 * 3_600_000).toISOString(),
    durationMinutes: 120,
    status: "confirmed",
  });
  // Three days ago, 11:30 PM for two hours: a visit that runs past midnight,
  // so the calendars have one to draw across two days. Half past, so it still
  // crosses midnight on a machine whose time zone rules are an hour out.
  const late = await addBooking(sql, org, client, { scheduledAt: ago(60 * 72), durationMinutes: 120, status: "completed" });
  await sql(
    `update public.bookings
        set scheduled_at = (((now() at time zone 'America/Edmonton')::date - 3) + time '23:30') at time zone 'America/Edmonton'
      where id = $1`,
    [late],
  );
  for (const id of [today, done, next, late]) {
    await sql("update public.bookings set total_cents = 14000, address = '12 Test Street' where id = $1", [id]);
  }
  const crew = (job: string, who: { membershipId: string }, primary: boolean) =>
    sql(
      `insert into public.booking_assignees (organization_id, booking_id, membership_id, is_primary, acceptance_status)
       values ($1, $2, $3, $4, 'accepted')`,
      [org, job, who.membershipId, primary],
    );
  await crew(today, anna, true);
  await crew(today, bea, false);
  await crew(done, bea, true);
  await crew(next, anna, true);
  await crew(late, bea, true);
  await sql("update public.bookings set assigned_to = $2 where id = $1", [late, bea.membershipId]);
  await sql("update public.bookings set assigned_to = $2 where id = $1", [today, anna.membershipId]);
  await sql("update public.bookings set assigned_to = $2 where id = $1", [done, bea.membershipId]);
  await sql("update public.bookings set assigned_to = $2 where id = $1", [next, anna.membershipId]);

  await sql(
    "insert into public.time_entries (organization_id, employee_id, booking_id, clock_in_at) values ($1, $2, $3, $4)",
    [org, anna.membershipId, today, ago(85)],
  );
  await sql(
    `insert into public.time_entries (organization_id, employee_id, booking_id, clock_in_at, clock_out_at)
     values ($1, $2, $3, $4, $5)`,
    [org, bea.membershipId, done, ago(60 * 26), ago(60 * 24 + 15)],
  );
  await sql("update public.booking_assignees set completed_at = now() where booking_id = $1", [done]);
  const [invoice] = await sql<{ id: string }>(
    `insert into public.invoices (organization_id, client_id, booking_id, status, amount_cents)
     values ($1, $2, $3, 'sent', 14000) returning id`,
    [org, client, done],
  );
  await sql(
    `insert into public.invoice_line_items (organization_id, invoice_id, label, quantity, unit_price_cents, booking_id)
     values ($1, $2, 'Standard clean', 1, 14000, $3)`,
    [org, invoice.id, done],
  );
  await sql("update public.bookings set billing_invoice_id = $2 where id = $1", [done, invoice.id]);
  // Paid, with a review link issued: the invoice page shows the link, and
  // the column holds only a marker (src/lib/review-token.ts).
  await sql(
    "update public.invoices set status = 'paid', paid_at = now(), review_token = 'sha256:issued-in-the-seed' where id = $1",
    [invoice.id],
  );

  // Pay: both cleaners have a rate, and Bea's finished shift sits in a pay run
  // the office has prepared but not finalized. Her pay page must still show it.
  await sql("update public.memberships set pay_rate_cents = 2200 where id = any($1::uuid[])", [
    [anna.membershipId, bea.membershipId],
  ]);
  const [draftRun] = await sql<{ id: string }>(
    `insert into public.payroll_runs (organization_id, period_start, period_end, status, total_cents, created_by)
     values ($1, (now() - interval '13 days')::date, now()::date, 'draft', 3850, $2) returning id`,
    [org, owner.membershipId],
  );
  await sql("update public.time_entries set payroll_run_id = $2 where employee_id = $1 and clock_out_at is not null", [
    bea.membershipId,
    draftRun.id,
  ]);

  // A bonus Anna has been awarded and not yet paid, so her Edit page shows
  // the "if deactivated today, still owed" notice with something to settle.
  await sql(
    `insert into public.bonuses (organization_id, employee_id, period_start, period_end, amount_cents, reason, bonus_type, status)
     values ($1, $2, (now() - interval '30 days')::date, now()::date, 12345, 'Spring referral bonus', 'manual', 'pending')`,
    [org, anna.membershipId],
  );

  // Two files on the client's record, one with a long name, so the Documents
  // card has tiles to lay out. There is no stored file behind them here, so
  // they show without a picture or an Open button.
  await sql(
    `insert into public.client_documents (organization_id, client_id, category, label, file_name, file_path, mime_type, size_bytes)
     values ($1, $2, 'signed_invoice', 'INV-2026-0142 signed by Jordan at the kitchen table 14 Nov.pdf', 'inv-0142-signed.pdf', $3, 'application/pdf', 184320),
            ($1, $2, 'other', 'IMG_20261114_093015_front_door_keypad.jpg', 'IMG_20261114_093015.jpg', $4, 'image/jpeg', 2411724)`,
    [org, client, `${org}/${client}/seed-signed.pdf`, `${org}/${client}/seed-door.jpg`],
  );

  // An integration that stopped working, so Settings -> Integrations has
  // something to say about it.
  await sql(
    `insert into public.integration_connections (organization_id, provider, status, last_error, external_account_id)
     values ($1, 'quickbooks', 'error', 'QBO token refresh failed: 400 invalid_grant', '9341453')`,
    [org],
  );

  // Jordan can sign in to the client side, the company shows clients the
  // photos of their visits, and yesterday's finished visit has four.
  const [jordanUser] = await sql<{ id: string }>(
    "insert into auth.users (email, raw_user_meta_data) values ('jordan@example.test', '{}'::jsonb) returning id",
  );
  await sql("update public.clients set profile_id = $2 where id = $1", [client, jordanUser.id]);
  await sql(
    `update public.organizations
        set automation_settings = coalesce(automation_settings, '{}'::jsonb) || '{"client_job_photos": {"enabled": true}, "stamp_job_photos": {"enabled": true}}'::jsonb
      where id = $1`,
    [org],
  );
  const seedPhotos = [
    ["before", [120, 104, 92], 126],
    ["before", [96, 110, 122], 124],
    ["after", [226, 232, 238], 63],
    ["after", [214, 228, 216], 61],
  ] as const;
  for (const [kind, rgb, minutesAgo] of seedPhotos) {
    const [{ id }] = await sql<{ id: string }>("select gen_random_uuid() as id");
    const path = `${org}/${done}/${id}.png`;
    const put = await fetch(`${api.url}/storage/v1/object/job-photos/${path}`, {
      method: "POST",
      headers: { authorization: "Bearer seed", "content-type": "image/png" },
      body: new Uint8Array(seedPng(rgb)),
    });
    if (!put.ok) throw new Error(`seed photo not stored: ${put.status}`);
    await sql(
      `insert into public.job_photos (id, organization_id, booking_id, storage_path, kind, mime_type, uploaded_by, created_at)
       values ($1, $2, $3, $4, $5, 'image/png', $6, $7)`,
      [id, org, done, path, kind, anna.membershipId, ago(60 * 26 - (126 - minutesAgo))],
    );
  }

  // Supplies: cleaners can change counts, and three people outside the
  // company are on the toilet paper, one in each state. Their pages open
  // from the links written to dev-session.json (no sign-in).
  await sql(
    `update public.organizations
        set automation_settings = coalesce(automation_settings, '{}'::jsonb) || '{"cleaners_update_supplies": {"enabled": true}}'::jsonb
      where id = $1`,
    [org],
  );
  const stock: Array<[string, number, number]> = [
    ["Toilet paper (rolls)", 9, 6],
    ["Paper towel", 3, 4],
    ["Dishwasher tabs", 22, 10],
    ["Hand soap refill", 5, 2],
    ["Garbage bags, large", 14, 0],
  ];
  const stockIds: string[] = [];
  for (const [name, quantity, threshold] of stock) {
    const [{ id }] = await sql<{ id: string }>(
      "insert into public.inventory_items (organization_id, name, category, quantity, reorder_threshold) values ($1, $2, 'consumable', $3, $4) returning id",
      [org, name, quantity, threshold],
    );
    stockIds.push(id);
  }
  const supplies: Record<string, string> = { item: `http://localhost:${PORT}/app/inventory/${stockIds[0]}/edit` };
  const linkKey = createHmac("sha256", STOCK_LINK_SECRET).update("sollos:stock-link:v1").digest();
  for (const [name, email, status, channel] of [
    ["Pia Marchetti", "pia@example.test", "invited", null],
    ["Sam Okafor", "sam@example.test", "active", "email"],
    ["Lena Brandt", "lena@example.test", "stopped", "email"],
  ] as const) {
    const [{ id }] = await sql<{ id: string }>(
      `insert into public.stock_contacts (organization_id, name, email, status, channel, invited_at, invite_via, responded_at, stopped_at)
       values ($1, $2, $3, $4, $5, now() - interval '2 days', 'email',
               case when $4 = 'invited' then null else now() - interval '1 day' end,
               case when $4 = 'stopped' then now() - interval '3 hours' end)
       returning id`,
      [org, name, email, status, channel],
    );
    for (const itemId of stockIds.slice(0, 2)) {
      await sql("insert into public.inventory_item_watchers (organization_id, item_id, contact_id) values ($1, $2, $3)", [org, itemId, id]);
    }
    const sig = createHmac("sha256", linkKey).update(id.toLowerCase()).digest("base64url").slice(0, 32);
    supplies[status] = `http://localhost:${PORT}/supplies/s1.${id.toLowerCase()}.${sig}`;
  }

  // ── Who you can be ───────────────────────────────────────────────────────
  // jordan is the client: open /client after pasting.
  const people = { owner, manager, anna, bea, jordan: { userId: jordanUser.id } };
  const session: Record<string, { cookie: string; paste: string }> = {};
  for (const [name, who] of Object.entries(people)) {
    const [cookie] = api.sessionCookies(who.userId, `${name}@example.test`);
    session[name] = {
      cookie: `${cookie.name}=${cookie.value}`,
      paste: `document.cookie = "${cookie.name}=${cookie.value}; path=/"`,
    };
  }
  const cacheDir = join(ROOT, "node_modules", ".cache", "sollos-test-db");
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(
    join(cacheDir, "dev-session.json"),
    JSON.stringify({ app: `http://localhost:${PORT}`, org, ids: { today, done, next, invoice: invoice.id }, supplies, session }, null, 2),
  );
  console.log(`[test-stack] database + PostgREST ready at ${api.url}`);
  console.log(`[test-stack] sessions written to ${join(cacheDir, "dev-session.json")} (valid for one hour)`);
  console.log(`[test-stack] starting the app on http://localhost:${PORT}`);

  // ── The app, pointed at it, with every real secret blanked ───────────────
  // (test/db/app-process.ts, shared with the browser tests.)
  const child = spawnApp(api, PORT, "inherit", { STOCK_LINK_SECRET });
  const shutdown = async () => {
    if (child.exitCode === null) child.kill();
    await api.stop().catch(() => {});
    process.exit(0);
  };
  child.on("exit", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((err) => {
  console.error("[test-stack] failed to start:", err);
  process.exit(1);
});

/** A 480x480 PNG: a soft top-to-bottom gradient of one colour, a stand-in for a room. */
function seedPng(rgb: readonly [number, number, number]): Buffer {
  const size = 480;
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 3);
    const shade = 1 - (y / size) * 0.35;
    for (let x = 0; x < size; x++) {
      const light = 1 - Math.abs(x - size / 2) / size / 2;
      for (let c = 0; c < 3; c++) raw[row + 1 + x * 3 + c] = Math.round(rgb[c] * shade * light);
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
