import { describe, expect, it } from "vitest";
import { distanceKm, farClockOuts, formatDistance, pin, siteKey, type Pin, type Punch } from "./punch-distance";

const HOUSE: Pin = { lat: 53.54, lng: -113.49 };
/** About `km` kilometres north of the house. */
const north = (km: number): Pin => ({ lat: HOUSE.lat + km / 111.2, lng: HOUSE.lng });

let n = 0;
const punch = (p: Partial<Punch>): Punch => ({
  id: `p${++n}`,
  employee_id: "anna",
  site: "client:house",
  in: HOUSE,
  out: HOUSE,
  in_at: "2026-12-01T15:00:00Z",
  out_at: "2026-12-01T17:00:00Z",
  ...p,
});

describe("clocking out away from the job", () => {
  it("flags 6 km, not a few hundred metres", () => {
    const gone = punch({ out: north(6) });
    const nearby = punch({ out: north(0.6) });
    const far = farClockOuts([gone, nearby], []);
    expect(far.get(gone.id)?.km).toBeCloseTo(6, 1);
    expect(far.has(nearby.id)).toBe(false);
  });

  it("measures from the shift's own clock-in until the address has a few visits", () => {
    const first = punch({ out: north(3) });
    expect(farClockOuts([first], []).get(first.id)?.from).toBe("clock_in");

    const history = [punch({}), punch({ employee_id: "bea", in: north(0.1) }), punch({})];
    const later = punch({ out: north(3) });
    expect(farClockOuts([later], history).get(later.id)?.from).toBe("job");
  });

  it("someone who clocked in from home but out at the job is not flagged", () => {
    const history = [punch({}), punch({}), punch({})];
    const fromHome = punch({ in: north(8), out: HOUSE });
    expect(farClockOuts([fromHome], history).has(fromHome.id)).toBe(false);
  });

  it("'Done here? Start next' at the old job doesn't flag the new one", () => {
    // One tap at the old job ends that shift and starts the new one there;
    // she then drives 6 km and clocks out at the new job. No history yet.
    const old = punch({ site: "client:old", in: HOUSE, out: { ...HOUSE } });
    const next = punch({ site: "client:new", in: { ...HOUSE }, out: north(6), in_at: "2026-12-01T17:00:01Z", out_at: "2026-12-01T19:00:00Z" });
    const far = farClockOuts([old, next], []);
    expect(far.size).toBe(0);
  });

  it("driving to the next job before tapping flags the shift she left", () => {
    const left = punch({ site: "client:old", out: north(6) });
    const next = punch({ site: "client:new", in: north(6), out: north(6), in_at: "2026-12-01T17:00:01Z", out_at: "2026-12-01T19:00:00Z" });
    const far = farClockOuts([left, next], []);
    expect([...far.keys()]).toEqual([left.id]);
  });

  it("the odd clock-in somewhere else doesn't move the address", () => {
    const history = [punch({}), punch({}), punch({}), punch({ in: north(20), out: north(20) })];
    const ok = punch({});
    const far = farClockOuts([ok], history);
    expect(far.size).toBe(0);
  });

  it("says nothing without a job or without a location", () => {
    const errand = punch({ site: null, out: north(9) });
    const noOut = punch({ out: null });
    const noIn = punch({ in: null, out: north(9) });
    expect(farClockOuts([errand, noOut, noIn], []).size).toBe(0);
  });
});

describe("the small pieces", () => {
  it("one client at one address is one place however it was typed", () => {
    expect(siteKey("c1", "12 Main St., Edmonton")).toBe(siteKey("c1", "12 main st Edmonton "));
    expect(siteKey("c1", "12 Main St")).not.toBe(siteKey("c2", "12 Main St"));
    expect(siteKey("c1", "")).toBeNull();
    expect(siteKey(null, "12 Main St")).toBeNull();
  });

  it("a pin needs both numbers, and zero is a number", () => {
    expect(pin(53, null)).toBeNull();
    expect(pin(0, 0)).toEqual({ lat: 0, lng: 0 });
  });

  it("distance and its wording", () => {
    expect(distanceKm(HOUSE, HOUSE)).toBe(0);
    expect(formatDistance(6.24, "km")).toBe("6.2 km");
    expect(formatDistance(12.4, "km")).toBe("12 km");
    expect(formatDistance(6.24, "mi")).toBe("3.9 mi");
  });
});
