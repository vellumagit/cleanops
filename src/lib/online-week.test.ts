import { describe, expect, it } from "vitest";
import { readWeekLimit, weekEnd, weekStart } from "./online-week";

describe("a week, for the limit on online bookings", () => {
  it("runs Monday to Sunday, across a month, a year and a leap day", () => {
    // Monday Nov 30, 2026 to Sunday Dec 6.
    for (const d of ["2026-11-30", "2026-12-01", "2026-12-05", "2026-12-06"]) {
      expect(weekStart(d), d).toBe("2026-11-30");
      expect(weekEnd(d), d).toBe("2026-12-07");
    }
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
    expect(weekStart("2026-11-29"), "a Sunday belongs to the week before").toBe("2026-11-23");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
    expect(weekEnd("2028-02-29")).toBe("2028-03-06");
  });
});

describe("what the owner typed", () => {
  it("empty is no limit; a whole number from 1 to 500 is one", () => {
    expect(readWeekLimit("")).toEqual({ ok: true, limit: null });
    expect(readWeekLimit("   ")).toEqual({ ok: true, limit: null });
    expect(readWeekLimit(" 10 ")).toEqual({ ok: true, limit: 10 });
    expect(readWeekLimit("1")).toEqual({ ok: true, limit: 1 });
    expect(readWeekLimit("500")).toEqual({ ok: true, limit: 500 });
  });

  it("anything else is refused in words, and zero says what to choose instead", () => {
    for (const bad of ["501", "-1", "2.5", "ten", "10/week", "1000"]) {
      expect(readWeekLimit(bad), bad).toMatchObject({ ok: false, error: expect.stringMatching(/whole number up to 500/) });
    }
    expect(readWeekLimit("0")).toMatchObject({ ok: false, error: expect.stringMatching(/I confirm each one/) });
  });
});
