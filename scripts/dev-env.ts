/**
 * The environment for local dev and the dev-database scripts: the dev Supabase
 * project from .env.dev, with every secret in .env.local blanked first.
 *
 * Blanked rather than ignored, because `next dev` reads .env.local itself and
 * only leaves a variable alone when the process already has it. So a key that
 * .env.dev doesn't set (Resend, Twilio, live Stripe...) is empty, not live.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { productionProblems, projectRef } from "../src/lib/production-guard";
import { AGENT_SHELL, blankedSecrets } from "../test/db/app-process";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** SOLLOS_DEV_ENV_FILE is for trying the scripts on a throwaway database. */
export const DEV_ENV_FILE = process.env.SOLLOS_DEV_ENV_FILE ?? join(ROOT, ".env.dev");

export type DevEnv = Record<string, string>;

export function stop(message: string): never {
  console.error(`\n${message}\n`);
  process.exit(1);
}

const REQUIRED = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];

/** Loopback, so the scripts can be pointed at a throwaway database. */
export function isLocal(url: string): boolean {
  try {
    return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** .env.dev, checked: complete, all one project, and not the live one. */
export function loadDevEnv(): DevEnv {
  if (!existsSync(DEV_ENV_FILE)) {
    stop(
      "There is no .env.dev yet, so there is no dev database to run on.\n" +
        "Copy .env.dev.example to .env.dev and fill it in (docs/dev-environment.md).\n" +
        "To run on the LIVE database instead: npm run dev:live",
    );
  }
  const env = Object.fromEntries(
    Object.entries(parseEnv(readFileSync(DEV_ENV_FILE, "utf8"))).filter((e): e is [string, string] => Boolean(e[1])),
  );
  const missing = REQUIRED.filter((name) => !env[name]);
  if (missing.length > 0) stop(`.env.dev is missing: ${missing.join(", ")}`);

  const problems = productionProblems(env);
  // The hash in production-guard.ts is one check; what .env.local points at
  // is a second, in case production ever moves and the hash isn't updated.
  const liveFile = join(ROOT, ".env.local");
  if (existsSync(liveFile)) {
    const live = parseEnv(readFileSync(liveFile, "utf8"));
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
      if (live[name] && live[name] === env[name]) problems.push(`${name} is the same as in .env.local`);
    }
  }
  if (problems.length > 0) stop(`.env.dev points at production:\n${problems.map((p) => `  - ${p}`).join("\n")}`);

  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  if (!projectRef(url) && !isLocal(url)) stop("NEXT_PUBLIC_SUPABASE_URL in .env.dev isn't a Supabase project URL.");
  return env;
}

/** The dev project's database URL, proven to be the same project as its API. */
export function databaseUrl(env: DevEnv): string {
  const db = env.DEV_DATABASE_URL;
  if (!db) stop("DEV_DATABASE_URL is missing from .env.dev (Supabase, Connect, Session pooler).");
  if (/\[YOUR-PASSWORD\]/i.test(db)) stop("Put the database password in DEV_DATABASE_URL, in place of [YOUR-PASSWORD].");
  const api = projectRef(env.NEXT_PUBLIC_SUPABASE_URL);
  const same = api ? projectRef(db) === api : isLocal(db) && isLocal(env.NEXT_PUBLIC_SUPABASE_URL);
  if (!same) stop("DEV_DATABASE_URL and NEXT_PUBLIC_SUPABASE_URL in .env.dev are not the same project.");
  return db;
}

/** What `next dev` runs with. */
export function devAppEnv(env: DevEnv, port: number): NodeJS.ProcessEnv {
  const app: DevEnv = { ...env };
  delete app.DEV_DATABASE_URL; // the app never needs it
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !AGENT_SHELL.test(key))),
    ...blankedSecrets(),
    // So an integration can be connected in dev without copying the live key.
    INTEGRATION_ENCRYPTION_KEY: createHash("sha256").update(`dev:${env.SUPABASE_SERVICE_ROLE_KEY}`).digest("base64"),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ...app,
    // Never sollos3.com, or a link made in dev would open production.
    NEXT_PUBLIC_SITE_URL: `http://localhost:${port}`,
    NODE_ENV: "development",
  };
}
