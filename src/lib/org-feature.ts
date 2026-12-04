import "server-only";

import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import { prefetchedOrgSettings } from "@/lib/org-prefetch";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * Whether a company has one of its feature switches on
 * (organizations.automation_settings[key].enabled). For the switches that
 * are features, not automations, so the automations master switch has no
 * say. On doubt, off: every one of these is opt-in.
 */
export async function orgFeatureOn(organizationId: string, key: string): Promise<boolean> {
  // Already read with the membership in this render (org-prefetch.ts).
  const primed = prefetchedOrgSettings(organizationId);
  if (primed && primed.automation_settings !== undefined) {
    return resolveAutomationEnabled(primed.automation_settings ?? null, key);
  }
  try {
    const { data } = (await createSupabaseAdminClient()
      .from("organizations")
      .select("automation_settings")
      .eq("id", organizationId)
      .maybeSingle()) as unknown as {
      data: { automation_settings: Record<string, { enabled?: boolean } | undefined> | null } | null;
    };
    return resolveAutomationEnabled(data?.automation_settings ?? null, key);
  } catch {
    return false;
  }
}
