import { redirect } from "next/navigation";

/**
 * "Team alerts & housekeeping" (2026-11-21 to 2026-12-02). Its switches are
 * now on three pages under Settings → Automations: Messages to your crew,
 * Alerts to the office, and Done for you; the team feed went to How the team
 * works. Kept as a redirect: emails, notices and bookmarks name this address.
 */
export default function LegacyTeamAlertsRedirect() {
  redirect("/app/settings/automations");
}
