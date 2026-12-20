import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ChevronLeft,
  ChevronRight,
  HandCoins,
  Users,
  Wallet,
} from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/status-badge";
import { formatCurrencyCents } from "@/lib/format";
import { getOrgCurrency } from "@/lib/org-currency";
import { getOrgTimezone } from "@/lib/org-timezone";
import { periodContaining, type PaySchedule } from "@/lib/pay-schedule";
import { periodHref } from "@/lib/pay-period";
import { describeRateGaps, loadRateGaps } from "@/lib/pay-rate-gaps";
import { memberDisplayName } from "@/lib/member-display";
import { getTipsOwed } from "@/lib/invoice-tips";
import type { AddonKind } from "@/lib/pay-addons";
import { AddonsCard, type AddonListRow } from "./addons-card";
import {
  assignPaidTipToPeriodAction,
  markTipsPaidAction,
} from "../../actions";

export const metadata = { title: "Pay period" };

function shortDate(ymd: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(`${ymd}T00:00:00Z`));
}

/**
 * One period, both pay systems, one page — the answer to "how much do I
 * owe my employees and how much do I owe my contractors for that pay
 * period." Each half links into its own system for settling.
 */
export default async function PayPeriodPage({
  params,
}: {
  params: Promise<{ range: string }>;
}) {
  const membership = await requireMembership(["owner", "admin"]);
  const { range } = await params;
  const m = range.match(/^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/);
  if (!m) notFound();
  const [, periodStart, periodEnd] = m;

  const admin = createSupabaseAdminClient();
  const [currency, tz] = await Promise.all([
    getOrgCurrency(membership.organization_id),
    getOrgTimezone(membership.organization_id),
  ]);
  // Which org-local calendar day an instant belongs to — the period's
  // boundaries are org days, so UTC slicing misplaces evening work.
  const localYmd = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  // Same period cycler Timesheets has — Brian: "can I have that here
  // too?" Prev/next windows on the org's schedule; next hides once it
  // would step past today.
  const { data: orgSched } = (await admin
    .from("organizations")
    .select("pay_schedule, pay_anchor" as never)
    .eq("id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: { pay_schedule: string | null; pay_anchor: string | null } | null;
  };
  const ymdAddDays = (ymd: string, n: number): string => {
    const d = new Date(`${ymd}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  let pager: {
    prev: { href: string; label: string };
    next: { href: string; label: string } | null;
  } | null = null;
  if (orgSched?.pay_schedule) {
    const sched = orgSched.pay_schedule as PaySchedule;
    const anchor = orgSched.pay_anchor ?? null;
    const today = localYmd.format(new Date());
    const prevW = periodContaining(sched, anchor, ymdAddDays(periodStart, -1));
    const nextW = periodContaining(sched, anchor, ymdAddDays(periodEnd, 1));
    const short = (ymd: string) =>
      new Intl.DateTimeFormat("en-US", {
        timeZone: "UTC",
        month: "short",
        day: "numeric",
      }).format(new Date(`${ymd}T00:00:00Z`));
    pager = {
      prev: {
        href: periodHref(prevW.start, prevW.end),
        label: `${short(prevW.start)} – ${short(prevW.end)}`,
      },
      next:
        nextW.start <= today
          ? {
              href: periodHref(nextW.start, nextW.end),
              label: `${short(nextW.start)} – ${short(nextW.end)}`,
            }
          : null,
    };
  }

  const [{ data: payrollRuns }, { data: subRuns }] = await Promise.all([
    admin
      .from("payroll_runs" as never)
      .select("id, status, total_cents, notes, created_at, paid_at")
      .eq("organization_id" as never, membership.organization_id as never)
      .eq("period_start" as never, periodStart as never)
      .eq("period_end" as never, periodEnd as never)
      .order("created_at" as never, { ascending: false } as never)
      .limit(1) as unknown as Promise<{
      data: Array<{
        id: string;
        status: "draft" | "finalized" | "paid";
        total_cents: number;
        notes: string | null;
        created_at: string;
        paid_at: string | null;
      }> | null;
    }>,
    admin
      .from("subcontractor_pay_runs" as never)
      .select("id, status, total_cents, created_at, paid_at")
      .eq("organization_id" as never, membership.organization_id as never)
      .eq("period_start" as never, periodStart as never)
      .eq("period_end" as never, periodEnd as never)
      .order("created_at" as never, { ascending: false } as never)
      .limit(1) as unknown as Promise<{
      data: Array<{
        id: string;
        status: string;
        total_cents: number;
        created_at: string;
        paid_at: string | null;
      }> | null;
    }>,
  ]);

  const payrollRun = payrollRuns?.[0] ?? null;
  const subRun = subRuns?.[0] ?? null;

  const [paidTipsResult, legacyTipsResult, tipsOwed] = await Promise.all([
    admin
      .from("invoice_tips" as never)
      .select(
        "id, amount_cents, membership_id, membership:memberships ( display_name, profile:profiles ( full_name ) )",
      )
      .eq("organization_id" as never, membership.organization_id as never)
      .eq("paid_period_start" as never, periodStart as never)
      .eq("paid_period_end" as never, periodEnd as never)
      .not("paid_out_at" as never, "is" as never, null as never)
      .eq("kept_by_business" as never, false as never)
      .order("paid_out_at" as never, { ascending: true } as never) as unknown as Promise<{
      data: Array<{
        id: string;
        amount_cents: number;
        membership_id: string | null;
        membership: {
          display_name: string | null;
          profile: { full_name: string | null } | null;
        } | null;
      }> | null;
      error: { message: string } | null;
    }>,
    admin
      .from("invoice_tips" as never)
      .select(
        "id, amount_cents, paid_out_at, membership:memberships ( display_name, profile:profiles ( full_name ) )",
      )
      .eq("organization_id" as never, membership.organization_id as never)
      .not("paid_out_at" as never, "is" as never, null as never)
      .is("paid_period_start" as never, null as never)
      .is("paid_period_end" as never, null as never)
      .eq("kept_by_business" as never, false as never)
      .order("paid_out_at" as never, { ascending: false } as never)
      .limit(2000) as unknown as Promise<{
      data: Array<{
        id: string;
        amount_cents: number;
        paid_out_at: string;
        membership: {
          display_name: string | null;
          profile: { full_name: string | null } | null;
        } | null;
      }> | null;
      error: { message: string } | null;
    }>,
    getTipsOwed(membership.organization_id),
  ]);
  if (paidTipsResult.error) {
    console.error(
      "[payroll/period] could not load paid tips:",
      paidTipsResult.error.message,
    );
    throw new Error("Could not load tips paid in this period.");
  }
  if (legacyTipsResult.error) {
    console.error(
      "[payroll/period] could not load unassigned paid tips:",
      legacyTipsResult.error.message,
    );
    throw new Error("Could not load paid tips without a period.");
  }

  const paidTipByMember = new Map<
    string | null,
    { membershipId: string | null; name: string; amountCents: number; count: number }
  >();
  for (const tip of paidTipsResult.data ?? []) {
    const key = tip.membership_id;
    const row = paidTipByMember.get(key) ?? {
      membershipId: key,
      name: tip.membership ? memberDisplayName(tip.membership) : "Not yet assigned",
      amountCents: 0,
      count: 0,
    };
    row.amountCents += tip.amount_cents;
    row.count += 1;
    paidTipByMember.set(key, row);
  }
  const paidTipRows = [...paidTipByMember.values()].sort(
    (a, b) => b.amountCents - a.amountCents || a.name.localeCompare(b.name),
  );
  const paidTipTotal = paidTipRows.reduce((sum, row) => sum + row.amountCents, 0);
  const legacyTipRows = legacyTipsResult.data ?? [];

  // Hours nobody can price. A warning, so a failed read just goes without it.
  const rateGapWarning = describeRateGaps(
    await loadRateGaps(admin, membership.organization_id, periodStart, periodEnd, tz).catch((err) => {
      console.error("[payroll/period] could not check pay rates:", err);
      return [];
    }),
    payrollRun || subRun ? "prepared" : "before_prepare",
  );

  // ── On-call bench, inside the period ─────────────────────────────────
  // Brian: "there's always gonna be subcontractors even from the bench
  // ... they should all fall under August first to the fifteenth." Bench
  // pay is flat per claimed offer and settles through each contact's
  // running ledger — but it EARNS inside a window, so the window shows
  // it: claims whose completed booking was scheduled in this period.
  const { data: benchClaims } = (await admin
    .from("job_offer_claims" as never)
    .select(
      "contact_id, contact:freelancer_contacts ( id, full_name ), offer:job_offers ( pay_cents, booking:bookings ( status, scheduled_at, organization_id ) )",
    )
    .eq("organization_id" as never, membership.organization_id as never)
    .not("contact_id", "is", null)
    .limit(2000)) as unknown as {
    data: Array<{
      contact_id: string | null;
      contact: { id: string; full_name: string | null } | null;
      offer: {
        pay_cents: number | null;
        booking: {
          status: string;
          scheduled_at: string;
          organization_id: string;
        } | null;
      } | null;
    }> | null;
  };
  const benchByContact = new Map<
    string,
    { name: string; jobs: number; cents: number }
  >();
  for (const c of benchClaims ?? []) {
    const b = c.offer?.booking;
    if (!c.contact_id || !b) continue;
    if (b.organization_id !== membership.organization_id) continue;
    if (b.status !== "completed") continue;
    const day = localYmd.format(new Date(b.scheduled_at));
    if (day < periodStart || day > periodEnd) continue;
    const row = benchByContact.get(c.contact_id) ?? {
      name: c.contact?.full_name ?? "On-call cleaner",
      jobs: 0,
      cents: 0,
    };
    row.jobs += 1;
    row.cents += c.offer?.pay_cents ?? 0;
    benchByContact.set(c.contact_id, row);
  }
  const benchRows = [...benchByContact.entries()]
    .map(([id, r]) => ({ id, ...r }))
    .sort((a, b) => b.cents - a.cents);
  const benchTotal = benchRows.reduce((s2, r) => s2 + r.cents, 0);
  const paidDateLabel = (iso: string) =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(iso));

  const [{ data: payrollItems }, { data: subItems }] = await Promise.all([
    payrollRun
      ? (admin
          .from("payroll_items" as never)
          .select(
            "employee_name, hours_worked, regular_pay_cents, bonus_cents, adjustment_cents, pto_pay_cents, total_cents",
          )
          .eq("payroll_run_id" as never, payrollRun.id as never)
          .order("total_cents" as never, {
            ascending: false,
          } as never) as unknown as Promise<{
          data: Array<{
            employee_name: string;
            hours_worked: number;
            regular_pay_cents: number;
            bonus_cents: number;
            adjustment_cents: number;
            pto_pay_cents: number;
            total_cents: number;
          }> | null;
        }>)
      : Promise.resolve({ data: null }),
    subRun
      ? (admin
          .from("subcontractor_pay_items" as never)
          .select("payee_name, minutes, total_cents, addons_cents, reimbursement_cents")
          .eq("run_id" as never, subRun.id as never)
          .order("total_cents" as never, {
            ascending: false,
          } as never) as unknown as Promise<{
          data: Array<{
            payee_name: string;
            minutes: number;
            total_cents: number;
            addons_cents: number;
            reimbursement_cents: number;
          }> | null;
        }>)
      : Promise.resolve({ data: null }),
  ]);

  // ── Add-ons dated in this period ─────────────────────────────────────
  // Read apart from the rest and allowed to fail quietly: the period page
  // must still open if the add-ons table is missing or briefly unreadable.
  const [addonRes, contractorRes] = await Promise.all([
    (admin
      .from("pay_addons" as never)
      .select(
        "id, kind, amount_cents, work_date, note, subcontractor_run_id, person:memberships!pay_addons_membership_id_fkey ( display_name, profile:profiles ( full_name ) )",
      )
      .eq("organization_id" as never, membership.organization_id as never)
      .gte("work_date" as never, periodStart as never)
      .lte("work_date" as never, periodEnd as never)
      .order("work_date" as never, { ascending: true } as never)
      .limit(500) as unknown as Promise<{
      data: Array<{
        id: string;
        kind: AddonKind;
        amount_cents: number;
        work_date: string;
        note: string;
        subcontractor_run_id: string | null;
        person: { display_name: string | null; profile: { full_name: string | null } | null } | null;
      }> | null;
      error: { message: string } | null;
    }>).then(
      (r) => r,
      () => ({ data: null, error: { message: "unreadable" } }),
    ),
    admin
      .from("memberships")
      .select("id, display_name, profile:profiles ( full_name )")
      .eq("organization_id", membership.organization_id)
      .eq("engagement" as never, "subcontractor" as never)
      .eq("status", "active")
      .limit(500) as unknown as Promise<{
      data: Array<{ id: string; display_name: string | null; profile: { full_name: string | null } | null }> | null;
    }>,
  ]);
  const addonsReadable = !addonRes.error;
  const addonRows: AddonListRow[] = (addonRes.data ?? []).map((a) => ({
    id: a.id,
    name: a.person ? memberDisplayName(a.person) : "Someone",
    kind: a.kind,
    amountLabel: formatCurrencyCents(a.amount_cents, currency),
    dayLabel: shortDate(a.work_date),
    note: a.note,
    onStatement: a.subcontractor_run_id != null,
  }));
  const addonTotal = (addonRes.data ?? []).reduce((sum, a) => sum + a.amount_cents, 0);
  const contractorPeople = (contractorRes.data ?? [])
    .map((p) => ({ id: p.id, name: memberDisplayName(p) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const todayYmd = localYmd.format(new Date());
  const addonMax = periodEnd < todayYmd ? periodEnd : todayYmd;

  const combined =
    (payrollRun?.total_cents ?? 0) + (subRun?.total_cents ?? 0) + benchTotal;

  const tone = (status: string) =>
    status === "paid" ? "green" : status === "finalized" ? "blue" : "neutral";

  return (
    <PageShell
      title={`Pay period ${shortDate(periodStart)} → ${shortDate(periodEnd)}`}
      description={
        combined > 0
          ? `${formatCurrencyCents(combined, currency)} earned across employees, contractors, and the bench this period.`
          : "Nothing was owed in this period."
      }
      actions={
        <Link
          href="/app/payroll"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ChevronLeft className="h-4 w-4" />
          Payroll
        </Link>
      }
    >
      <div className="max-w-3xl space-y-6">
        {pager && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-4 py-2.5">
            <Link
              href={pager.prev.href}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ‹ {pager.prev.label}
            </Link>
            <span className="text-xs font-medium text-muted-foreground">
              pay periods
            </span>
            {pager.next ? (
              <Link
                href={pager.next.href}
                className="text-xs text-muted-foreground hover:text-foreground"
              >
                {pager.next.label} ›
              </Link>
            ) : (
              <span className="text-xs text-muted-foreground/50">
                current period
              </span>
            )}
          </div>
        )}

        {rateGapWarning && (
          <p className="rounded-lg border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
            {rateGapWarning}
          </p>
        )}

        {!payrollRun && !subRun && (
          <p className="rounded-lg border border-dashed border-border bg-muted/20 p-8 text-center text-sm text-muted-foreground">
            This period hasn&rsquo;t been prepared yet — start it from the
            Payroll page. Add any travel or reimbursements below first, so
            they go on the statement.
          </p>
        )}

        {/* ── Employees ─────────────────────────────────────────────── */}
        {payrollRun && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Users className="h-4 w-4" />
                Employees
              </h2>
              <div className="flex items-center gap-3">
                <span className="text-lg font-bold tabular-nums">
                  {formatCurrencyCents(payrollRun.total_cents, currency)}
                </span>
                <StatusBadge tone={tone(payrollRun.status)}>
                  {payrollRun.status}
                </StatusBadge>
                <Link
                  href={`/app/payroll/${payrollRun.id}`}
                  className={buttonVariants({ size: "sm" })}
                >
                  {payrollRun.status === "draft"
                    ? "Review & finalize"
                    : payrollRun.status === "finalized"
                      ? "Mark as paid"
                      : "Open run"}
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
            {payrollRun.notes && (
              <p className="border-b border-border bg-amber-50 px-5 py-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                {payrollRun.notes}
              </p>
            )}
            <ul className="divide-y divide-border/60">
              {(payrollItems ?? []).map((i, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"
                >
                  <span className="min-w-0 truncate font-medium">
                    {i.employee_name}
                  </span>
                  <span className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
                    <span className="tabular-nums">{i.hours_worked}h</span>
                    {i.bonus_cents > 0 && (
                      <span className="tabular-nums">
                        +{formatCurrencyCents(i.bonus_cents, currency)} bonus
                      </span>
                    )}
                    {(i.adjustment_cents ?? 0) !== 0 && (
                      <span className="tabular-nums">
                        {i.adjustment_cents < 0 ? "−" : "+"}
                        {formatCurrencyCents(Math.abs(i.adjustment_cents), currency)} adjustment
                      </span>
                    )}
                    {i.pto_pay_cents > 0 && (
                      <span className="tabular-nums">
                        +{formatCurrencyCents(i.pto_pay_cents, currency)} PTO
                      </span>
                    )}
                    <span className="text-sm font-semibold tabular-nums text-foreground">
                      {formatCurrencyCents(i.total_cents, currency)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!payrollRun && subRun && (
          <p className="text-xs text-muted-foreground">
            No unpaid employee hours, bonuses, or PTO landed in this period.
          </p>
        )}

        {/* ── Contractors ───────────────────────────────────────────── */}
        {subRun && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Wallet className="h-4 w-4" />
                Contractors
              </h2>
              <div className="flex items-center gap-3">
                <span className="text-lg font-bold tabular-nums">
                  {formatCurrencyCents(subRun.total_cents, currency)}
                </span>
                <StatusBadge tone={tone(subRun.status)}>
                  {subRun.status}
                </StatusBadge>
                <Link
                  href="/app/payroll/contractors"
                  className={buttonVariants({ size: "sm", variant: "outline" })}
                >
                  {subRun.status === "paid" ? "Open statements" : "Settle"}
                  <ChevronRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
            <ul className="divide-y divide-border/60">
              {(subItems ?? []).map((i, idx) => (
                <li
                  key={idx}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"
                >
                  <span className="min-w-0 truncate font-medium">
                    {i.payee_name}
                  </span>
                  <span className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {Math.floor(i.minutes / 60)}h {i.minutes % 60}m
                    </span>
                    {(i.addons_cents ?? 0) > 0 && (
                      <span className="tabular-nums">
                        +{formatCurrencyCents(i.addons_cents, currency)} add-ons
                      </span>
                    )}
                    <span className="text-sm font-semibold tabular-nums text-foreground">
                      {formatCurrencyCents(i.total_cents, currency)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-border px-5 py-2 text-[11px] text-muted-foreground">
              Contractors are part of every pay period — they settle through
              their statement rather than the employee run only because the
              tax treatment differs. Same window, same page.
            </p>
          </section>
        )}
        {(paidTipRows.length > 0 ||
          tipsOwed.rows.length > 0 ||
          legacyTipRows.length > 0) && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <HandCoins className="h-4 w-4" />
                Tips
              </h2>
              {paidTipRows.length > 0 && (
                <span className="text-lg font-bold tabular-nums">
                  {formatCurrencyCents(paidTipTotal, currency)}
                </span>
              )}
            </div>
            <p className="px-5 pt-3 text-xs text-muted-foreground">
              Tips are shown separately and are not included in employee wages,
              contractor statements, or their tax calculations.
            </p>
            {paidTipRows.length > 0 && (
              <div>
                <h3 className="px-5 pt-4 text-sm font-semibold">
                  Paid in this period
                </h3>
                <ul className="divide-y divide-border/60">
                  {paidTipRows.map((row) => (
                    <li
                      key={row.membershipId ?? "unattributed"}
                      className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"
                    >
                      <span className="min-w-0 truncate font-medium">
                        {row.name}
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          {row.count} tip{row.count === 1 ? "" : "s"}
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold tabular-nums">
                        {formatCurrencyCents(row.amountCents, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {tipsOwed.rows.length > 0 && (
              <div className="border-t border-border">
                <h3 className="px-5 pt-4 text-sm font-semibold">
                  Tips to pass on
                </h3>
                <p className="px-5 pt-1 text-xs text-muted-foreground">
                  Marking a cleaner paid assigns all their outstanding tips to
                  this period.
                </p>
                <ul className="divide-y divide-border/60">
                  {tipsOwed.rows.map((row) => (
                    <li
                      key={row.membershipId ?? "unattributed"}
                      className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"
                    >
                      <span className="min-w-0 truncate font-medium">
                        {row.name}
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="font-semibold tabular-nums">
                          {formatCurrencyCents(row.amountCents, currency)}
                        </span>
                        <form action={markTipsPaidAction}>
                          <input
                            type="hidden"
                            name="membership_id"
                            value={row.membershipId ?? ""}
                          />
                          <input
                            type="hidden"
                            name="period_start"
                            value={periodStart}
                          />
                          <input
                            type="hidden"
                            name="period_end"
                            value={periodEnd}
                          />
                          <button
                            type="submit"
                            className="rounded-md border border-border px-2 py-1 text-[11px] font-medium transition-colors hover:bg-muted"
                          >
                            Mark paid
                          </button>
                        </form>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {legacyTipRows.length > 0 && (
              <div className="border-t border-border">
                <h3 className="px-5 pt-4 text-sm font-semibold">
                  Previously paid tips without a period
                </h3>
                <p className="px-5 pt-1 text-xs text-muted-foreground">
                  These were settled before period tracking. Assign each tip
                  explicitly; its paid date is not used to guess a period.
                </p>
                <ul className="divide-y divide-border/60">
                  {legacyTipRows.map((tip) => (
                    <li
                      key={tip.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="font-medium">
                          {tip.membership
                            ? memberDisplayName(tip.membership)
                            : "Not yet assigned"}
                        </span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          Paid {paidDateLabel(tip.paid_out_at)}
                        </span>
                      </span>
                      <span className="flex shrink-0 items-center gap-3">
                        <span className="font-semibold tabular-nums">
                          {formatCurrencyCents(tip.amount_cents, currency)}
                        </span>
                        <form action={assignPaidTipToPeriodAction}>
                          <input
                            type="hidden"
                            name="tip_id"
                            value={tip.id}
                          />
                          <input
                            type="hidden"
                            name="period_start"
                            value={periodStart}
                          />
                          <input
                            type="hidden"
                            name="period_end"
                            value={periodEnd}
                          />
                          <button
                            type="submit"
                            className="rounded-md border border-border px-2 py-1 text-[11px] font-medium transition-colors hover:bg-muted"
                          >
                            Assign to this period
                          </button>
                        </form>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}
        {addonsReadable && (contractorPeople.length > 0 || addonRows.length > 0) && (
          <AddonsCard
            rows={addonRows}
            people={contractorPeople}
            defaultDate={addonMax}
            minDate={periodStart}
            maxDate={addonMax}
            totalLabel={addonTotal > 0 ? formatCurrencyCents(addonTotal, currency) : null}
            canManage
            statementPrepared={subRun != null}
          />
        )}

        {benchRows.length > 0 && (
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Wallet className="h-4 w-4" />
                On-call bench
              </h2>
              <span className="text-lg font-bold tabular-nums">
                {formatCurrencyCents(benchTotal, currency)}
              </span>
            </div>
            <ul className="divide-y divide-border/60">
              {benchRows.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm"
                >
                  <span className="min-w-0 truncate font-medium">{r.name}</span>
                  <span className="flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {r.jobs} job{r.jobs === 1 ? "" : "s"}
                    </span>
                    <span className="text-sm font-semibold tabular-nums text-foreground">
                      {formatCurrencyCents(r.cents, currency)}
                    </span>
                    <Link
                      href={`/app/payroll/contractors/${r.id}`}
                      className={buttonVariants({
                        size: "sm",
                        variant: "outline",
                      })}
                    >
                      Ledger
                      <ChevronRight className="h-3.5 w-3.5" />
                    </Link>
                  </span>
                </li>
              ))}
            </ul>
            <p className="border-t border-border px-5 py-2 text-[11px] text-muted-foreground">
              Flat pay per claimed job, earned in this window. Settled on each
              cleaner&rsquo;s running ledger — record a payout there and the
              balance carries across periods.
            </p>
          </section>
        )}

        {!subRun && payrollRun && (
          <p className="text-xs text-muted-foreground">
            No unpaid contractor hours landed in this period. (On-call bench
            payouts settle per job on{" "}
            <Link href="/app/payroll/contractors" className="underline">
              Contractor pay
            </Link>
            .)
          </p>
        )}
      </div>
    </PageShell>
  );
}
