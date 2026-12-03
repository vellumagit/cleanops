import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import {
  AutomationGroupList,
  AutomationTabs,
  MasterStateNotice,
  PageBundleButton,
  type AutomationSettings,
} from "./automation-catalog";
import { automationPage, type AutomationPageId } from "./automation-pages";
import {
  EMPTY_THRESHOLDS,
  THRESHOLD_SELECT,
  type ThresholdValues,
} from "@/app/app/settings/thresholds/threshold-fields";

/** What every automation page reads about the company. */
export type AutomationOrg = {
  automation_settings: AutomationSettings | null;
  automations_enabled: boolean | null;
  quiet_mode: boolean | null;
  google_review_url: string | null;
  default_contact_preference: string | null;
  sms_enabled: boolean | null;
} & ThresholdValues;

export async function loadAutomationOrg(organizationId: string): Promise<AutomationOrg | null> {
  const { data } = (await createSupabaseAdminClient()
    .from("organizations")
    .select(
      `automation_settings, automations_enabled, quiet_mode, google_review_url, default_contact_preference, sms_enabled, ${THRESHOLD_SELECT}`,
    )
    .eq("id", organizationId)
    .maybeSingle()) as unknown as { data: AutomationOrg | null };
  return data;
}

/**
 * One audience page under Settings → Automations: its switches, grouped,
 * with the tabs to the others. `children` is anything the page adds after
 * its switches (Messages to clients adds who receives them).
 */
export async function AudiencePage({
  id,
  children,
}: {
  id: AutomationPageId;
  children?: (org: AutomationOrg | null, organizationId: string) => React.ReactNode;
}) {
  const membership = await requireMembership(["owner", "admin"]);
  const org = await loadAutomationOrg(membership.organization_id);
  const page = automationPage(id);
  const masterOn = org?.automations_enabled === true;

  return (
    <PageShell
      title={page.title}
      description={page.description}
      actions={
        <Link
          href="/app/settings"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Settings
        </Link>
      }
    >
      <AutomationTabs current={id} />
      <MasterStateNotice masterOn={masterOn} quiet={org?.quiet_mode === true} />
      <PageBundleButton page={page} />
      <AutomationGroupList
        groups={page.groups}
        settings={org?.automation_settings ?? {}}
        masterOn={masterOn}
        thresholds={org ?? EMPTY_THRESHOLDS}
        googleReviewUrl={org?.google_review_url ?? null}
      />
      {children?.(org, membership.organization_id)}
    </PageShell>
  );
}
