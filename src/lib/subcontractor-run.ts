/**
 * Grouping and pricing for a subcontractor pay run — the pure middle of the
 * generator, extracted so the money math is testable without a database.
 *
 * Pricing MUST match payroll and the payables screens exactly:
 *
 *   pay_rate_cents_snapshot  ->  member rate (the booking's hourly rate
 *   is the client's price and never pays anyone — removed 2026-08-27)
 *
 * "The same shift must not be worth two different amounts depending on which
 * screen you open" (subcontractor-payables.ts) — and a statement is the
 * screen that ends up in someone's records, so it least of all.
 */

import { resolvePayRate } from "@/lib/pay-rate";
import { computeTax } from "@/lib/invoice-tax";

export type RunnableEntry = {
  id: string;
  employee_id: string | null;
  clock_in_at: string | null;
  clock_out_at: string | null;
  pay_rate_cents_snapshot: number | null;
};

export type RunItemDraft = {
  membershipId: string;
  minutes: number;
  entryCount: number;
  totalCents: number;
  /** Every entry consumed by this item — the ids that get stamped. */
  entryIds: string[];
};

export type StatementTaxSettings = {
  registered: boolean;
  rateBps: number | null;
  label: string | null;
};

export type TaxedRunItem = RunItemDraft & {
  subtotalCents: number;
  taxRateBps: number | null;
  taxLabel: string | null;
  taxCents: number;
};

/** Freeze the registered contractor's tax and payable total on a new statement. */
export function applyStatementTax(
  item: RunItemDraft,
  settings: StatementTaxSettings,
): TaxedRunItem {
  const subtotalCents = item.totalCents;
  if (!settings.registered || subtotalCents <= 0) {
    return {
      ...item,
      subtotalCents,
      taxRateBps: null,
      taxLabel: null,
      taxCents: 0,
    };
  }
  if (settings.rateBps == null || settings.rateBps <= 0) {
    throw new Error("A positive default tax rate is required for GST-registered contractors.");
  }

  const breakdown = computeTax(subtotalCents, { rateBps: settings.rateBps });
  return {
    ...item,
    totalCents: breakdown.totalCents,
    subtotalCents,
    taxRateBps: breakdown.rateBps,
    taxLabel: settings.label?.trim() || "GST",
    taxCents: breakdown.taxAmountCents ?? 0,
  };
}

/**
 * Group priceable entries per subcontractor.
 *
 * A payee whose window contains only zero-minute entries gets NO item and
 * their entries stay unstamped — a $0 statement line is noise, and stamping
 * rows a run didn't pay is exactly the mistake the payroll stamp filter
 * exists to prevent.
 */
export function groupEntriesForRun(
  entries: RunnableEntry[],
  fallbackRateByMember: Map<string, number | null>,
): RunItemDraft[] {
  const byMember = new Map<string, RunItemDraft>();

  for (const e of entries) {
    if (!e.employee_id || !e.clock_in_at || !e.clock_out_at) continue;
    // Unknown owner: no rate row was resolvable for them — skip rather than
    // silently price at $0 (the caller fetches rates for every owner id).
    if (!fallbackRateByMember.has(e.employee_id)) continue;
    const mins = Math.max(
      0,
      Math.round(
        (new Date(e.clock_out_at).getTime() -
          new Date(e.clock_in_at).getTime()) /
          60_000,
      ),
    );
    if (mins === 0) continue;

    // No snapshot and no rate on the person: not priced at $0 and stamped
    // as paid (lib/pay-rate.ts). The shift stays unstamped for a later
    // statement, once a rate exists.
    const rate = resolvePayRate(
      e.pay_rate_cents_snapshot,
      fallbackRateByMember.get(e.employee_id),
    );
    if (rate == null) continue;

    const item = byMember.get(e.employee_id) ?? {
      membershipId: e.employee_id,
      minutes: 0,
      entryCount: 0,
      totalCents: 0,
      entryIds: [],
    };
    item.minutes += mins;
    item.entryCount += 1;
    // Integer math per entry, same as payroll's bucket accumulation.
    item.totalCents += Math.round((mins * rate) / 60);
    item.entryIds.push(e.id);
    byMember.set(e.employee_id, item);
  }

  // Largest amounts first — the order a person scans a statement list.
  return [...byMember.values()].sort((a, b) => b.totalCents - a.totalCents);
}

export function runTotalCents(items: RunItemDraft[]): number {
  return items.reduce((s, i) => s + i.totalCents, 0);
}
