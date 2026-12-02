import "server-only";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseDollarsToCents } from "@/lib/validators/common";
import { computeTax, parseTaxRate } from "@/lib/invoice-tax";
import { billedRefusal, matchLineToJob, resolveBilledBookings } from "@/lib/billed-bookings";
import { getOrgTimezone } from "@/lib/org-timezone";

/**
 * Line-item reconciliation, extracted from the old standalone
 * "Save line items" action so the ONE invoice save can run it inline —
 * Brian: "it should always be one entire invoice that I'm editing."
 *
 * Strategy unchanged: delete rows missing from the payload, upsert the
 * rest, recompute subtotal + tax. booking_id is round-tripped on every
 * insert — that link is the only record that a job on a consolidated
 * invoice has been billed, and omitting it once double-billed a job.
 */

const LineItemRowSchema = z.object({
  db_id: z.string().nullable(),
  label: z.string().min(1, "Description is required").max(300),
  quantity: z
    .string()
    .transform((s) => Number(s))
    .refine((n) => Number.isFinite(n) && n > 0, "Qty must be > 0"),
  // A price below zero is a discount line (migration
  // 20261115040000_invoice_discount_lines.sql). Zero is still refused: a
  // line that adds nothing is a mistake, not a discount.
  unit_price_dollars: z
    .string()
    .transform((s) => signedDollarsToCents(s))
    .refine((c) => c != null && c !== 0, "Enter a price for every line (a discount goes in as its own line)."),
  sort_order: z.number(),
  /** The job this line bills. Round-tripped, never entered by hand. */
  booking_id: z.string().nullable().optional(),
});

const LineItemsPayloadSchema = z
  .array(LineItemRowSchema)
  .min(1, "Add at least one line item");

/** "200", "-200", "$-1,015.50" to signed cents; null for anything else. */
function signedDollarsToCents(raw: string): number | null {
  const s = String(raw ?? "").replace(/[$,\s]/g, "");
  const negative = s.startsWith("-");
  const cents = parseDollarsToCents(negative ? s.slice(1) : s);
  if (cents == null) return null;
  return negative ? -cents : cents;
}

/**
 * The discount rules, without a database: a discount line names no job, and
 * the invoice still comes to more than nothing. Null when the lines are fine.
 */
export function discountProblem(
  rows: ReadonlyArray<{ quantity: number; unit_price_cents: number; booking_id?: string | null }>,
): string | null {
  if (rows.some((r) => r.unit_price_cents < 0 && r.booking_id)) {
    return "A discount can't be on a job's own line. Add it as a separate Discount line.";
  }
  const subtotal = rows.reduce((sum, r) => sum + Math.round(r.quantity * r.unit_price_cents), 0);
  if (subtotal <= 0 && rows.some((r) => r.unit_price_cents < 0)) {
    return "The discounts come to as much as the rest of the invoice or more. An invoice has to be for more than $0.";
  }
  return null;
}

/**
 * Subtotal and tax for a parsed payload. The rate comes from the same form,
 * and falls back to the invoice's saved rate only if the form didn't submit
 * tax fields.
 */
function taxFromForm(
  parsed: z.infer<typeof LineItemsPayloadSchema>,
  formData: FormData,
  savedRateBps: number | null,
) {
  const subtotalCents = parsed.reduce((sum, row) => {
    return (
      sum + Math.round((row.quantity as number) * (row.unit_price_dollars as number))
    );
  }, 0);
  const rawRate = formData.get("items_tax_rate_percent");
  const rateBps =
    rawRate !== null
      ? parseTaxRate(typeof rawRate === "string" ? rawRate : "")
      : savedRateBps;
  return computeTax(subtotalCents, { rateBps });
}

/**
 * What the form's line items and tax will come to, WITHOUT saving anything.
 * The invoice save needs the new total before it commits the lines, to refuse
 * a deposit larger than the invoice (lib/invoice-deposits.ts). Null when the
 * payload is missing or invalid: reconcileInvoiceLineItems says why.
 */
export function lineItemsTotalCents(
  formData: FormData,
  savedRateBps: number | null,
): number | null {
  const rawJson = formData.get("line_items_json");
  if (!rawJson || typeof rawJson !== "string") return null;
  try {
    const result = LineItemsPayloadSchema.safeParse(JSON.parse(rawJson));
    if (!result.success) return null;
    return taxFromForm(result.data, formData, savedRateBps).totalCents;
  } catch {
    return null;
  }
}

export type ReconcileResult =
  | {
      ok: true;
      itemCount: number;
      totalCents: number;
      taxAmountCents: number | null;
      taxRateBps: number | null;
      taxLabel: string | null;
      /** Jobs whose line this save removed or re-pointed. The caller frees them. */
      removedJobIds: string[];
    }
  | { ok: false; error: string };

/**
 * Parse the editor's hidden payload + tax fields off `formData`, sync
 * invoice_line_items, and return the recomputed money columns for the
 * caller to write onto the invoice (the caller owns the invoices UPDATE
 * so the whole save stays one write with one status computation).
 */
export async function reconcileInvoiceLineItems(
  supabase: SupabaseClient,
  invoice: {
    id: string;
    organization_id: string;
    tax_rate_bps: number | null;
    tax_label: string | null;
  },
  formData: FormData,
): Promise<ReconcileResult> {
  const rawJson = formData.get("line_items_json");
  if (!rawJson || typeof rawJson !== "string") {
    return { ok: false, error: "Missing line items data" };
  }

  let parsed: z.infer<typeof LineItemsPayloadSchema>;
  try {
    const arr = JSON.parse(rawJson);
    const result = LineItemsPayloadSchema.safeParse(arr);
    if (!result.success) {
      return {
        ok: false,
        error: result.error.issues[0]?.message ?? "Invalid line items",
      };
    }
    parsed = result.data;
  } catch {
    return { ok: false, error: "Invalid line items payload" };
  }
  {
    const problem = discountProblem(
      parsed.map((r) => ({
        quantity: r.quantity as number,
        unit_price_cents: r.unit_price_dollars as number,
        booking_id: r.booking_id ?? null,
      })),
    );
    if (problem) return { ok: false, error: problem };
  }

  const { data: existingItems, error: existingErr } = (await supabase
    .from("invoice_line_items")
    .select("id, booking_id")
    .eq("invoice_id", invoice.id)) as unknown as {
    data: Array<{ id: string; booking_id: string | null }> | null;
    error: { message: string } | null;
  };
  // A failed read is not "no lines yet". Carrying on would insert every
  // submitted row beside the ones it couldn't see: the invoice doubles its
  // lines while its total, computed from the form, says otherwise.
  if (existingErr) {
    return { ok: false, error: `Couldn't read the invoice's current lines: ${existingErr.message}` };
  }

  const existingIds = new Set((existingItems ?? []).map((r) => r.id));

  // A line that names a job must not name one another invoice already
  // bills. The hand-added matcher below asks this for the jobs it guesses;
  // explicit booking_ids from the form were taken on trust.
  const namedJobs = Array.from(new Set(parsed.map((r) => r.booking_id).filter((b): b is string => Boolean(b))));
  if (namedJobs.length > 0) {
    const billedBy = await resolveBilledBookings(supabase, namedJobs);
    for (const [jobId, inv] of billedBy) {
      if (inv.id !== invoice.id) {
        return { ok: false, error: billedRefusal(inv, `add job ${jobId.slice(0, 8)} to this one`) ?? "That job is already billed." };
      }
    }
  }
  const incomingIds = new Set(
    parsed.filter((r) => r.db_id).map((r) => r.db_id!),
  );

  const toDelete = [...existingIds].filter((id) => !incomingIds.has(id));
  if (toDelete.length > 0) {
    const { error: delErr } = await supabase
      .from("invoice_line_items")
      .delete()
      .in("id", toDelete);
    if (delErr) return { ok: false, error: delErr.message };
  }

  await linkHandAddedLines(supabase, invoice, parsed);

  for (const row of parsed) {
    const payload = {
      invoice_id: invoice.id,
      organization_id: invoice.organization_id,
      label: row.label,
      quantity: row.quantity as number,
      unit_price_cents: row.unit_price_dollars as number, // already cents
      sort_order: row.sort_order,
      // MUST be written on the INSERT branch — see header comment.
      booking_id: row.booking_id ?? null,
    };

    if (row.db_id && existingIds.has(row.db_id)) {
      const { error } = await supabase
        .from("invoice_line_items")
        .update(payload)
        .eq("id", row.db_id);
      if (error) return { ok: false, error: error.message };
    } else {
      const { error } = await supabase
        .from("invoice_line_items")
        .insert(payload);
      if (error) return { ok: false, error: error.message };
    }
  }

  // The stamp is what the billing run reads, and an edited invoice never set
  // it: the line said billed and the job said not. Guarded on still-null so a
  // job billed elsewhere is never re-pointed here.
  const billedIds = [
    ...new Set(parsed.map((r) => r.booking_id).filter((id): id is string => !!id)),
  ];
  if (billedIds.length > 0) {
    const { error: stampErr } = await supabase
      .from("bookings")
      .update({ billing_invoice_id: invoice.id } as never)
      .in("id", billedIds)
      .eq("organization_id", invoice.organization_id)
      .is("billing_invoice_id" as never, null as never);
    if (stampErr) {
      console.error(
        `[invoices] invoice ${invoice.id}: billing stamp failed (lines still saved):`,
        stampErr.message,
      );
    }
  }

  // Line items are the subtotal; tax comes from the same form.
  const rawLabel = formData.get("items_tax_label");
  const tax = taxFromForm(parsed, formData, invoice.tax_rate_bps);
  // SUBMITTED-BUT-EMPTY means the owner cleared the label, and must not
  // fall back to the saved one — blanking "GST" on a taxed invoice used to
  // write "GST" straight back onto the client-facing document. Only a field
  // the form never sent at all (a stale client predating the merged save)
  // falls back to what's stored.
  const taxLabel =
    tax.rateBps && tax.rateBps > 0
      ? (typeof rawLabel === "string" ? rawLabel.trim() : invoice.tax_label) ||
        null
      : null;

  // Jobs a line named before this save and no line names after it: the line
  // was deleted, or pointed at a different job. The stamp on those jobs still
  // says this invoice bills them (Tier 1 #4), and the caller takes it off.
  const stillNamed = new Set(billedIds);
  const removedJobIds = [
    ...new Set(
      (existingItems ?? [])
        .map((r) => r.booking_id)
        .filter((jobId): jobId is string => !!jobId && !stillNamed.has(jobId)),
    ),
  ];

  return {
    ok: true,
    itemCount: parsed.length,
    totalCents: tax.totalCents,
    taxAmountCents: tax.taxAmountCents,
    taxRateBps: tax.rateBps,
    taxLabel,
    removedJobIds,
  };
}

/**
 * Give a line added by hand its job, when there is exactly one it can be. See
 * matchLineToJob. Sets booking_id on the rows in place. Best effort: a line
 * that can't be linked saves exactly as typed, and a failed read must never
 * stop someone saving an invoice.
 */
async function linkHandAddedLines(
  supabase: SupabaseClient,
  invoice: { id: string; organization_id: string },
  rows: Array<{
    label: string;
    quantity: number;
    unit_price_dollars: number | null;
    booking_id?: string | null;
  }>,
): Promise<void> {
  // A discount line is never a job's line.
  const unlinked = rows.filter((r) => !r.booking_id && (r.unit_price_dollars ?? 0) > 0);
  if (unlinked.length === 0) return;
  try {
    const { data: inv } = (await supabase
      .from("invoices")
      .select("client_id")
      .eq("id", invoice.id)
      .maybeSingle()) as unknown as { data: { client_id: string | null } | null };
    if (!inv?.client_id) return;

    const { data: jobs, error } = (await supabase
      .from("bookings")
      .select("id, scheduled_at, total_cents")
      .eq("client_id", inv.client_id)
      .eq("organization_id", invoice.organization_id)
      .eq("status", "completed")
      .order("scheduled_at", { ascending: false })
      .limit(500)) as unknown as {
      data: Array<{ id: string; scheduled_at: string; total_cents: number | null }> | null;
      error: { message: string } | null;
    };
    if (error) throw new Error(error.message);
    const candidates = jobs ?? [];
    if (candidates.length === 0) return;

    const billedBy = await resolveBilledBookings(
      supabase,
      candidates.map((j) => j.id),
      { failClosed: true },
    );
    const taken = new Set(rows.map((r) => r.booking_id).filter(Boolean));
    let open = candidates.filter((j) => {
      if (taken.has(j.id)) return false;
      const by = billedBy.get(j.id);
      return !by || by.id === invoice.id;
    });
    const tz = await getOrgTimezone(invoice.organization_id);
    for (const row of unlinked) {
      const jobId = matchLineToJob(
        {
          label: row.label,
          quantity: row.quantity,
          unit_price_cents: row.unit_price_dollars ?? 0,
        },
        open,
        tz,
      );
      if (!jobId) continue;
      row.booking_id = jobId;
      open = open.filter((j) => j.id !== jobId);
    }
  } catch (err) {
    console.error(`[invoices] invoice ${invoice.id}: could not link hand-added lines:`, err);
  }
}
