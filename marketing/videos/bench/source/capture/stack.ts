/**
 * Throwaway stack for the bench brag videos: in-process Postgres + PostgREST
 * (test/db/api), the invented "Northbank Cleaning Co." from seed-demo-org.ts,
 * five invented on-call (bench) contacts, and `next dev` on :3100 pointed at
 * it with every real secret blanked. The seed and the app run with their clock
 * shifted to a weekday morning (TARGET, Regina time), which also avoids the
 * seed's Saturday overlap bug.
 */
import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
import { startApi, signToken } from "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/test/db/api";
import { spawnApp } from "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/test/db/app-process";
import { addMember, addOrg } from "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/test/db/harness";

const ROOT = "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops";
const HERE = "C:/Users/Brian/AppData/Local/Temp/claude/9cdb8e74734e9c75/dfcb7766-f005-4e7e-8f56-772b57ee9c2f/scratchpad/bench";
const PORT = 3100;
const ORG_NAME = "Northbank Cleaning Co.";
const TARGET = process.env.TARGET ?? "2026-11-25T06:52:00-06:00";

const BENCH = [
  { full_name: "Maya Lindqvist", phone: "+17805550141", notes: "Has own car. Prefers mornings." },
  { full_name: "Tomás Reyes", phone: "+17805550142", notes: "Weekends and evenings." },
  { full_name: "Keisha Grant", phone: "+17805550143", notes: "Deep cleans and move-outs." },
  { full_name: "Owen Fraser", phone: "+17805550144", notes: null },
  { full_name: "Hana Sato", phone: "+17805550145", notes: "South side only." },
];

async function main() {
  const api = await startApi();
  const sql = api.sql;
  const org = await addOrg(sql, "demo");
  const owner = await addMember(sql, org, "owner", "Riley Hartman");
  await sql("update public.memberships set display_name = 'Riley Hartman', contact_email = 'riley@example.test' where id = $1", [owner.membershipId]);
  await sql("update public.profiles set full_name = 'Riley Hartman' where id = $1", [owner.userId]);
  const offset = new Date(TARGET).getTime() - Date.now();
  console.log(`[bench] org ${org}; clock offset ${(offset / 3_600_000).toFixed(2)} h`);
  const fake = { NODE_OPTIONS: `--require ${HERE}/fake-clock.cjs`, FAKE_CLOCK_OFFSET_MS: String(offset) };

  await new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [`${ROOT}/node_modules/tsx/dist/cli.mjs`, "--tsconfig", "scripts/tsconfig.json", `${HERE}/seed-copy.ts`, "--org", org], {
      cwd: ROOT,
      stdio: "inherit",
      env: { ...process.env, NEXT_PUBLIC_SUPABASE_URL: api.url, SUPABASE_SERVICE_ROLE_KEY: api.serviceKey, ...fake },
    });
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`seed exited ${code}`))));
  });
  await sql("update public.organizations set name = $2 where id = $1", [org, ORG_NAME]);
  await sql("update public.organizations set timezone = 'America/Regina', automations_enabled = true where id = $1", [org]);
  await sql("update public.bookings set scheduled_tz = 'America/Regina' where organization_id = $1", [org]);

  // The seed leaves Grace without a pay rate on purpose (a "needs a rate" demo); the videos don't need that warning.
  if (process.env.FIX_GRACE !== "0") {
    await sql("update public.memberships set pay_rate_cents = 2400 where organization_id = $1 and display_name = 'Grace Nakamura'", [org]);
  }

  // The bench: invented people, fictional 555-01xx numbers.
  for (const b of BENCH) {
    await sql(
      "insert into public.freelancer_contacts (organization_id, full_name, phone, notes, active) values ($1, $2, $3, $4, true)",
      [org, b.full_name, b.phone, b.notes],
    );
  }

  const members = await sql<{ id: string; profile_id: string; display_name: string; role: string; contact_email: string }>(
    "select id, profile_id, display_name, role, contact_email from public.memberships where organization_id = $1",
    [org],
  );
  const host = new URL(api.url).hostname.split(".")[0];
  const cookieName = `sb-${host}-auth-token`;
  const realNow = Math.floor(Date.now() / 1000);
  const session: Record<string, { name: string; value: string; role: string; display: string }> = {};
  for (const m of members) {
    const access_token = signToken({ role: "authenticated", sub: m.profile_id, email: m.contact_email, exp: realNow + 12 * 3600 });
    const s = {
      access_token, token_type: "bearer", expires_in: 12 * 3600, expires_at: realNow + 12 * 3600, refresh_token: "test-refresh-token",
      user: { id: m.profile_id, aud: "authenticated", role: "authenticated", email: m.contact_email, app_metadata: {}, user_metadata: {}, created_at: new Date(0).toISOString() },
    };
    const first = m.display_name.split(" ")[0].toLowerCase();
    session[first] = { name: cookieName, value: `base64-${Buffer.from(JSON.stringify(s)).toString("base64url")}`, role: m.role, display: m.display_name };
  }
  // Today's 8:30 standard clean at the Varmas', with Emily on it.
  const target = await sql<{ id: string; scheduled_at: string; who: string }>(
    `select b.id, b.scheduled_at, m.display_name as who
       from public.bookings b
       join public.clients c on c.id = b.client_id
       left join public.memberships m on m.id = b.assigned_to
      where b.organization_id = $1 and c.name = 'Sunita Varma'
        and (b.scheduled_at at time zone 'America/Regina')::date = ($2::timestamptz at time zone 'America/Regina')::date`,
    [org, TARGET],
  );
  writeFileSync(`${HERE}/session.json`, JSON.stringify({ app: `http://localhost:${PORT}`, api: api.url, serviceKey: api.serviceKey, org, offset, session, target }, null, 2));
  console.log(`[bench] sessions for: ${Object.keys(session).join(", ")}; target ${JSON.stringify(target)}`);

  const child = spawnApp(api, PORT, "inherit", fake);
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
  console.error("[bench] failed:", err);
  process.exit(1);
});
