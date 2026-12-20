import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { memberDisplayName } from "@/lib/member-display";
import { formatCurrencyCents } from "@/lib/format";
import {
  EmployeeEditForm,
  type EmployeeEditDefaults,
} from "./employee-edit-form";
import { SettleBonusButton } from "./settle-bonus-button";
import { parseCapabilities } from "@/lib/capabilities";
import { DeleteEmployeeForm } from "./delete-employee-form";
import { ForceDeleteForm } from "./force-delete-form";
import { RecoveryLinkCard } from "./recovery-link-card";
import { LastWorkingDayCard } from "./last-working-day-card";
import {
  seriesNamingMember,
  seriesNames,
  type SeriesNamingMember,
  type SeriesRow,
  type UpcomingVisit,
} from "@/lib/series-naming-member";
import { getOrgTimezone } from "@/lib/org-timezone";
import { formatDate } from "@/lib/format";

export const metadata = { title: "Edit employee" };

export default async function EditEmployeePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const viewer = await requireMembership(["owner", "admin"]);
  const { id } = await params;

  // Use admin client so we can read memberships across the org without RLS
  // complications — the access check above (owner/admin) is the gate.
  const admin = createSupabaseAdminClient();

  const { data: member, error } = (await admin
    .from("memberships")
    .select(
      "id, organization_id, profile_id, role, engagement, status, pay_rate_cents, capabilities, display_name, contact_email, contact_phone, last_working_day, profile:profiles(full_name, phone)" as never,
    )
    .eq("id", id)
    .eq("organization_id", viewer.organization_id)
    .maybeSingle()) as unknown as {
    data: {
      capabilities: unknown;
      id: string;
      organization_id: string;
      profile_id: string | null;
      role: "owner" | "admin" | "manager" | "employee";
      engagement: string | null;
      status: "active" | "invited" | "disabled";
      pay_rate_cents: number | null;
      display_name: string | null;
      contact_email: string | null;
      contact_phone: string | null;
      last_working_day: string | null;
      profile: { full_name: string | null; phone: string | null } | null;
    } | null;
    error: { message: string } | null;
  };

  // Notes and address live in the admin-only membership_admin_data table.
  // Fetched separately so the blanket memberships SELECT policy can't expose
  // these fields to employees querying the Supabase REST API directly.
  const { data: adminData } = (await admin
    .from("membership_admin_data" as never)
    .select("notes, address, accommodations, exit_reason, gst_registered")
    .eq("membership_id" as never, id as never)
    .maybeSingle()) as unknown as {
    data: {
      notes: string | null;
      address: string | null;
      accommodations: string | null;
      exit_reason: string | null;
      gst_registered: boolean | null;
    } | null;
  };

  if (error) throw error;
  if (!member) notFound();

  const isSelf = member.id === viewer.id;

  // The recurring series that still name someone with a last working day:
  // each goes on making visits without them until it gets a new crew
  // (series-naming-member.ts). Read only when a date is set. A failed read
  // shows no list; the card itself still works.
  let stillOnSeries: Array<SeriesNamingMember & { visitLabel: string | null }> = [];
  if (member.status === "active" && member.last_working_day) {
    try {
      const { data: seriesRows, error: seriesErr } = (await admin
        .from("booking_series")
        .select("id, assigned_to, crew, pattern, ends_at, client:clients ( name )" as never)
        .eq("organization_id", viewer.organization_id)
        .eq("active", true)
        .limit(2000)) as unknown as {
        data: Array<{
          id: string;
          assigned_to: string | null;
          crew: unknown;
          pattern: string;
          ends_at: string | null;
          client: { name: string | null } | null;
        }> | null;
        error: { message: string } | null;
      };
      if (seriesErr) throw new Error(seriesErr.message);
      const naming: SeriesRow[] = (seriesRows ?? [])
        .filter((s) => seriesNames(s, member.id))
        .map((s) => ({
          id: s.id,
          assigned_to: s.assigned_to,
          crew: s.crew,
          pattern: s.pattern,
          ends_at: s.ends_at,
          client_name: s.client?.name ?? null,
        }));
      if (naming.length > 0) {
        const upcoming: UpcomingVisit[] = [];
        const ids = naming.map((s) => s.id);
        for (let i = 0; i < ids.length; i += 100) {
          const { data: visits, error: visitsErr } = (await admin
            .from("bookings")
            .select("id, series_id, scheduled_at")
            .eq("organization_id", viewer.organization_id)
            .in("series_id", ids.slice(i, i + 100))
            .in("status", ["pending", "confirmed"])
            .gte("scheduled_at", new Date().toISOString())
            .order("scheduled_at", { ascending: true })
            .limit(5000)) as unknown as {
            data: UpcomingVisit[] | null;
            error: { message: string } | null;
          };
          if (visitsErr) throw new Error(visitsErr.message);
          upcoming.push(...(visits ?? []));
        }
        const tz = await getOrgTimezone(viewer.organization_id);
        stillOnSeries = seriesNamingMember(naming, upcoming, member.id, member.last_working_day, tz).map((s) => ({
          ...s,
          visitLabel: s.visitAt ? formatDate(s.visitAt, tz) : null,
        }));
      }
    } catch (err) {
      console.error("[employees] could not read the series this person is still on:", err);
    }
  }

  // What deactivating would leave owed — shown BEFORE the owner flips the
  // switch, so the settlement is part of the decision instead of a surprise
  // in the notification afterwards. Active members only; the disabled
  // member's version lives on their file page.
  const settlement =
    member.status === "active" && !isSelf
      ? await (async () => {
          const { getFinalSettlement } = await import("@/lib/final-settlement");
          return getFinalSettlement(
            admin,
            viewer.organization_id,
            member.id,
            member.pay_rate_cents,
          );
        })()
      : null;

  // The pending bonuses themselves, so each can be settled right here. The
  // same rows getFinalSettlement adds up: pending, and not already claimed
  // by a pay run.
  const { data: pendingBonuses } =
    settlement && settlement.bonusCents > 0
      ? ((await admin
          .from("bonuses")
          .select("id, amount_cents, reason, bonus_type, period_end")
          .eq("organization_id", viewer.organization_id)
          .eq("employee_id", member.id)
          .eq("status", "pending")
          .is("payroll_run_id", null)
          .order("created_at", { ascending: true })) as unknown as {
          data: Array<{
            id: string;
            amount_cents: number;
            reason: string | null;
            bonus_type: string | null;
            period_end: string | null;
          }> | null;
        })
      : { data: null };

  // Derive the display name the form should pre-fill:
  // If there's an admin override (display_name) use that; otherwise fall
  // back to their profile name. Shadow employees only have display_name.
  const currentDisplayName = memberDisplayName({
    display_name: member.display_name,
    profile: member.profile,
  });

  const defaults: EmployeeEditDefaults = {
    display_name: currentDisplayName,
    contact_email: member.contact_email,
    contact_phone: member.contact_phone ?? member.profile?.phone ?? null,
    address: adminData?.address ?? null,
    notes: adminData?.notes ?? null,
    accommodations: adminData?.accommodations ?? null,
    role: member.role,
    engagement: member.engagement,
    pay_rate_cents: member.pay_rate_cents,
    gst_registered: adminData?.gst_registered ?? false,
    status: member.status,
    exit_reason: adminData?.exit_reason ?? null,
    is_shadow: member.profile_id === null,
    capabilities: parseCapabilities(member.capabilities),
  };

  const owed =
    settlement &&
    (settlement.totalCents > 0 ||
      settlement.ptoCount > 0 ||
      settlement.flaggedCount > 0);

  return (
    <PageShell
      title="Edit employee"
      description={currentDisplayName}
      actions={
        <Link
          href="/app/employees"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>
      }
    >
      <div className="max-w-2xl space-y-6">
        {/* Settlement preview — what firing this person TODAY leaves owed.
            Rendered above the form so it's read before the status select is
            touched. Quiet when nothing is outstanding. */}
        {owed && settlement && (
          <div className="rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
            <p className="font-semibold">
              If deactivated today, still owed:{" "}
              {formatCurrencyCents(settlement.totalCents)}
            </p>
            <p className="mt-0.5 text-xs opacity-90">
              Each line says where to settle it. You can deactivate first and
              settle afterwards; nothing is lost either way.
            </p>
            <ul className="mt-2 space-y-2 text-xs">
              {settlement.unpaidHoursCents > 0 && (
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">{formatCurrencyCents(settlement.unpaidHoursCents)}</span> in unpaid
                    hours. The next pay run picks these up.
                  </span>
                  <Link href="/app/payroll" className="font-medium underline underline-offset-2">
                    Open Payroll
                  </Link>
                </li>
              )}
              {(pendingBonuses ?? []).map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0">
                    <span className="font-semibold">{formatCurrencyCents(b.amount_cents)}</span> pending bonus
                    {b.reason ? `: ${b.reason}` : ""}
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    <Link href="/app/bonuses" className="font-medium underline underline-offset-2">
                      Open Bonuses
                    </Link>
                    <SettleBonusButton id={b.id} />
                  </span>
                </li>
              ))}
              {settlement.tipsCents > 0 && (
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">{formatCurrencyCents(settlement.tipsCents)}</span> in tips owed.
                  </span>
                  <Link href="/app/payroll" className="font-medium underline underline-offset-2">
                    Settle on Payroll
                  </Link>
                </li>
              )}
              {settlement.inFlightRuns.map((r) => (
                <li key={`${r.kind}-${r.runId}`} className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <span className="font-semibold">{formatCurrencyCents(r.cents)}</span> in a{" "}
                    {r.kind === "contractor" ? "contractor statement" : "pay run"} ({r.periodStart} to {r.periodEnd})
                    that hasn&rsquo;t been marked paid.
                  </span>
                  <Link href={r.href} className="font-medium underline underline-offset-2">
                    Open it
                  </Link>
                </li>
              ))}
              {settlement.ptoCount > 0 && (
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {settlement.ptoHours}h of approved future time off. Pay it or cancel it; it isn&rsquo;t in the
                    total.
                  </span>
                  <Link href="/app/timesheets" className="font-medium underline underline-offset-2">
                    Open Timesheets
                  </Link>
                </li>
              )}
              {settlement.flaggedCount > 0 && (
                <li className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {settlement.flaggedCount} flagged shift{settlement.flaggedCount === 1 ? "" : "s"} waiting for
                    review.
                  </span>
                  <Link href="/app/timesheets" className="font-medium underline underline-offset-2">
                    Open Timesheets
                  </Link>
                </li>
              )}
            </ul>
          </div>
        )}
        <div className="rounded-lg border border-border bg-card p-6">
          <EmployeeEditForm
            memberId={member.id}
            defaults={defaults}
            viewerRole={viewer.role as "owner" | "admin" | "manager" | "employee"}
            isSelf={isSelf}
          />
        </div>

        {member.status === "active" && (
          <LastWorkingDayCard
            memberId={member.id}
            memberName={currentDisplayName}
            current={member.last_working_day}
            stillOnSeries={stillOnSeries}
          />
        )}

        {/* Emergency password recovery — hand-deliverable reset link for
            when the employee can't reset themselves (email rate-limited,
            stuck in spam, lost access to inbox, etc). Hidden for shadow
            members (no auth account) and for self-edit (use the normal
            settings flow on your own account). */}
        {!defaults.is_shadow && !isSelf && (
          <RecoveryLinkCard
            memberId={member.id}
            memberName={currentDisplayName}
          />
        )}

        {/* Danger zone — two flavors of delete for owners.
            "Delete employee" is the gentle path: requires the member to
            be Disabled first, leaves their auth login account intact.
            "Force-remove" is the nuclear path: works on any status and
            also wipes the auth user. Use this when an account is broken
            (couldn't reset password, never accepted invite, MFA-stuck)
            and you want a clean slate to re-invite from. */}
        {viewer.role === "owner" && !isSelf && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6">
            <h2 className="text-sm font-semibold text-destructive">
              Danger zone
            </h2>

            {member.status === "disabled" && (
              <div className="mt-3 border-b border-destructive/20 pb-4">
                <p className="text-xs text-muted-foreground">
                  <strong className="text-foreground">Delete employee.</strong>{" "}
                  Permanently removes this employee from your organization but
                  leaves their login account intact. Only for someone with no
                  recorded shifts, bonuses or payroll history: those records
                  would be deleted with them, so anyone who has worked stays
                  deactivated. Jobs they were assigned to remain, unassigned.
                </p>
                <div className="mt-3">
                  <DeleteEmployeeForm
                    memberId={member.id}
                    name={currentDisplayName}
                  />
                </div>
              </div>
            )}

            <div className={member.status === "disabled" ? "mt-4" : "mt-3"}>
              <p className="text-xs text-muted-foreground">
                <strong className="text-foreground">Force-remove.</strong>{" "}
                Removes this employee AND deletes their login account in one
                step. Use when the account is broken or stuck and you want to
                re-invite the same email from scratch. Works regardless of
                status.
              </p>
              <div className="mt-3">
                <ForceDeleteForm
                  memberId={member.id}
                  name={currentDisplayName}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </PageShell>
  );
}
