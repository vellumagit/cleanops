/**
 * `npm run dev`: the app on the dev Supabase project, never on production.
 * Arguments pass through to `next dev` (npm run dev -- --port 3001).
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { projectRef } from "../src/lib/production-guard";
import { devAppEnv, loadDevEnv, ROOT } from "./dev-env";

const args = process.argv.slice(2);
const at = args.findIndex((a) => a === "--port" || a === "-p");
const inline = args.find((a) => a.startsWith("--port="))?.slice("--port=".length);
const port = Number((at >= 0 ? args[at + 1] : inline) ?? process.env.PORT ?? 3000);

const env = loadDevEnv();
console.log(`[dev] database: ${projectRef(env.NEXT_PUBLIC_SUPABASE_URL) ?? env.NEXT_PUBLIC_SUPABASE_URL} (not production)`);

const child = spawn(process.execPath, [createRequire(import.meta.url).resolve("next/dist/bin/next"), "dev", ...args], {
  cwd: ROOT,
  stdio: "inherit",
  env: { ...devAppEnv(env, port), PORT: String(port) },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => child.kill(signal));
