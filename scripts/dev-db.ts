/**
 * The dev Supabase project's database.
 *
 *   npm run dev:db -- init          an EMPTY project: grants, then every migration
 *   npm run dev:db -- push          migrations added since
 *   npm run dev:db -- seed          a made-up company, dated from today (again = rebuilt)
 *   npm run dev:db -- status        what has run
 *   npm run dev:db -- reset --yes   delete everything, then init
 *
 * Two things keep this off production. dev-env.ts refuses the live project.
 * And only `init` makes the marker schema (sollos_dev), only in a project with
 * no tables; every other command refuses a database without it.
 *
 * Applied files are kept by name in sollos_dev.migrations, not in the Supabase
 * CLI's table: that one is keyed on the number, and two files share 20260820010000.
 */
import { createClient } from "@supabase/supabase-js";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import pg from "pg";
import { migrationFiles, MIGRATIONS_DIR } from "../test/db/harness";
import { databaseUrl, DEV_ENV_FILE, isLocal, loadDevEnv, ROOT, stop, type DevEnv } from "./dev-env";

const ORG_NAME = "Dev Demo Cleaning Co";
const OWNER_EMAIL = "owner@dev-demo-cleaning-co.sollos-demo.local";

/**
 * What every project had before Supabase's 2026 change: new tables in public
 * reachable by the API roles, RLS deciding what each sees. The migrations were
 * written on that, and a new project no longer gives it. Set before the first
 * migration, so one that revokes still wins.
 */
const GRANTS = `
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

async function connect(url: string): Promise<pg.Client> {
  // Encrypted, but Supabase's own certificate authority isn't in Node's list.
  const client = new pg.Client({ connectionString: url, ssl: isLocal(url) ? false : { rejectUnauthorized: false } });
  await client.connect().catch((err: Error) => stop(`Can't connect to the dev database: ${err.message}`));
  return client;
}

async function isMarked(db: pg.Client): Promise<boolean> {
  return (await db.query("select to_regclass('sollos_dev.migrations') as t")).rows[0].t !== null;
}

async function pending(db: pg.Client): Promise<string[]> {
  const { rows } = await db.query<{ file: string }>("select file from sollos_dev.migrations");
  const done = new Set(rows.map((r) => r.file));
  return migrationFiles().filter((f) => !done.has(f));
}

async function applyPending(db: pg.Client): Promise<number> {
  const files = await pending(db);
  for (const file of files) {
    try {
      await db.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
      await db.query("insert into sollos_dev.migrations (file) values ($1)", [file]);
    } catch (err) {
      await db.query("rollback").catch(() => {});
      stop(`Stopped at ${file}: ${(err as Error).message}\nEverything before it is in. Fix it, then: npm run dev:db -- push`);
    }
  }
  // PostgREST keeps its own copy of the schema.
  await db.query("notify pgrst, 'reload schema'");
  return files.length;
}

async function init(db: pg.Client): Promise<void> {
  if (await isMarked(db)) stop("Already set up. Use `push` for new migrations or `reset --yes` to start over.");
  const { rows } = await db.query<{ n: number }>(
    `select count(*)::int as n from pg_class c join pg_namespace s on s.oid = c.relnamespace
      where s.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')`,
  );
  if (rows[0].n > 0) stop(`This database already has ${rows[0].n} tables. \`init\` is only for an empty project.`);
  await db.query(
    "create schema sollos_dev; create table sollos_dev.migrations (file text primary key, applied_at timestamptz not null default now())",
  );
  await db.query(GRANTS);
  console.log(`Applied ${await applyPending(db)} migrations. Next: npm run dev:db -- seed`);
}

const admin = (env: DevEnv) =>
  createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

async function reset(db: pg.Client, env: DevEnv): Promise<void> {
  // Files first, through the API: rows deleted in SQL would leave them behind.
  const { storage } = admin(env);
  const { data: buckets, error } = await storage.listBuckets();
  if (error) stop(`Can't list the dev project's storage, so nothing was deleted: ${error.message}`);
  for (const b of buckets ?? []) {
    const emptied = await storage.emptyBucket(b.id);
    const removed = emptied.error ? emptied : await storage.deleteBucket(b.id);
    if (removed.error) stop(`Can't remove storage bucket ${b.id}: ${removed.error.message}`);
  }
  const { rows } = await db.query<{ policyname: string }>(
    "select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'",
  );
  for (const p of rows) await db.query(`drop policy ${pg.escapeIdentifier(p.policyname)} on storage.objects`);
  await db.query(
    "drop schema public cascade; create schema public; delete from auth.users; drop schema sollos_dev cascade",
  );
  console.log("Emptied.");
  await init(db);
}

async function seed(db: pg.Client, env: DevEnv): Promise<void> {
  let password = env.DEV_OWNER_PASSWORD;
  if (!password) {
    password = randomBytes(12).toString("base64url");
    appendFileSync(DEV_ENV_FILE, `\n# Sign-in for ${OWNER_EMAIL}, made by dev:db seed.\nDEV_OWNER_PASSWORD=${password}\n`);
  }
  const found = await db.query<{ id: string }>("select id from auth.users where email = $1", [OWNER_EMAIL]);
  let userId = found.rows[0]?.id;
  if (!userId) {
    const { data, error } = await admin(env).auth.admin.createUser({
      email: OWNER_EMAIL,
      password,
      email_confirm: true,
      user_metadata: { full_name: "Olivia Owner" },
    });
    if (error) stop(`Can't make the owner's login: ${error.message}`);
    userId = data.user!.id;
  }
  const had = await db.query<{ id: string }>("select id from public.organizations where name = $1", [ORG_NAME]);
  let org = had.rows[0]?.id;
  if (!org) {
    const made = await db.query<{ id: string }>(
      "insert into public.organizations (name, slug) values ($1, 'dev-demo-cleaning-co') returning id",
      [ORG_NAME],
    );
    org = made.rows[0].id;
  }
  await db.query(
    `insert into public.memberships (organization_id, profile_id, role, status, display_name)
     select $1, $2, 'owner', 'active', 'Olivia Owner'
      where not exists (select 1 from public.memberships where organization_id = $1 and profile_id = $2)`,
    [org, userId],
  );
  const tsx = createRequire(import.meta.url).resolve("tsx/cli");
  const run = spawnSync(
    process.execPath,
    [tsx, "--tsconfig", "scripts/tsconfig.json", "scripts/seed-demo-org.ts", "--org", org, "--reset"],
    { cwd: ROOT, stdio: "inherit", env: { ...process.env, ...env } },
  );
  if (run.status !== 0) stop("The seed stopped part way. Run it again; it starts by clearing what it made.");
  console.log(`Owner: ${OWNER_EMAIL}, password is DEV_OWNER_PASSWORD in .env.dev`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  if (!["init", "push", "seed", "status", "reset"].includes(command)) {
    stop("npm run dev:db -- init | push | seed | status | reset --yes");
  }
  const env = loadDevEnv();
  const db = await connect(databaseUrl(env));
  try {
    if (command === "init") return await init(db);
    if (!(await isMarked(db))) stop("This database wasn't set up by `dev:db init`, so nothing was touched.");
    if (command === "push") console.log(`Applied ${await applyPending(db)} migrations.`);
    if (command === "status") {
      const left = await pending(db);
      console.log(left.length === 0 ? "Every migration has run." : `${left.length} not run:\n  ${left.join("\n  ")}`);
    }
    if (command === "seed") await seed(db, env);
    if (command === "reset") {
      if (!rest.includes("--yes")) stop("`reset` deletes everything in the dev project. Add --yes if that's what you want.");
      await reset(db, env);
    }
  } finally {
    await db.end();
  }
}

main().catch((err) => stop(`dev:db failed: ${(err as Error).message}`));
