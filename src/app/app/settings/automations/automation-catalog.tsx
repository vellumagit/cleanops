import Link from "next/link";
import { BellOff, Zap } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import {
  reviewAskFrequency,
  REVIEW_ASK_FREQUENCY_OPTIONS,
  REBOOKING_FREQUENCY_OPTIONS,
  rebookingGapDays,
} from "@/lib/review-cadence";
import { resolveSameDayTextSettings, SAME_DAY_TEXT_KEY } from "@/lib/same-day-text";
import { resolveClockOutThresholds } from "@/lib/shift-overrun";
import { AutomationFrequencySelect } from "./review-frequency-select";
import { SameDayTextControls } from "./same-day-text-controls";
import { ClockOutThresholds } from "./clock-out-thresholds";
import { GoogleReviewLinkForm } from "./google-review-link-form";
import {
  toggleAutomationAction,
  toggleAutomationsMasterAction,
  applyAutomationPresetAction,
  setQuietModeAction,
} from "./actions";
import {
  AUTOMATION_PAGES,
  type AutomationDef,
  type AutomationGroup,
  type AutomationPage,
  type AutomationPageId,
} from "./automation-pages";
import {
  THRESHOLDS_FOR_AUTOMATION,
  type ThresholdValues,
} from "@/app/app/settings/thresholds/threshold-fields";
import { ThresholdInline } from "@/app/app/settings/thresholds/threshold-inline";

/**
 * The pieces the Settings → Automations pages draw with. What is on each page
 * is data in automation-pages.ts; this only draws it.
 *
 * Until 2026-12-02 the automations sat on two pages ("Client messages" and
 * "Team alerts & housekeeping") that shared headings describing each other's
 * switches, plus five subject pages. Brian: "why is all my internal
 * automation organized under client messages?" Now: one page per audience,
 * plain sections rather than closed accordions, and the switch that covers
 * them all on the Overview.
 */

export type AutomationSettings = Record<string, { enabled?: boolean } | undefined>;

/** On or off for this company: opt-in, except the one or two marked defaultOn. */
export function isAutomationOn(settings: AutomationSettings, a: AutomationDef): boolean {
  return a.defaultOn ? settings[a.key]?.enabled !== false : resolveAutomationEnabled(settings, a.key);
}

/** "3 of 13 on" for a page, as the Overview cards say it. */
export function countOn(page: AutomationPage, settings: AutomationSettings): { on: number; total: number } {
  const all = page.groups.flatMap((g) => g.automations);
  return { on: all.filter((a) => isAutomationOn(settings, a)).length, total: all.length };
}

/** The tabs across every Automations page. */
export function AutomationTabs({ current }: { current: AutomationPageId | "overview" }) {
  const tabs = [
    { id: "overview", href: "/app/settings/automations", label: "Overview" },
    ...AUTOMATION_PAGES.map((p) => ({ id: p.id, href: p.path, label: p.short })),
  ];
  return (
    <nav aria-label="Automations" className="mb-6 flex max-w-full gap-1 overflow-x-auto rounded-lg bg-muted p-1 w-fit">
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          aria-current={t.id === current ? "page" : undefined}
          className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            t.id === current ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/**
 * On the four audience pages: say so when the master switch or quiet mode
 * means nothing here runs. Both switches themselves live on the Overview.
 */
export function MasterStateNotice({ masterOn, quiet }: { masterOn: boolean; quiet: boolean }) {
  if (masterOn && !quiet) return null;
  return (
    <p
      role="status"
      className={`mb-6 rounded-lg border px-4 py-3 text-xs ${
        quiet
          ? "border-sky-500/50 bg-sky-500/10 text-sky-900 dark:text-sky-200"
          : "border-amber-500/50 bg-amber-500/10 text-amber-900 dark:text-amber-200"
      }`}
    >
      {quiet
        ? "Quiet mode is on: nothing is sent from this account, whatever is switched on below. "
        : "Automations are off: the switches on this page don't run until they're turned on, except any marked “Runs even with automations off”. "}
      <Link href={quiet ? "/app/settings/automations#quiet-mode" : "/app/settings/automations"} className="font-semibold underline underline-offset-2">
        {quiet ? "Quiet mode" : "Turn automations on"}
      </Link>
    </p>
  );
}

/** "Turn all of these on", for the pages whose switches may go on together. */
export function PageBundleButton({ page }: { page: AutomationPage }) {
  if (!page.bundle) return null;
  return (
    <form
      action={applyAutomationPresetAction}
      className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/40 px-4 py-3"
    >
      <p className="text-xs text-muted-foreground">
        Every switch on this page, and only those. Nothing here reaches a client.
      </p>
      <input type="hidden" name="preset" value={`page_${page.id}`} />
      <SubmitButton variant="outline" size="sm" pendingLabel="Turning on…">
        Turn all of these on
      </SubmitButton>
    </form>
  );
}

/** One page's groups, each automation with its switch and, once it is on,
 *  whatever times or completes it right underneath. */
export function AutomationGroupList({
  groups,
  settings,
  masterOn,
  thresholds,
  googleReviewUrl = null,
}: {
  groups: AutomationGroup[];
  settings: AutomationSettings;
  masterOn: boolean;
  thresholds: ThresholdValues;
  googleReviewUrl?: string | null;
}) {
  const clockOut = resolveClockOutThresholds(settings as Record<string, unknown>);
  const strict = settings as Record<string, { enabled: boolean }>;

  return (
    <div className="space-y-6">
      {groups.map((group) => {
        const Icon = group.icon;
        const total = group.automations.length;
        const onCount = group.automations.filter((a) => isAutomationOn(settings, a)).length;
        return (
          <section key={group.id} aria-labelledby={`group-${group.id}`}>
            <div className="mb-2 flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-muted">
                <Icon className="h-4 w-4 text-muted-foreground" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 id={`group-${group.id}`} className="text-sm font-semibold">
                  {group.label}
                </h2>
                <p className="text-xs text-muted-foreground">{group.outcome}</p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  onCount === 0
                    ? "bg-muted text-muted-foreground"
                    : onCount === total
                      ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                      : "bg-amber-500/15 text-amber-700 dark:text-amber-400"
                }`}
              >
                {onCount === 0 ? "off" : `${onCount} of ${total} on`}
              </span>
            </div>

            <ul className="space-y-2">
              {group.automations.map((a) => {
                const on = isAutomationOn(settings, a);
                const live = masterOn || a.ignoresMaster === true;
                return (
                  <li
                    key={a.key}
                    data-automation={a.key}
                    className={`rounded-lg border border-border bg-card p-4 ${live ? "" : "pointer-events-none opacity-50"}`}
                  >
                    {/* flex-wrap + basis: on a phone the controls drop under the
                        text instead of pushing the switch off the screen (the
                        two rows with an "At most" menu ran 87px wide at 375). */}
                    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                      <div className="min-w-0 flex-1 basis-60">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{a.title}</span>
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                            {a.trigger}
                          </span>
                          {a.ignoresMaster && (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              Runs even with automations off
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-muted-foreground">{a.description}</p>
                      </div>
                      <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
                      {a.key === "review_request_after_completion" && (
                        <AutomationFrequencySelect
                          automationKey="review_request_after_completion"
                          current={reviewAskFrequency(strict)}
                          options={REVIEW_ASK_FREQUENCY_OPTIONS}
                        />
                      )}
                      {a.key === "rebooking_prompt_email" && (
                        <AutomationFrequencySelect
                          automationKey="rebooking_prompt_email"
                          current={
                            REBOOKING_FREQUENCY_OPTIONS.find((o) => o.days === rebookingGapDays(strict))?.value ??
                            "monthly"
                          }
                          options={REBOOKING_FREQUENCY_OPTIONS}
                        />
                      )}
                      <form action={toggleAutomationAction} className="shrink-0">
                        <input type="hidden" name="key" value={a.key} />
                        <input type="hidden" name="enabled" value={on ? "false" : "true"} />
                        <SubmitButton
                          variant={on ? "default" : "outline"}
                          size="sm"
                          pendingLabel={on ? "Disabling…" : "Enabling…"}
                        >
                          {on ? "Enabled" : "Disabled"}
                        </SubmitButton>
                      </form>
                      </div>
                    </div>
                    {on && a.key === SAME_DAY_TEXT_KEY && <SameDayTextControls {...resolveSameDayTextSettings(settings)} />}
                    {on && a.key === "gbp_review_request" && <GoogleReviewLinkForm current={googleReviewUrl} />}
                    {on &&
                      (THRESHOLDS_FOR_AUTOMATION[a.key] ?? []).map((spec) => (
                        <ThresholdInline key={spec.field} spec={spec} value={thresholds[spec.field]} />
                      ))}
                    {on && a.key === "shift_clock_out_reminder" && (
                      <div className="mt-3">
                        <ClockOutThresholds
                          graceMinutes={clockOut.graceMinutes}
                          reminderIntervalMinutes={clockOut.reminderIntervalMinutes}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/**
 * The one master switch, on the Overview. It governs every automation page
 * and the feature switches' neighbours alike.
 */
export function MasterSwitchBanner({
  masterOn,
  enabledCount,
}: {
  masterOn: boolean;
  enabledCount: number;
}) {
  return (
    <div
      className={`mb-4 rounded-lg border p-4 ${
        masterOn ? "border-emerald-500/40 bg-emerald-500/5" : "border-amber-500/50 bg-amber-500/10"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2">
          <Zap className={`mt-0.5 h-4 w-4 shrink-0 ${masterOn ? "text-emerald-600" : "text-amber-600"}`} />
          <div>
            <p className="text-sm font-medium">
              {masterOn ? "Automations are on" : "Automations are off"}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {masterOn
                ? `${enabledCount} switch${enabledCount === 1 ? "" : "es"} on across your automation pages. Nothing else fires unless you turn it on.`
                : "No automation runs: no messages to clients, crew or the office, and nothing done for you. Lead email alerts still arrive, and so do alerts about today's work (someone who hasn't clocked in, a no-show); quiet mode below stops those too."}
            </p>
          </div>
        </div>
        <form action={toggleAutomationsMasterAction}>
          <input type="hidden" name="enabled" value={masterOn ? "false" : "true"} />
          <button
            type="submit"
            className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
          >
            {masterOn ? "Turn all off" : "Turn automations on"}
          </button>
        </form>
      </div>
    </div>
  );
}

/**
 * Quiet mode (lib/quiet-mode.ts): the switch above stops automations; this
 * stops everything that would leave the account, for a demo or a test
 * account that should make no noise between uses.
 */
export function QuietModeCard({ quiet }: { quiet: boolean }) {
  return (
    <div
      id="quiet-mode"
      data-testid="quiet-mode"
      className={`mb-4 scroll-mt-20 rounded-lg border p-4 ${
        quiet ? "border-sky-500/50 bg-sky-500/10" : "border-border bg-card"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <BellOff className={`mt-0.5 h-4 w-4 shrink-0 ${quiet ? "text-sky-700 dark:text-sky-400" : "text-muted-foreground"}`} />
          <div className="min-w-0">
            <p className="text-sm font-medium">{quiet ? "Quiet mode is on" : "Quiet mode"}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {quiet
                ? "Nothing is sent from this account: no emails, texts or phone alerts, to clients or to your team, not even the ones you send by hand. Visits, invoices and the bell inside the app carry on as usual."
                : "Stops everything this account would send: emails, texts and phone alerts, to clients and to your team, whatever else is switched on. For a demo or test account between uses. Don't turn it on for a business you run: nobody would be told anything."}
            </p>
          </div>
        </div>
        <form action={setQuietModeAction}>
          <input type="hidden" name="quiet" value={quiet ? "false" : "true"} />
          <button
            type="submit"
            className="rounded-md border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
          >
            {quiet ? "Turn quiet mode off" : "Turn quiet mode on"}
          </button>
        </form>
      </div>
    </div>
  );
}
