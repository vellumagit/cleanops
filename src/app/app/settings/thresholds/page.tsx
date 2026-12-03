import { redirect } from "next/navigation";

/**
 * The old "Automation thresholds" page. Its timing settings sit beside the
 * switches they time, under Settings → Automations (2026-11-21, and the
 * audience pages since 2026-12-02). Kept as a redirect rather than deleted:
 * the address has been live and is in people's bookmarks.
 */
export default function LegacyThresholdsRedirect() {
  redirect("/app/settings/automations");
}
