import { redirect } from "next/navigation";

/**
 * Timezone joined currency, tax and holidays on one page, Settings → Time,
 * money & holidays (2026-12-02). Kept as a redirect for bookmarks; the save
 * action in ./actions.ts stays where it is, and the setup guide uses it.
 */
export default function LegacyTimezoneRedirect() {
  redirect("/app/settings/currency");
}
