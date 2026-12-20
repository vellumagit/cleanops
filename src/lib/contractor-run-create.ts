import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { runFailClosed } from "@/lib/supabase/query-guard";
import { getOrgTimezone } from "@/lib/org-timezone";
import { zonedDayStartUtc, zonedMidnightUtc } from "@/lib/wall-clock";
import { memberDisplayName } from "@/lib/member-display";
import {
  applyStatementTax,
  groupEntriesForRun,
  runTotalCents,
  type RunItemDraft,
  type TaxedRunItem,
} from "@/lib/subcontractor-run";
import { totalAddons, type AddonRow } from "@/lib/pay-addons";

/**
 * Subcontractor statement creation, moved verbatim from
 * generateSubcontractorRunAction so the period-prepare flow and the cron
 * autodraft share it with the payroll-run twin. Sub-era hours only
 * (engagement snapshot), capped needs_review hours block, claim-guarded
 * stamps unwind on a lost race. `includeStragglers` sweeps older unpaid
 * sub-era hours into the statement, same rule as the payroll side.
 */

export type CreateStatementOutcome =
  | { ok: true; id: string; totalCents: number }
  | { ok: false; error: string; nothing?: boolean; flagged?: number };

type CreateStatementOpts = {
  organizationId: string;
  createdByMembershipId: string;
  periodStart: string;
  periodEnd: string;
  includeStragglers?: boolean;
};

/**
 * Same rule as the employee run (payroll-run-create.ts): a statement is
 * money, so a failed read rejects the prepare rather than counting as no
 * hours and producing a short statement that looks finished.
 */
export function createContractorRunForOrg(opts: CreateStatementOpts): Promise<CreateStatementOutcome> {
  return runFailClosed(() => createContractorRunForOrgImpl(opts));
}

async function createContractorRunForOrgImpl(opts: CreateStatementOpts): Promise<CreateStatementOutcome> {
  const {
    organizationId,
    createdByMembershipId,
    periodStart: period_start,
    periodEnd: period_end,
    includeStragglers = false,
  } = opts;
  const admin = createSupabaseAdminClient();

  const orgTz = await getOrgTimezone(organizationId);
  const fromIso = zonedMidnightUtc(period_start, orgTz).toISOString();
  const toIso = zonedDayStartUtc(
    zonedMidnightUtc(period_end, orgTz),
    orgTz,
    1,
  ).toISOString();

  const { data: subs } = (await admin
    .from("memberships")
    .select("id, pay_rate_cents, display_name, profile:profiles ( full_name )")
    .eq("organization_id", organizationId)
    .eq("engagement" as never, "subcontractor" as never)) as unknown as {
    data: Array<{
      id: string;
      pay_rate_cents: number | null;
      display_name: string | null;
      profile: { full_name: string | null } | null;
    }> | null;
  };
  const subIds = (subs ?? []).map((s) => s.id);
  const eraFilter =
    subIds.length > 0
      ? `engagement_snapshot.eq.subcontractor,and(engagement_snapshot.is.null,employee_id.in.(${subIds.join(",")}))`
      : "engagement_snapshot.eq.subcontractor";

  let flaggedQuery = admin
    .from("time_entries")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .is("payroll_run_id", null)
    .is("subcontractor_run_id" as never, null as never)
    .lt("clock_in_at", toIso)
    .or(eraFilter)
    .eq("needs_review" as never, true as never);
  if (!includeStragglers) flaggedQuery = flaggedQuery.gte("clock_in_at", fromIso);
  const { count: unreviewed } = (await flaggedQuery) as unknown as {
    count: number | null;
  };
  if ((unreviewed ?? 0) > 0) {
    return {
      ok: false,
      flagged: unreviewed ?? 0,
      error: `${unreviewed} shift${unreviewed === 1 ? "" : "s"} still need${unreviewed === 1 ? "s" : ""} review — nobody clocked out and the system capped the hours. Confirm or correct them on Timesheets, then generate.`,
    };
  }

  let entriesQuery = admin
    .from("time_entries")
    .select(
      "id, employee_id, clock_in_at, clock_out_at, pay_rate_cents_snapshot" as never,
    )
    .eq("organization_id", organizationId)
    .is("payroll_run_id", null)
    .is("subcontractor_run_id" as never, null as never)
    .eq("needs_review" as never, false as never)
    .not("clock_out_at", "is", null)
    .lt("clock_in_at", toIso)
    .or(eraFilter);
  if (!includeStragglers) entriesQuery = entriesQuery.gte("clock_in_at", fromIso);
  const { data: entries } = (await entriesQuery) as unknown as {
    data: Array<{
      id: string;
      employee_id: string | null;
      clock_in_at: string | null;
      clock_out_at: string | null;
      pay_rate_cents_snapshot: number | null;
    }> | null;
  };

  // PostgREST caps unranged selects at 1000 rows; a bigger window would
  // silently price an arbitrary subset. Refuse loudly — split the period.
  if ((entries?.length ?? 0) >= 1000) {
    return {
      ok: false,
      error:
        "This window has too many time entries to price safely in one statement. Split it into shorter periods and generate each.",
    };
  }

  const rateById = new Map<string, number | null>(
    (subs ?? []).map((s) => [s.id, s.pay_rate_cents]),
  );
  const nameById = new Map<string, string>(
    (subs ?? []).map((s) => [s.id, memberDisplayName(s)]),
  );
  const missingIds = Array.from(
    new Set(
      (entries ?? [])
        .map((e) => e.employee_id)
        .filter((id): id is string => !!id && !rateById.has(id)),
    ),
  );
  if (missingIds.length > 0) {
    const { data: extras } = (await admin
      .from("memberships")
      .select("id, pay_rate_cents, display_name, profile:profiles ( full_name )")
      .in("id", missingIds)
      .eq("organization_id", organizationId)) as unknown as {
      data: Array<{
        id: string;
        pay_rate_cents: number | null;
        display_name: string | null;
        profile: { full_name: string | null } | null;
      }> | null;
    };
    for (const m of extras ?? []) {
      rateById.set(m.id, m.pay_rate_cents);
      nameById.set(m.id, memberDisplayName(m));
    }
  }

  // Add-ons (travel, reimbursements) dated in the window and not yet on a
  // statement. Only for people paid as contractors: an employee's extra
  // pay is a bonus, and goes through the payroll run.
  let addonQuery = admin
    .from("pay_addons" as never)
    .select("id, membership_id, kind, amount_cents")
    .eq("organization_id" as never, organizationId as never)
    .is("subcontractor_run_id" as never, null as never)
    .lte("work_date" as never, period_end as never)
    .in("membership_id" as never, (subIds.length > 0 ? subIds : ["00000000-0000-0000-0000-000000000000"]) as never);
  if (!includeStragglers) addonQuery = addonQuery.gte("work_date" as never, period_start as never);
  const { data: addonRows } = (await addonQuery) as unknown as { data: AddonRow[] | null };
  const addons = totalAddons(addonRows ?? []);

  const hourItems = groupEntriesForRun(entries ?? [], rateById);
  type StatementItem = RunItemDraft & { addonsCents: number; reimbursementCents: number; addonIds: string[] };
  const byMember = new Map<string, StatementItem>(
    hourItems.map((i) => [i.membershipId, { ...i, addonsCents: 0, reimbursementCents: 0, addonIds: [] }]),
  );
  for (const [memberId, t] of addons) {
    const item = byMember.get(memberId) ?? {
      membershipId: memberId,
      minutes: 0,
      entryCount: 0,
      totalCents: 0,
      entryIds: [],
      addonsCents: 0,
      reimbursementCents: 0,
      addonIds: [],
    };
    item.addonsCents += t.addonsCents;
    item.reimbursementCents += t.reimbursementCents;
    item.totalCents += t.addonsCents;
    item.addonIds.push(...t.ids);
    byMember.set(memberId, item);
  }
  const netItems = [...byMember.values()].sort((a, b) => b.totalCents - a.totalCents);
  if (netItems.length === 0) {
    return {
      ok: false,
      nothing: true,
      error: "No unpaid subcontractor hours in this period.",
    };
  }

  const membershipIds = netItems.map((item) => item.membershipId);
  const { data: adminRows, error: adminRowsError } = (await admin
    .from("membership_admin_data" as never)
    .select("membership_id, gst_registered")
    .eq("organization_id" as never, organizationId as never)
    .in("membership_id" as never, membershipIds as never)) as unknown as {
    data: Array<{ membership_id: string; gst_registered: boolean }> | null;
    error: { message: string } | null;
  };
  if (adminRowsError) {
    return { ok: false, error: `Could not read contractor tax settings: ${adminRowsError.message}` };
  }
  const registeredIds = new Set(
    (adminRows ?? []).filter((row) => row.gst_registered).map((row) => row.membership_id),
  );
  const hasTaxableRegisteredItem = netItems.some(
    (item) => registeredIds.has(item.membershipId) && item.totalCents > 0,
  );

  let taxRateBps: number | null = null;
  let taxLabel: string | null = null;
  if (hasTaxableRegisteredItem) {
    const { data: org, error: orgError } = await admin
      .from("organizations")
      .select("default_tax_rate_bps, default_tax_label")
      .eq("id", organizationId)
      .maybeSingle();
    if (orgError) {
      return { ok: false, error: `Could not read the organization's tax settings: ${orgError.message}` };
    }
    taxRateBps = org?.default_tax_rate_bps ?? null;
    taxLabel = org?.default_tax_label ?? null;
    if (taxRateBps == null || taxRateBps <= 0) {
      return {
        ok: false,
        error: "Set a positive default tax rate in Settings → Time, money & holidays before generating statements for GST-registered contractors.",
      };
    }
  }

  let items: Array<TaxedRunItem & StatementItem>;
  try {
    items = netItems
      .map((item) => ({
        ...item,
        ...applyStatementTax(item, {
          registered: registeredIds.has(item.membershipId),
          rateBps: taxRateBps,
          label: taxLabel,
        }),
      }))
      .sort((a, b) => b.totalCents - a.totalCents);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "Could not calculate contractor tax.",
    };
  }

  const { data: run, error: runErr } = (await admin
    .from("subcontractor_pay_runs" as never)
    .insert({
      organization_id: organizationId,
      period_start,
      period_end,
      status: "finalized",
      total_cents: runTotalCents(items),
      created_by: createdByMembershipId,
    } as never)
    .select("id")
    .single()) as unknown as {
    data: { id: string } | null;
    error: { message: string } | null;
  };
  if (runErr || !run) {
    return {
      ok: false,
      error: runErr?.message ?? "Could not create the statement.",
    };
  }

  const { error: itemsErr } = (await admin
    .from("subcontractor_pay_items" as never)
    .insert(
      items.map((i) => ({
        run_id: run.id,
        organization_id: organizationId,
        membership_id: i.membershipId,
        payee_name: nameById.get(i.membershipId) ?? "Unknown",
        minutes: i.minutes,
        entry_count: i.entryCount,
        total_cents: i.totalCents,
        subtotal_cents: i.subtotalCents,
        tax_rate_bps: i.taxRateBps,
        tax_label: i.taxLabel,
        tax_cents: i.taxCents,
        addons_cents: i.addonsCents,
        reimbursement_cents: i.reimbursementCents,
      })) as never,
    )) as unknown as { error: { message: string } | null };
  if (itemsErr) {
    await admin
      .from("subcontractor_pay_runs" as never)
      .delete()
      .eq("id" as never, run.id as never);
    return { ok: false, error: itemsErr.message };
  }

  // Books: each contractor's line becomes a Sage bill against them as a
  // supplier. Fire-and-forget; the Sage reconciler posts any that miss.
  void import("@/lib/sage").then(({ syncContractorStatementToSage }) =>
    syncContractorStatementToSage(run.id).catch((err) =>
      console.error("[contractors] sage bills push failed:", err),
    ),
  );

  const entryIds = items.flatMap((i) => i.entryIds);
  const { data: claimedRows, error: stampErr } = (await admin
    .from("time_entries")
    .update({ subcontractor_run_id: run.id } as never)
    .is("subcontractor_run_id" as never, null as never)
    // Both columns: a concurrent EMPLOYEE run can claim the same legacy
    // null-snapshot row via payroll_run_id; checking only our own column
    // would let both claims succeed and pay the hours twice.
    .is("payroll_run_id", null)
    .in("id", entryIds)
    .select("id")) as unknown as {
    data: Array<{ id: string }> | null;
    error: { message: string } | null;
  };
  if (stampErr || (claimedRows?.length ?? 0) !== entryIds.length) {
    await admin
      .from("time_entries")
      .update({ subcontractor_run_id: null } as never)
      .eq("subcontractor_run_id" as never, run.id as never);
    await admin
      .from("subcontractor_pay_runs" as never)
      .delete()
      .eq("id" as never, run.id as never);
    return {
      ok: false,
      error:
        stampErr?.message ??
        "Another statement consumed some of these hours at the same moment — check the statements list before trying again.",
    };
  }

  // The add-ons, claimed the same way: only rows still on no statement.
  const addonIds = items.flatMap((i) => i.addonIds);
  if (addonIds.length > 0) {
    const { data: claimedAddons, error: addonStampErr } = (await admin
      .from("pay_addons" as never)
      .update({ subcontractor_run_id: run.id } as never)
      .is("subcontractor_run_id" as never, null as never)
      .eq("organization_id" as never, organizationId as never)
      .in("id" as never, addonIds as never)
      .select("id")) as unknown as {
      data: Array<{ id: string }> | null;
      error: { message: string } | null;
    };
    if (addonStampErr || (claimedAddons?.length ?? 0) !== addonIds.length) {
      await admin
        .from("pay_addons" as never)
        .update({ subcontractor_run_id: null } as never)
        .eq("subcontractor_run_id" as never, run.id as never);
      await admin
        .from("time_entries")
        .update({ subcontractor_run_id: null } as never)
        .eq("subcontractor_run_id" as never, run.id as never);
      await admin
        .from("subcontractor_pay_runs" as never)
        .delete()
        .eq("id" as never, run.id as never);
      return {
        ok: false,
        error:
          addonStampErr?.message ??
          "Another statement took some of these add-ons at the same moment. Check the statements list before trying again.",
      };
    }
  }

  return { ok: true, id: run.id, totalCents: runTotalCents(items) };
}
