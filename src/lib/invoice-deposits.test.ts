import { describe, expect, it } from "vitest";
import { computeTax } from "./invoice-tax";
import { depositProblem, depositTotalCents, parseDepositRows } from "./invoice-deposits";

const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const row = (over: Record<string, string> = {}) => ({
  label: "Deposit",
  amount_dollars: "200",
  method: "bank_transfer",
  received_on: "2026-11-20",
  ...over,
});

describe("parseDepositRows", () => {
  it("no field, or an empty one, is no deposits", () => {
    expect(parseDepositRows(null)).toEqual({ ok: true, rows: [] });
    expect(parseDepositRows("")).toEqual({ ok: true, rows: [] });
    expect(parseDepositRows("[]")).toEqual({ ok: true, rows: [] });
  });

  it("reads a row into cents, method, note and date", () => {
    expect(parseDepositRows(JSON.stringify([row({ amount_dollars: "$1,200.50" })]))).toEqual({
      ok: true,
      rows: [{ amountCents: 120050, method: "bank_transfer", note: "Deposit", receivedOn: "2026-11-20" }],
    });
  });

  it("a blank description falls back to Deposit", () => {
    const out = parseDepositRows(JSON.stringify([row({ label: "  " })]));
    expect(out.ok && out.rows[0].note).toBe("Deposit");
  });

  it("refuses a zero, negative or missing amount", () => {
    for (const amount_dollars of ["0", "-200", "", "abc"]) {
      expect(parseDepositRows(JSON.stringify([row({ amount_dollars })])).ok).toBe(false);
    }
  });

  it("refuses an unknown method, a bad date and broken JSON", () => {
    expect(parseDepositRows(JSON.stringify([row({ method: "barter" })])).ok).toBe(false);
    expect(parseDepositRows(JSON.stringify([row({ received_on: "yesterday" })])).ok).toBe(false);
    expect(parseDepositRows("{not json").ok).toBe(false);
  });
});

describe("depositProblem", () => {
  const deposit = (cents: number) => [
    { amountCents: cents, method: "cash" as const, note: "Deposit", receivedOn: "2026-11-20" },
  ];

  it("a deposit up to the balance fits", () => {
    expect(depositProblem(42000, 0, deposit(20000), money)).toBeNull();
    expect(depositProblem(42000, 0, deposit(42000), money)).toBeNull();
    expect(depositProblem(42000, 0, [], money)).toBeNull();
  });

  it("a deposit over the total is refused", () => {
    expect(depositProblem(42000, 0, deposit(42001), money)).toContain("more than the invoice total");
  });

  it("money already paid counts against the room left", () => {
    expect(depositProblem(42000, 30000, deposit(20000), money)).toContain("left to pay ($120.00)");
  });
});

describe("a deposit leaves the tax alone", () => {
  it("$400 clean at 5% with a $200 deposit: tax on $400, $220 left to pay", () => {
    // What a discount line did instead: computeTax(40000 - 20000) = $10 tax,
    // $10 short on a job that was sold for $400.
    const tax = computeTax(40000, { rateBps: 500 });
    const rows = [{ amountCents: 20000, method: "cash" as const, note: "Deposit", receivedOn: "2026-11-20" }];
    expect(tax.taxAmountCents).toBe(2000);
    expect(tax.totalCents - depositTotalCents(rows)).toBe(22000);
  });
});
