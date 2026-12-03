import Link from "next/link";
import { Bell, ChevronLeft, ChevronRight, HardHat, Settings2, Sparkles, Users, Building2, Wand2 } from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { PageShell } from "@/components/page-shell";
import { SubmitButton } from "@/components/submit-button";
import { applyAutomationPresetAction } from "./actions";
import { AutomationTabs, MasterSwitchBanner, QuietModeCard, countOn } from "./automation-catalog";
import { AUTOMATION_PAGES, type AutomationPageId } from "./automation-pages";
import { loadAutomationOrg } from "./audience-page";

export const metadata = { title: "Automations" };

/**
 * Settings → Automations: the switch that covers every automation, quiet
 * mode, the presets, and one card per audience page (automation-pages.ts).
 *
 * This address was "Client messages" until 2026-12-02 and kept the master
 * switch on a page about clients (Brian: "why is all my internal automation
 * organized under client messages?"). The client messages themselves moved
 * to /app/settings/automations/clients; links to this address (the banner,
 * emails, #quiet-mode) still land on the switches they meant.
 */

/** The three starting bundles. Key sets live in actions.ts. */
const PRESET_CARDS = [
  {
    preset: "essentials",
    label: "The essentials",
    blurb:
      "Confirm bookings, remind the day before, draft + chase invoices, receipt on payment, and tell a cleaner about a new job. 8 automations.",
    recommended: true,
  },
  {
    preset: "full_service",
    label: "Full service",
    blurb:
      "Essentials plus reviews, rebooking nudges, estimate follow-ups, crew schedules, office digests and completing past visits. 18 automations.",
    recommended: false,
  },
  {
    preset: "custom",
    label: "I'll pick myself",
    blurb: "Turns automations on but enables nothing — choose one by one on the pages below.",
    recommended: false,
  },
];

const PAGE_ICON: Record<AutomationPageId, typeof Users> = {
  clients: Users,
  crew: HardHat,
  office: Building2,
  "done-for-you": Wand2,
};

export default async function AutomationsOverviewPage() {
  const membership = await requireMembership(["owner", "admin"]);
  const org = await loadAutomationOrg(membership.organization_id);
  const settings = org?.automation_settings ?? {};
  const masterOn = org?.automations_enabled === true;
  const counts = AUTOMATION_PAGES.map((p) => ({ page: p, ...countOn(p, settings) }));
  const enabledCount = counts.reduce((n, c) => n + c.on, 0);

  return (
    <PageShell
      title="Automations"
      description="Everything Sollos does by itself, sorted by who it reaches. One switch here covers them all."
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
      <AutomationTabs current="overview" />
      <MasterSwitchBanner masterOn={masterOn} enabledCount={enabledCount} />
      <QuietModeCard quiet={org?.quiet_mode === true} />

      <section className="mb-8" aria-labelledby="automation-pages">
        <h2 id="automation-pages" className="mb-2 text-sm font-semibold">
          By who it reaches
        </h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {counts.map(({ page, on, total }) => {
            const Icon = PAGE_ICON[page.id];
            return (
              <li key={page.id}>
                <Link
                  href={page.path}
                  className="flex h-full items-center gap-4 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted/50"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-muted">
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{page.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {on === 0 ? "None on" : `${on} of ${total} on`}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {/* PRESETS — the first decision is one click, not forty-nine. */}
      <section className="mb-8" aria-labelledby="presets">
        <h2 id="presets" className="text-sm font-semibold">
          Start from a preset
        </h2>
        <p className="mb-2 mt-0.5 text-xs text-muted-foreground">
          Fine-tune anything after. Presets only turn things on; they never switch off something you enabled. They
          reach across the pages above: the larger ones also tell your crew and the office, and do some bookkeeping.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          {PRESET_CARDS.map((p) => (
            <form
              key={p.preset}
              action={applyAutomationPresetAction}
              className={`relative flex flex-col rounded-xl border bg-card p-4 ${
                p.recommended ? "border-emerald-500/50" : "border-border"
              }`}
            >
              {p.recommended && (
                <span className="absolute -top-2 left-3 flex items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <Sparkles className="h-3 w-3" /> Recommended
                </span>
              )}
              <input type="hidden" name="preset" value={p.preset} />
              <p className="text-sm font-medium">{p.label}</p>
              <p className="mt-1 flex-1 text-xs text-muted-foreground">{p.blurb}</p>
              <SubmitButton
                variant={p.recommended ? "default" : "outline"}
                size="sm"
                pendingLabel="Applying…"
                className="mt-3"
              >
                {p.preset === "custom" ? "Start empty" : `Use ${p.label.toLowerCase()}`}
              </SubmitButton>
            </form>
          ))}
        </div>
      </section>

      <div className="grid gap-x-6 gap-y-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground sm:grid-cols-2">
        <p className="flex items-start gap-2">
          <Bell className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            Which office alerts reach <em>you</em> is your own choice:{" "}
            <Link href="/app/notifications/choices" className="underline underline-offset-2">
              What alerts you
            </Link>
            .
          </span>
        </p>
        <p className="flex items-start gap-2">
          <Settings2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            The team feed and dividing crew hours are features, not automations:{" "}
            <Link href="/app/settings/team" className="underline underline-offset-2">
              How the team works
            </Link>
            .
          </span>
        </p>
      </div>
    </PageShell>
  );
}
