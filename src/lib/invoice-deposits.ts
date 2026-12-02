import { z } from "zod";
import { parseDollarsToCents } from "@/lib/validators/common";
import { PAYMENT_METHODS } from "@/lib/validators/invoice-payment";
import { noCardNumber, CARD_DETECTED_MESSAGE } from "@/lib/card-detection";

/**
 * Deposit rows on the invoice form.
 *
 * 2026-12-02, Ilana: a client had paid a $200 deposit before their clean. The
 * only way to show it on the invoice was a discount line at -200, and a
 * discount comes off BEFORE tax, so the invoice charged tax on $200 less than
 * the job and the total came up short.
 *
 * A deposit is not a lower price. It is money already received, so it is
 * recorded as a payment on the invoice: the lines and the tax stay at the
 * full amount, and the deposit comes off the balance. The form's "Add
 * deposit" row posts here (deposits_json) and the invoice save writes each
 * row to invoice_payments.
 *
 * Pure and dependency-free, so the rules are testable without a database.
 */

export type DepositRow = {
  amountCents: number;
  method: (typeof PAYMENT_METHODS)[number];
  /** Shown on the payment, e.g. "Deposit". */
  note: string;
  /** YYYY-MM-DD, the day the money came in. */
  receivedOn: string;
};

const DepositRowSchema = z.object({
  label: z
    .string()
    .max(300)
    .transform((s) => s.trim() || "Deposit")
    .refine(noCardNumber, { message: CARD_DETECTED_MESSAGE }),
  amount_dollars: z
    .string()
    .transform((s) => parseDollarsToCents(s))
    .refine((c): c is number => c != null && c > 0, "Enter the deposit amount."),
  method: z.enum(PAYMENT_METHODS, { message: "Pick how the deposit was paid." }),
  received_on: z
    .string()
    .refine((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(s).getTime()), "Pick the date the deposit was received."),
});

export type ParsedDeposits =
  | { ok: true; rows: DepositRow[] }
  | { ok: false; error: string };

/** The form's deposits_json field. Missing or empty means no deposits. */
export function parseDepositRows(raw: unknown): ParsedDeposits {
  if (raw == null || raw === "") return { ok: true, rows: [] };
  if (typeof raw !== "string") return { ok: false, error: "Invalid deposit data." };
  let arr: unknown;
  try {
    arr = JSON.parse(raw);
  } catch {
    return { ok: false, error: "Invalid deposit data." };
  }
  const result = z.array(DepositRowSchema).max(10).safeParse(arr);
  if (!result.success) {
    return { ok: false, error: result.error.issues[0]?.message ?? "Invalid deposit data." };
  }
  return {
    ok: true,
    rows: result.data.map((r) => ({
      amountCents: r.amount_dollars as number,
      method: r.method,
      note: r.label,
      receivedOn: r.received_on,
    })),
  };
}

export function depositTotalCents(rows: readonly DepositRow[]): number {
  return rows.reduce((sum, r) => sum + r.amountCents, 0);
}

/**
 * A deposit can't be for more than the invoice still has to pay: that would
 * show the invoice overpaid. Null when the deposits fit.
 */
export function depositProblem(
  invoiceTotalCents: number,
  alreadyPaidCents: number,
  rows: readonly DepositRow[],
  money: (cents: number) => string,
): string | null {
  if (rows.length === 0) return null;
  const deposit = depositTotalCents(rows);
  const balance = Math.max(0, invoiceTotalCents - alreadyPaidCents);
  if (deposit > balance) {
    return alreadyPaidCents > 0
      ? `The deposit (${money(deposit)}) is more than this invoice has left to pay (${money(balance)}). Nothing was saved.`
      : `The deposit (${money(deposit)}) is more than the invoice total (${money(balance)}). Nothing was saved.`;
  }
  return null;
}
