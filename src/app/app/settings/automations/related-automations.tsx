import Link from "next/link";
import { Zap } from "lucide-react";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AutomationKey } from "./actions";
import { AUTOMATION_PAGES } from "./automation-pages";
import { isAutomationOn, type AutomationSettings } from "./automation-catalog";

/**
 * On a subject page (Invoicing, Payroll, Recurring invoices, Website & lead
 * forms): the automations that act on this subject, whether each is on, and
 * where its switch is. The switches themselves live only under Settings →
 * Automations since 2026-12-02, so there is one place to change each.
 */
export async function RelatedAutomations({
  organizationId,
  keys,
}: {
  organizationId: string;
  keys: AutomationKey[];
}) {
  const { data: org } = (await createSupabaseAdminClient()
    .from("organizations")
    .select("automation_settings, automations_enabled")
    .eq("id", organizationId)
    .maybeSingle()) as unknown as {
    data: { automation_settings: AutomationSettings | null; automations_enabled: boolean | null } | null;
  };
  const settings = org?.automation_settings ?? {};
  const masterOn = org?.automations_enabled === true;

  const rows = keys.flatMap((key) => {
    for (const page of AUTOMATION_PAGES) {
      for (const group of page.groups) {
        const a = group.automations.find((x) => x.key === key);
        if (a) return [{ a, page, on: isAutomationOn(settings, a) && (masterOn || a.ignoresMaster === true) }];
      }
    }
    return [];
  });

  return (
    <section className="rounded-lg border border-border bg-card p-5" aria-labelledby="related-automations">
      <h2 id="related-automations" className="flex items-center gap-2 text-sm font-semibold">
        <Zap className="h-4 w-4" />
        Automations for this
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        Turned on and off under{" "}
        <Link href="/app/settings/automations" className="underline underline-offset-2">
          Settings → Automations
        </Link>
        {masterOn ? "." : ", where the master switch is off: none of these runs."}
      </p>
      <ul className="mt-3 divide-y divide-border/60">
        {rows.map(({ a, page, on }) => (
          <li key={a.key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
            <span className="font-medium">{a.title}</span>
            <span className="flex items-center gap-3">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  on ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400" : "bg-muted text-muted-foreground"
                }`}
              >
                {on ? "On" : "Off"}
              </span>
              <Link href={`${page.path}#group-${page.groups.find((g) => g.automations.includes(a))?.id ?? ""}`} className="text-muted-foreground underline underline-offset-2 hover:text-foreground">
                {page.title}
              </Link>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
