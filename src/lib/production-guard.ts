/**
 * "Is this the live database?", for anything that must never touch it.
 *
 * Until 2026-12-01 local dev, the scripts and Vercel previews all ran on
 * production: one Supabase project and one set of live keys, shared. Dev and
 * previews now have a project of their own, and this is what keeps them there.
 *
 * Used by next.config.ts (a preview build) and scripts/dev-env.ts (local dev
 * and the dev-database scripts). Takes values rather than reading process.env
 * so it can be tested; imports nothing from the app, since next.config.ts
 * loads it before the app exists.
 */
import { createHash } from "node:crypto";

/** sha256 of the live project's ref. Change it if production ever moves projects. */
const PRODUCTION_REF_SHA256 = "ab83498d4f68d2708c516f723e58ff9d60fd54ed6aef23ffc1da4c7958e76f93";

/** A Supabase project's ref, from its API URL or either form of its database URL. */
export function projectRef(url: string | undefined): string | null {
  if (!url) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  // db.<ref>.supabase.co, or <ref>.supabase.co
  const direct = /^(?:db\.)?([a-z0-9]{20})\.supabase\.(?:co|com|in|net)$/.exec(host);
  if (direct) return direct[1];
  // The pooler is shared; the project is in the user name: postgres.<ref>
  if (host.endsWith(".pooler.supabase.com")) {
    return /^[^.]+\.([a-z0-9]{20})$/.exec(decodeURIComponent(parsed.username))?.[1] ?? null;
  }
  return null;
}

export function isProductionRef(ref: string | null): boolean {
  return ref !== null && createHash("sha256").update(ref).digest("hex") === PRODUCTION_REF_SHA256;
}

/** The project a legacy (JWT) API key belongs to. Newer sb_ keys don't say. */
export function refOfKey(key: string | undefined): string | null {
  const payload = key?.split(".")[1];
  if (!payload) return null;
  try {
    const ref = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { ref?: unknown }).ref;
    return typeof ref === "string" ? ref : null;
  } catch {
    return null;
  }
}

type Env = Record<string, string | undefined>;

/** Everything in this environment that reaches production or moves real money. */
export function productionProblems(env: Env): string[] {
  const problems: string[] = [];
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "DEV_DATABASE_URL"]) {
    if (isProductionRef(projectRef(env[name]))) problems.push(`${name} is the live database`);
  }
  for (const name of [
    "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
  ]) {
    if (isProductionRef(refOfKey(env[name]))) problems.push(`${name} is the live database's key`);
  }
  for (const name of ["STRIPE_SECRET_KEY", "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"]) {
    if (/^(sk|rk|pk)_live_/.test(env[name] ?? "")) problems.push(`${name} is a live Stripe key`);
  }
  return problems;
}

/**
 * Stop a Vercel preview build that would run on production. Only ever acts
 * when VERCEL_ENV is exactly "preview"; a production build passes untouched.
 */
export function assertPreviewIsNotProduction(env: Env): void {
  if (env.VERCEL_ENV !== "preview") return;
  const problems = productionProblems(env);
  if (problems.length === 0) return;
  throw new Error(
    `This preview would run on production, so it was not built:\n${problems.map((p) => `  - ${p}`).join("\n")}\n` +
      "Give these variables their own Preview values in Vercel (docs/dev-environment.md).",
  );
}
