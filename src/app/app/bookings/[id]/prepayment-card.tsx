"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Input } from "@/components/ui/input";
import { FormError, FormField } from "@/components/form-field";
import { SubmitButton } from "@/components/submit-button";
import { formatCurrencyCents } from "@/lib/format";
import {
  PAYMENT_METHODS,
  humanizePaymentMethod,
} from "@/lib/validators/invoice-payment";
import {
  recordBookingPrepaymentAction,
  removeBookingPrepaymentAction,
  type PrepaymentState,
  type RemovePrepaymentState,
} from "../prepayment-actions";

export type PrepaymentRow = {
  id: string;
  amount_cents: number;
  method: (typeof PAYMENT_METHODS)[number];
  reference: string | null;
  received_label: string;
  /** The invoice its payment is on. Null while it waits on the job. */
  applied_invoice: { id: string; number: string | null } | null;
  /** Was moved onto an invoice, and that payment has since been deleted. It
   *  is on no invoice and never moves again: all that's left is to remove it. */
  stranded: boolean;
};

/** Remove, with the server's answer shown under it: a press that removes
 *  nothing must say why (it used to do nothing at all). */
function RemovePrepayment({ id, bookingId }: { id: string; bookingId: string }) {
  const [state, action, pending] = useActionState(
    removeBookingPrepaymentAction,
    {} as RemovePrepaymentState,
  );
  return (
    <form action={action} className="flex shrink-0 flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="booking_id" value={bookingId} />
      <button
        type="submit"
        disabled={pending}
        className="text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-60"
      >
        {pending ? "Removing…" : "Remove"}
      </button>
      {state.error && (
        <p role="alert" className="max-w-[11rem] text-right text-[11px] font-medium text-destructive">
          {state.error}
        </p>
      )}
    </form>
  );
}

/**
 * "Sylvia paid yesterday for today's clean." Records money that arrived
 * before the job's invoice exists; it moves onto the invoice by itself when
 * the invoice is made (or now, if it already is). Owner/admin only — the
 * page only renders this for them.
 */
export function PrepaymentCard({
  bookingId,
  canRecord,
  cancelled,
  defaultCents,
  todayYmd,
  rows,
}: {
  bookingId: string;
  /** False on a cancelled job, and on one whose invoice is already paid: its
   *  prepayments still show, but nothing new is recorded against it. */
  canRecord: boolean;
  /** Why nothing new is recorded, when it is the job and not a paid invoice. */
  cancelled: boolean;
  /** The job's price, to prefill the amount. */
  defaultCents: number;
  /** Today in the org's timezone, YYYY-MM-DD. */
  todayYmd: string;
  rows: PrepaymentRow[];
}) {
  const [state, formAction] = useActionState(
    recordBookingPrepaymentAction.bind(null, bookingId),
    {} as PrepaymentState,
  );
  const [open, setOpen] = useState(false);
  const waiting = rows.filter((r) => !r.applied_invoice && !r.stranded);
  const waitingCents = waiting.reduce((s, r) => s + r.amount_cents, 0);

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <p className="sollos-label">Paid in advance</p>

      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Client paid before the job? Record it here — it goes onto the
          invoice when the job is invoiced.
        </p>
      ) : (
        <ul className="mt-3 space-y-2 text-xs">
          {rows.map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium text-foreground">
                  {formatCurrencyCents(r.amount_cents)} ·{" "}
                  {humanizePaymentMethod(r.method)}
                </p>
                <p className="text-muted-foreground">
                  {r.received_label}
                  {r.reference ? ` · ${r.reference}` : ""}
                </p>
                <p className="text-muted-foreground">
                  {r.applied_invoice ? (
                    <>
                      On{" "}
                      <Link
                        href={`/app/invoices/${r.applied_invoice.id}`}
                        className="font-medium text-foreground underline-offset-2 hover:underline"
                      >
                        {r.applied_invoice.number ?? "the invoice"}
                      </Link>
                    </>
                  ) : r.stranded ? (
                    "Not on an invoice: its payment there was deleted"
                  ) : canRecord ? (
                    "Goes on the invoice when it's made"
                  ) : (
                    "Not on an invoice"
                  )}
                </p>
              </div>
              {!r.applied_invoice && (
                <RemovePrepayment id={r.id} bookingId={bookingId} />
              )}
            </li>
          ))}
        </ul>
      )}

      {canRecord && waiting.length > 0 && (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {formatCurrencyCents(waitingCents)} waiting for this job&apos;s invoice.
        </p>
      )}

      {state.ok && (
        <p className="mt-2 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          {state.appliedTo
            ? "Recorded and added to the invoice."
            : "Recorded. It'll go on the invoice when the job is invoiced."}
        </p>
      )}

      {!canRecord ? (
        waiting.length > 0 && (
          <p className="mt-2 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            {cancelled
              ? "This job is cancelled — refund this, or record it on the client's next job and remove it here."
              : `This job's invoice is already paid, so ${formatCurrencyCents(waitingCents)} here isn't on it. Remove it if it was entered twice, or record it on the invoice if the client paid extra.`}
          </p>
        )
      ) : !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-3 text-xs font-medium text-foreground underline-offset-2 hover:underline"
        >
          + Record a payment
        </button>
      ) : (
        <form action={formAction} className="mt-3 space-y-3">
          <FormError message={state.errors?._form} />
          <FormField label="Amount ($)" htmlFor="pp_amount" required error={state.errors?.amount_dollars}>
            <Input
              id="pp_amount"
              name="amount_dollars"
              inputMode="decimal"
              defaultValue={
                state.values?.amount_dollars ??
                (defaultCents > 0 ? (defaultCents / 100).toFixed(2) : "")
              }
              required
            />
          </FormField>
          <FormField label="Method" htmlFor="pp_method" required error={state.errors?.method}>
            <select
              id="pp_method"
              name="method"
              defaultValue={state.values?.method ?? "bank_transfer"}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {humanizePaymentMethod(m)}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Received" htmlFor="pp_received" required error={state.errors?.received_at}>
            <Input
              id="pp_received"
              name="received_at"
              type="date"
              defaultValue={state.values?.received_at ?? todayYmd}
              required
            />
          </FormField>
          <FormField label="Reference" htmlFor="pp_reference" error={state.errors?.reference}>
            <Input
              id="pp_reference"
              name="reference"
              placeholder="e-transfer #, cheque #…"
              defaultValue={state.values?.reference ?? ""}
            />
          </FormField>
          <div className="flex items-center gap-3">
            <SubmitButton size="sm">Save payment</SubmitButton>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
