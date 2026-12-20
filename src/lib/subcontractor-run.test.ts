import { describe, expect, it } from "vitest";
import {
  applyStatementTax,
  groupEntriesForRun,
  runTotalCents,
  type RunnableEntry,
} from "@/lib/subcontractor-run";

const entry = (over: Partial<RunnableEntry>): RunnableEntry => ({
  id: "e1",
  employee_id: "olha",
  clock_in_at: "2026-08-03T15:00:00.000Z",
  clock_out_at: "2026-08-03T18:00:00.000Z", // 180 min
  pay_rate_cents_snapshot: null,
  ...over,
});

const rates = (pairs: Array<[string, number | null]>) => new Map(pairs);

describe("groupEntriesForRun", () => {
  it("prices with the pay precedence: snapshot → member rate — the booking's billing rate never pays anyone", () => {
    // The booking's hourly rate is the CLIENT'S price. It used to sit
    // first in this precedence and quietly paid crew the billing rate —
    // Svit's displayed pay ran $3,087 hot. Now RunnableEntry doesn't even
    // carry the booking: the lib physically cannot consult it.
    const items = groupEntriesForRun(
      [
        entry({ id: "a" }), // 180m @ member $20
        entry({ id: "b", pay_rate_cents_snapshot: 2400 }), // 180m @ $24
        entry({ id: "c" }), // 180m @ member $20
      ],
      rates([["olha", 2000]]),
    );
    expect(items).toHaveLength(1);
    expect(items[0].totalCents).toBe(6000 + 7200 + 6000);
    expect(items[0].minutes).toBe(540);
    expect(items[0].entryCount).toBe(3);
    expect(items[0].entryIds).toEqual(["a", "b", "c"]);
  });

  it("groups per subcontractor and sorts largest first", () => {
    const items = groupEntriesForRun(
      [
        entry({ id: "a", employee_id: "olha" }),
        entry({
          id: "b",
          employee_id: "marta",
          clock_out_at: "2026-08-03T16:00:00.000Z", // 60 min
        }),
      ],
      rates([
        ["olha", 2000],
        ["marta", 2500],
      ]),
    );
    expect(items.map((i) => i.membershipId)).toEqual(["olha", "marta"]);
    expect(items[0].totalCents).toBe(6000);
    expect(items[1].totalCents).toBe(2500);
  });

  it("drops zero-minute payees entirely — no item, no stamped entries", () => {
    const items = groupEntriesForRun(
      [
        entry({
          id: "z",
          clock_out_at: "2026-08-03T15:00:00.000Z", // 0 min
        }),
      ],
      rates([["olha", 2000]]),
    );
    expect(items).toHaveLength(0);
  });

  it("skips open entries and owners with no resolvable rate row", () => {
    const items = groupEntriesForRun(
      [
        entry({ id: "open", clock_out_at: null }),
        entry({ id: "stranger", employee_id: "ghost" }),
      ],
      rates([["olha", 2000]]),
    );
    expect(items).toHaveLength(0);
  });

  it("a NULL member rate still prices snapshot entries, and leaves the rest unstamped", () => {
    const items = groupEntriesForRun(
      [
        entry({ id: "a", pay_rate_cents_snapshot: 2400 }),
        entry({ id: "b" }),
      ],
      rates([["olha", null]]),
    );
    expect(items[0].totalCents).toBe(7200);
    // "b" has no rate anywhere. Priced at $0 and stamped, it could never be
    // paid; left out, it is still payable once a rate is set.
    expect(items[0].entryIds).toEqual(["a"]);
  });

  it("someone with no rate at all gets no statement line", () => {
    expect(groupEntriesForRun([entry({ id: "b" })], rates([["olha", null]]))).toEqual([]);
  });

  it("a rate set to zero is still a rate", () => {
    const items = groupEntriesForRun([entry({ id: "b" })], rates([["olha", 0]]));
    expect(items).toHaveLength(1);
    expect(items[0].totalCents).toBe(0);
    expect(items[0].entryIds).toEqual(["b"]);
  });
});

describe("runTotalCents", () => {
  it("sums the items", () => {
    const items = groupEntriesForRun(
      [
        entry({ id: "a", employee_id: "olha" }),
        entry({ id: "b", employee_id: "marta" }),
      ],
      rates([
        ["olha", 2000],
        ["marta", 1000],
      ]),
    );
    expect(runTotalCents(items)).toBe(6000 + 3000);
  });
});

describe("applyStatementTax", () => {
  const item = {
    membershipId: "olha",
    minutes: 60,
    entryCount: 1,
    totalCents: 1_999,
    entryIds: ["a"],
  };

  it("adds registered contractor tax to the frozen amount due", () => {
    const taxed = applyStatementTax(item, {
      registered: true,
      rateBps: 500,
      label: "GST",
    });
    expect(taxed).toMatchObject({
      subtotalCents: 1_999,
      taxRateBps: 500,
      taxLabel: "GST",
      taxCents: 100,
      totalCents: 2_099,
    });
    expect(runTotalCents([taxed])).toBe(2_099);
  });

  it("leaves unregistered contractor amounts untaxed", () => {
    expect(
      applyStatementTax(item, {
        registered: false,
        rateBps: 500,
        label: "GST",
      }),
    ).toMatchObject({
      subtotalCents: 1_999,
      taxRateBps: null,
      taxLabel: null,
      taxCents: 0,
      totalCents: 1_999,
    });
  });

  it("requires a configured positive rate before taxing a registered contractor", () => {
    expect(() =>
      applyStatementTax(item, {
        registered: true,
        rateBps: null,
        label: "GST",
      }),
    ).toThrow("A positive default tax rate is required");
  });
});
