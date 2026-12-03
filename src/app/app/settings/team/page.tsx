import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { SubmitButton } from "@/components/submit-button";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import { toggleAutomationAction } from "@/app/app/settings/automations/actions";
import { TEAM_FEATURES } from "@/app/app/settings/automations/automation-pages";

export const metadata = { title: "How the team works" };

/**
 * Settings → How the team works: switches that change how the app behaves
 * for the team, not things Sollos sends or does on a schedule. They sat among
 * the automations until 2026-12-02. Neither answers to the automations master
 * switch: isFeedVisible and orgDividesCrewHours read their own setting only.
 */
export default async function TeamSettingsPage() {
  const membership = await requireMembership(["owner", "admin"]);
  const { data: org } = (await createSupabaseAdminClient()
    .from("organizations")
    .select("automation_settings")
    .eq("id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: { automation_settings: Record<string, { enabled?: boolean } | undefined> | null } | null;
  };
  const settings = org?.automation_settings ?? {};

  return (
    <PageShell
      title="How the team works"
      description="Features you can turn on for your team. Nothing here sends a message."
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
      <ul className="max-w-3xl space-y-2">
        {TEAM_FEATURES.map((f) => {
          const on = resolveAutomationEnabled(settings, f.key);
          return (
            <li key={f.key} data-automation={f.key} className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{f.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{f.description}</p>
                </div>
                <form action={toggleAutomationAction} className="shrink-0">
                  <input type="hidden" name="key" value={f.key} />
                  <input type="hidden" name="enabled" value={on ? "false" : "true"} />
                  <SubmitButton variant={on ? "default" : "outline"} size="sm" pendingLabel={on ? "Disabling…" : "Enabling…"}>
                    {on ? "Enabled" : "Disabled"}
                  </SubmitButton>
                </form>
              </div>
            </li>
          );
        })}
      </ul>
    </PageShell>
  );
}
