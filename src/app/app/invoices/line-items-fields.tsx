"use client";

import { useCallback, useState } from "react";
import { Plus, Trash2, GripVertical, Tag, Wallet } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatCurrencyCents } from "@/lib/format";
import { computeTax, formatTaxRate, parseTaxRate } from "@/lib/invoice-tax";
import {
  PAYMENT_METHODS,
  humanizePaymentMethod,
} from "@/lib/validators/invoice-payment";

/**
 * Line items as FIELDS, not a form — they live inside the one invoice
 * form and post with its single Save. (They used to be their own form
 * with their own "Save line items" button; Brian: "It should always be
 * one entire invoice that I'm editing.")
 *
 * Posts four hidden fields the invoice action reads:
 *   line_items_json         — the rows
 *   items_tax_rate_percent  — tax on top of the items ("" = none)
 *   items_tax_label         — what the client sees
 *   deposits_json           — deposit rows, saved as payments
 *
 * A discount is its own row: the amount is typed as a positive number (or
 * worked out from a percentage of the other lines) and posted as a negative
 * price. Tax is worked out on the total after it.
 *
 * A deposit is NOT a line: it is money the client already paid, so it must
 * not lower the amount tax is worked out on (a $200 deposit entered as a
 * discount took the tax on $200 off the invoice). A deposit row is saved as a
 * payment on the invoice and comes off the balance, after tax. Once saved it
 * lives with the invoice's payments, not here. See lib/invoice-deposits.ts.
 */

type LineItem = {
  /** Temp client-side key. DB id is passed as `dbId` if the row existed. */
  key: string;
  dbId: string | null;
  label: string;
  quantity: string;
  unitPriceDollars: string;
  /**
   * Which booking this line bills, carried through the round trip.
   *
   * Not editable and not shown — it exists so that saving cannot DESTROY
   * it. The save reconciles by delete-then-reinsert, and the payload once
   * omitted booking_id entirely, so re-inserted lines came back orphaned
   * from the jobs they bill — which is how a job got billed twice.
   */
  bookingId: string | null;
  /** A discount row: unitPriceDollars holds the amount off, as a positive number. */
  discount: boolean;
  /** Percent typed for a discount; while set, the amount follows it. */
  percent: string;
};

function newBlank(): LineItem {
  return {
    key: crypto.randomUUID(),
    dbId: null,
    label: "",
    quantity: "1",
    unitPriceDollars: "",
    bookingId: null,
    discount: false,
    percent: "",
  };
}

/** A deposit already received. Saved as a payment, never as a line. */
type Deposit = {
  key: string;
  label: string;
  amountDollars: string;
  method: (typeof PAYMENT_METHODS)[number];
  /** YYYY-MM-DD */
  receivedOn: string;
};

/** Browser-local today, so an evening deposit isn't dated tomorrow. */
function todayLocal(): string {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
}

function newDeposit(amountDollars = ""): Deposit {
  return {
    key: crypto.randomUUID(),
    label: "Deposit",
    amountDollars,
    method: "bank_transfer",
    receivedOn: todayLocal(),
  };
}

function newDiscount(): LineItem {
  return { ...newBlank(), label: "Discount", discount: true };
}

const toNumber = (s: string) => Number(s.replace(/[$,\s]/g, "")) || 0;

function centsToDollars(cents: number): string {
  return (cents / 100).toFixed(2);
}

export type ExistingLineItem = {
  id: string;
  label: string;
  quantity: number;
  unit_price_cents: number;
  sort_order: number;
  /** The job this line bills, if any. Round-tripped, never edited here. */
  booking_id?: string | null;
};

export function LineItemsFields({
  existing,
  taxRateBps,
  taxLabel,
  paidCents = 0,
}: {
  existing: ExistingLineItem[];
  /** The invoice's saved tax rate (bps), so the running total matches what
   *  gets stored. Null = no tax. Reflects the LAST SAVED tax setting. */
  taxRateBps?: number | null;
  taxLabel?: string | null;
  /** Already paid on this invoice (net of refunds), for the balance preview. */
  paidCents?: number;
}) {
  const [items, setItems] = useState<LineItem[]>(() => {
    if (existing.length === 0) return [newBlank()];
    return [...existing]
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((e) => ({
        key: crypto.randomUUID(),
        dbId: e.id,
        label: e.label,
        quantity: String(e.quantity),
        unitPriceDollars: centsToDollars(Math.abs(e.unit_price_cents)),
        bookingId: e.booking_id ?? null,
        discount: e.unit_price_cents < 0,
        percent: "",
      }));
  });

  const addRow = useCallback(() => {
    setItems((prev) => [...prev, newBlank()]);
  }, []);

  const addDiscount = useCallback(() => {
    setItems((prev) => [...prev, newDiscount()]);
  }, []);

  const removeRow = useCallback((key: string) => {
    setItems((prev) => {
      const next = prev.filter((i) => i.key !== key);
      return next.length === 0 ? [newBlank()] : next;
    });
  }, []);

  const updateRow = useCallback(
    (key: string, field: keyof LineItem, value: string) => {
      setItems((prev) =>
        prev.map((i) => (i.key === key ? { ...i, [field]: value } : i)),
      );
    },
    [],
  );

  const [deposits, setDeposits] = useState<Deposit[]>([]);

  const addDeposit = useCallback(() => {
    setDeposits((prev) => [...prev, newDeposit()]);
  }, []);

  const removeDeposit = useCallback((key: string) => {
    setDeposits((prev) => prev.filter((d) => d.key !== key));
  }, []);

  const updateDeposit = useCallback(
    (key: string, field: keyof Deposit, value: string) => {
      setDeposits((prev) =>
        prev.map((d) => (d.key === key ? { ...d, [field]: value } : d)),
      );
    },
    [],
  );

  const [taxEnabled, setTaxEnabled] = useState<boolean>(
    Boolean(taxRateBps && taxRateBps > 0),
  );
  const [rateText, setRateText] = useState<string>(
    taxRateBps != null && taxRateBps > 0 ? String(taxRateBps / 100) : "",
  );
  const [labelText, setLabelText] = useState<string>(taxLabel ?? "");

  // What the ordinary lines come to: the base a percentage discount is
  // taken from.
  const itemsCents = items.reduce((sum, item) => {
    if (item.discount) return sum;
    return sum + Math.round((Number(item.quantity) || 0) * toNumber(item.unitPriceDollars) * 100);
  }, 0);
  // A discount's amount: from its percentage while one is typed, else as typed.
  const discountCents = (item: LineItem) => {
    const pct = toNumber(item.percent);
    if (item.percent.trim() !== "" && pct > 0) return Math.round((itemsCents * Math.min(pct, 100)) / 100);
    return Math.round(toNumber(item.unitPriceDollars) * 100);
  };
  // Line items are the subtotal; tax is applied on top so this preview
  // matches the total that actually gets saved.
  const subtotalCents = items.reduce(
    (sum, item) => (item.discount ? sum - discountCents(item) : sum),
    itemsCents,
  );
  const rateBps = taxEnabled ? parseTaxRate(rateText) : null;
  const tax = computeTax(subtotalCents, { rateBps });

  // Deposits come off AFTER tax: they are payments, not a lower price.
  const depositCents = deposits.reduce(
    (sum, d) => sum + Math.round(toNumber(d.amountDollars) * 100),
    0,
  );
  const balanceCents = tax.totalCents - paidCents - depositCents;

  // A discount row someone has named "Deposit" is the mistake this exists to
  // stop: turn it into a deposit row, amount kept, and the tax comes back.
  const discountToDeposit = (item: LineItem) => {
    const cents = discountCents(item);
    setItems((prev) => {
      const next = prev.filter((i) => i.key !== item.key);
      return next.length === 0 ? [newBlank()] : next;
    });
    setDeposits((prev) => [
      ...prev,
      { ...newDeposit(cents > 0 ? centsToDollars(cents) : ""), label: item.label.trim() || "Deposit" },
    ]);
  };

  return (
    <div className="space-y-4">
      {/* Hidden payload — the invoice action reads these on save */}
      <input
        type="hidden"
        name="line_items_json"
        value={JSON.stringify(
          items.map((item, idx) => ({
            db_id: item.dbId,
            label: item.label,
            quantity: item.discount ? "1" : item.quantity,
            unit_price_dollars: item.discount
              ? `-${(discountCents(item) / 100).toFixed(2)}`
              : item.unitPriceDollars,
            sort_order: idx,
            booking_id: item.discount ? null : item.bookingId,
          })),
        )}
      />
      <input
        type="hidden"
        name="deposits_json"
        value={JSON.stringify(
          deposits.map((d) => ({
            label: d.label,
            amount_dollars: d.amountDollars,
            method: d.method,
            received_on: d.receivedOn,
          })),
        )}
      />
      <input
        type="hidden"
        name="items_tax_rate_percent"
        value={taxEnabled ? rateText : ""}
      />
      <input
        type="hidden"
        name="items_tax_label"
        value={taxEnabled ? labelText : ""}
      />

      <div className="space-y-2">
        <div className="hidden gap-2 px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:grid sm:grid-cols-[1fr_80px_110px_32px]">
          <span>Description</span>
          <span>Qty</span>
          <span>Unit price</span>
          <span />
        </div>

        {items.map((item) =>
          item.discount ? (
          <div key={item.key} className="space-y-1.5">
          <div
            className="flex flex-col gap-2 rounded-md border border-emerald-300/60 bg-emerald-50/50 p-3 dark:border-emerald-800/50 dark:bg-emerald-950/20 sm:grid sm:grid-cols-[1fr_80px_110px_32px] sm:items-center sm:p-2"
          >
            <div className="flex items-center gap-2">
              <Tag className="hidden h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-400 sm:block" />
              <Input
                placeholder="Discount"
                value={item.label}
                onChange={(e) => updateRow(item.key, "label", e.target.value)}
                className="min-w-0"
                aria-label="Discount description"
                required
              />
            </div>
            <div className="relative">
              <Input
                placeholder="0"
                value={item.percent}
                onChange={(e) => updateRow(item.key, "percent", e.target.value)}
                inputMode="decimal"
                className="pr-6 tabular-nums"
                aria-label="Discount percent (optional)"
              />
              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">%</span>
            </div>
            <div className="relative">
              <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">−</span>
              <Input
                placeholder="0.00"
                value={item.percent.trim() !== "" ? (discountCents(item) / 100).toFixed(2) : item.unitPriceDollars}
                onChange={(e) => {
                  updateRow(item.key, "percent", "");
                  updateRow(item.key, "unitPriceDollars", e.target.value.replace(/^-/, ""));
                }}
                inputMode="decimal"
                className="pl-5 tabular-nums"
                aria-label="Discount amount"
                required
              />
            </div>
            <button
              type="button"
              onClick={() => removeRow(item.key)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              aria-label="Remove discount"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          {/deposit|prepa(y|id)|paid in advance/i.test(item.label) && (
            <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
              A discount comes off before tax, so this lowers the tax too. If
              it&rsquo;s money the client already paid, record it as a deposit:
              tax stays on the full amount and it comes off the balance.{" "}
              <button
                type="button"
                onClick={() => discountToDeposit(item)}
                className="font-semibold underline underline-offset-2"
              >
                Make it a deposit
              </button>
            </p>
          )}
          </div>
          ) : (
          <div
            key={item.key}
            className="group flex flex-col gap-2 rounded-md border border-border bg-background p-3 sm:grid sm:grid-cols-[1fr_80px_110px_32px] sm:items-center sm:border-0 sm:bg-transparent sm:p-0 sm:px-2"
          >
            <div className="flex items-center gap-2">
              <GripVertical className="hidden h-4 w-4 shrink-0 text-muted-foreground/40 sm:block" />
              <Input
                placeholder="Description"
                value={item.label}
                onChange={(e) => updateRow(item.key, "label", e.target.value)}
                className="min-w-0"
                required
              />
            </div>
            <Input
              placeholder="1"
              value={item.quantity}
              onChange={(e) => updateRow(item.key, "quantity", e.target.value)}
              inputMode="decimal"
              className="tabular-nums"
              required
            />
            <Input
              placeholder="0.00"
              value={item.unitPriceDollars}
              onChange={(e) =>
                updateRow(item.key, "unitPriceDollars", e.target.value)
              }
              inputMode="decimal"
              className="tabular-nums"
              required
            />
            <button
              type="button"
              onClick={() => removeRow(item.key)}
              className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
              aria-label="Remove row"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
          ),
        )}

        {deposits.map((d) => (
          <div
            key={d.key}
            className="space-y-2 rounded-md border border-sky-300/60 bg-sky-50/50 p-3 dark:border-sky-800/50 dark:bg-sky-950/20 sm:p-2"
          >
            <div className="flex flex-col gap-2 sm:grid sm:grid-cols-[1fr_150px_110px_32px] sm:items-center">
              <div className="flex items-center gap-2">
                <Wallet className="hidden h-4 w-4 shrink-0 text-sky-700 dark:text-sky-400 sm:block" />
                <Input
                  placeholder="Deposit"
                  value={d.label}
                  onChange={(e) => updateDeposit(d.key, "label", e.target.value)}
                  className="min-w-0"
                  aria-label="Deposit description"
                />
              </div>
              <select
                value={d.method}
                onChange={(e) => updateDeposit(d.key, "method", e.target.value)}
                aria-label="How the deposit was paid"
                className="flex h-9 w-full rounded-md border border-input bg-background px-2 py-1 text-base shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {humanizePaymentMethod(m)}
                  </option>
                ))}
              </select>
              <div className="relative">
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">−</span>
                <Input
                  placeholder="0.00"
                  value={d.amountDollars}
                  onChange={(e) =>
                    updateDeposit(d.key, "amountDollars", e.target.value.replace(/^-/, ""))
                  }
                  inputMode="decimal"
                  className="pl-5 tabular-nums"
                  aria-label="Deposit amount"
                  required
                />
              </div>
              <button
                type="button"
                onClick={() => removeDeposit(d.key)}
                className="flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                aria-label="Remove deposit"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground sm:pl-6">
              <label className="flex items-center gap-2">
                Received on
                <Input
                  type="date"
                  value={d.receivedOn}
                  onChange={(e) => updateDeposit(d.key, "receivedOn", e.target.value)}
                  className="h-8 w-auto text-xs"
                  aria-label="Date the deposit was received"
                  required
                />
              </label>
              <span>
                Saved as a payment. Tax stays on the full amount; this comes
                off the balance.
              </span>
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-md border border-border bg-muted/30 p-3">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={taxEnabled}
            onChange={(e) => setTaxEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-input"
          />
          Add tax
        </label>
        {taxEnabled ? (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Rate (%)</span>
              <Input
                value={rateText}
                onChange={(e) => setRateText(e.target.value)}
                inputMode="decimal"
                placeholder="13"
                className="tabular-nums"
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">
                Label (optional)
              </span>
              <Input
                value={labelText}
                onChange={(e) => setLabelText(e.target.value)}
                placeholder="HST"
              />
            </div>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={addRow} variant="outline" size="sm">
            <Plus className="h-4 w-4" />
            Add line item
          </Button>
          <Button type="button" onClick={addDiscount} variant="outline" size="sm">
            <Tag className="h-4 w-4" />
            Add discount
          </Button>
          <Button type="button" onClick={addDeposit} variant="outline" size="sm">
            <Wallet className="h-4 w-4" />
            Add deposit
          </Button>
        </div>
        <div className="text-right">
          {tax.rateBps && tax.taxAmountCents !== null ? (
            <div className="space-y-0.5">
              <div className="text-xs text-muted-foreground">
                Subtotal:{" "}
                <span className="font-mono tabular-nums">
                  {formatCurrencyCents(subtotalCents)}
                </span>
              </div>
              <div className="text-xs text-muted-foreground">
                {(labelText.trim() || "Tax")} {formatTaxRate(tax.rateBps)}:{" "}
                <span className="font-mono tabular-nums">
                  {formatCurrencyCents(tax.taxAmountCents)}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Total: </span>
                <span className="font-mono text-sm font-semibold tabular-nums">
                  {formatCurrencyCents(tax.totalCents)}
                </span>
              </div>
            </div>
          ) : (
            <>
              <span className="text-xs text-muted-foreground">Total: </span>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {formatCurrencyCents(tax.totalCents)}
              </span>
            </>
          )}
          {(depositCents > 0 || (paidCents > 0 && deposits.length > 0)) && (
            <div className="mt-1 space-y-0.5 border-t border-border pt-1">
              {paidCents > 0 && (
                <div className="text-xs text-muted-foreground">
                  Paid to date:{" "}
                  <span className="font-mono tabular-nums">
                    −{formatCurrencyCents(paidCents)}
                  </span>
                </div>
              )}
              <div className="text-xs text-muted-foreground">
                Deposit:{" "}
                <span className="font-mono tabular-nums">
                  −{formatCurrencyCents(depositCents)}
                </span>
              </div>
              <div>
                <span className="text-xs text-muted-foreground">Balance due: </span>
                <span
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    balanceCents < 0 ? "text-destructive" : ""
                  }`}
                >
                  {formatCurrencyCents(balanceCents)}
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
