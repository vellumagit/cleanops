import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sharedCrewCount, windowMinutes } from "./job-window";
import { formatTimeLabel, minutesOfDay } from "./time-axis";

/**
 * Svitlana, 2026-12-09: two six-hour visits with two cleaners each were drawn
 * on the schedule as 9:30 to 3:30 and 1:00 to 7:00. With "divide crew hours"
 * on they are 9:30 to 12:30 and 1:00 to 4:00. The cleaner's view, Google
 * Calendar and the double-booking check already divided; the office
 * schedule's own blocks never did.
 */
// Alberta is UTC-6 all year since November 2026. Regina always was, so the
// test reads the same on a machine whose timezone data predates the change.
const TZ = "America/Regina";

function booking(over: Partial<Parameters<typeof windowMinutes>[0]> = {}) {
  return {
    duration_minutes: 360,
    dividesHours: true,
    all_assignee_ids: ["a", "b"],
    assigneeSegments: {},
    ...over,
  };
}

function endLabel(scheduledAt: string, b: Parameters<typeof windowMinutes>[0]) {
  return formatTimeLabel(minutesOfDay(scheduledAt, TZ) + windowMinutes(b));
}

describe("the window the office schedule draws for a visit", () => {
  it("six hours, two cleaners, 9:30 start: ends 12:30, not 3:30", () => {
    expect(windowMinutes(booking())).toBe(180);
    expect(endLabel("2026-12-09T15:30:00Z", booking())).toBe("12:30 PM");
  });

  it("six hours, two cleaners, 1:00 start: ends 4:00, not 7:00", () => {
    expect(endLabel("2026-12-09T19:00:00Z", booking())).toBe("4 PM");
  });

  it("one cleaner keeps the full hours", () => {
    expect(windowMinutes(booking({ all_assignee_ids: ["a"] }))).toBe(360);
    expect(sharedCrewCount(booking({ all_assignee_ids: ["a"] }))).toBe(0);
  });

  it("nobody on it yet keeps the full hours", () => {
    expect(windowMinutes(booking({ all_assignee_ids: [] }))).toBe(360);
  });

  it("a company that does not divide keeps the full hours", () => {
    expect(windowMinutes(booking({ dividesHours: false }))).toBe(360);
    expect(sharedCrewCount(booking({ dividesHours: false }))).toBe(0);
  });

  it("four cleaners on eighteen hours: four and a half", () => {
    const b = booking({
      duration_minutes: 1080,
      all_assignee_ids: ["a", "b", "c", "d"],
    });
    expect(windowMinutes(b)).toBe(270);
    expect(sharedCrewCount(b)).toBe(4);
  });

  it("a split shift is a hand-off, not a shared job: full hours", () => {
    const b = booking({
      assigneeSegments: {
        a: { start_offset_minutes: 0, duration_minutes: 180 },
        b: { start_offset_minutes: 180, duration_minutes: 180 },
      },
    });
    expect(windowMinutes(b)).toBe(360);
    expect(sharedCrewCount(b)).toBe(0);
  });
});

/**
 * The fault was a screen sizing a block from the hours entered. Each of
 * these draws or prints a visit's length, so each has to ask windowMinutes.
 */
describe("every schedule screen asks for the shared window", () => {
  const screens = [
    "day-agenda.tsx",
    "dispatch-grid.tsx",
    "week-grid.tsx",
    "mobile-week-agenda.tsx",
    "booking-quick-view.tsx",
  ];
  for (const file of screens) {
    it(file, () => {
      const src = readFileSync(join(__dirname, file), "utf8");
      expect(src).toContain('from "./job-window"');
      // A visit's own duration_minutes read straight off the booking is the
      // hours entered. Segment lengths (seg.duration_minutes) are fine.
      const direct = src.match(
        /\b(b|booking|activeBooking)\.duration_minutes\b/g,
      );
      expect(direct ?? []).toEqual([]);
    });
  }
});
