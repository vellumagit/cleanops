/**
 * Cron: the same-day reminder text to clients, every 15 minutes.
 *
 * Off per company until an owner turns it on (Settings → Automations → Messages to clients).
 * The rules are in src/lib/same-day-text.ts; the sending is in
 * src/lib/automations/same-day-texts.ts.
 *
 * Protected by CRON_SECRET.
 */

import { sendSameDayTexts } from "@/lib/automations/same-day-texts";
import { requireCronAuth } from "@/lib/cron-auth";
import { withCronRun } from "@/lib/cron-run";

export const runtime = "nodejs";
export const maxDuration = 60;

async function cronGet(request: Request) {
  const unauthorized = requireCronAuth(request);
  if (unauthorized) return unauthorized;

  try {
    return Response.json(await sendSameDayTexts());
  } catch (err) {
    console.error("[cron/same-day-texts] error:", err);
    return Response.json(
      { error: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 },
    );
  }
}

// Every run leaves a row in cron_runs (src/lib/cron-run.ts); the morning
// check lists what failed and what stopped running.
export const GET = withCronRun("/api/cron/same-day-texts", cronGet);
