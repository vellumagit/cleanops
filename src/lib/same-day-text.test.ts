import { describe, expect, it } from "vitest";
import { resolveSameDayTextSettings, sameDayTextDecision } from "./same-day-text";
import { composeSameDayReminderSms, smsSegments } from "./twilio";

// UTC-6 all year, so "T08:00-06:00" is 8 AM on the wall.
const TZ = "America/Regina";
const at = (hhmm: string, day = "2026-12-01") => Date.parse(`${day}T${hhmm}:00-06:00`);
const DEFAULTS = resolveSameDayTextSettings({});
const decide = (
  start: string,
  now: string,
  opts: { created?: number; lead?: number; quiet?: number; startDay?: string } = {},
) =>
  sameDayTextDecision({
    startMs: at(start, opts.startDay),
    createdMs: opts.created ?? at("12:00", "2026-11-20"),
    nowMs: at(now),
    tz: TZ,
    settings: {
      leadMinutes: opts.lead ?? DEFAULTS.leadMinutes,
      quietUntilHour: opts.quiet ?? DEFAULTS.quietUntilHour,
    },
  });

describe("when the same-day text goes out", () => {
  it("two hours before, and not a minute sooner", () => {
    expect(decide("13:00", "10:59")).toBe("not_yet");
    expect(decide("13:00", "11:00")).toBe("send");
    expect(decide("13:00", "11:14")).toBe("send");
  });

  it("a text due in quiet hours waits for 8 AM, and goes if there is still time", () => {
    expect(decide("09:00", "07:00")).toBe("quiet_hours");
    expect(decide("09:00", "07:59")).toBe("quiet_hours");
    expect(decide("09:00", "08:00")).toBe("send");
    // 8 AM and 8:30 AM visits: never, the day-before reminder covers them.
    expect(decide("08:00", "06:00")).toBe("quiet_hours");
    expect(decide("08:30", "08:00")).toBe("too_late");
    expect(decide("08:40", "08:00")).toBe("send");
  });

  it("nothing from 9 PM on", () => {
    expect(decide("23:00", "21:00")).toBe("quiet_hours");
    expect(decide("22:30", "20:30")).toBe("send");
  });

  it("never for a visit on another calendar day: the text says today", () => {
    expect(decide("00:15", "20:30", { lead: 240, startDay: "2026-12-02" })).toBe("other_day");
  });

  it("stops once the visit is about to start or has started", () => {
    expect(decide("13:00", "12:20")).toBe("send");
    expect(decide("13:00", "12:21")).toBe("too_late");
    expect(decide("13:00", "13:05")).toBe("too_late");
  });

  it("a one-hour lead survives a late cron tick", () => {
    expect(decide("13:00", "12:15", { lead: 60 })).toBe("send");
  });

  it("skips a visit booked after its text was due", () => {
    expect(decide("13:00", "11:30", { created: at("11:20") })).toBe("just_booked");
    expect(decide("13:00", "11:30", { created: at("10:50") })).toBe("send");
  });
});

describe("the company's settings", () => {
  it("two hours and 8 AM unless chosen otherwise", () => {
    expect(resolveSameDayTextSettings(null)).toEqual({ leadMinutes: 120, quietUntilHour: 8 });
    expect(
      resolveSameDayTextSettings({ same_day_reminder_sms: { lead_minutes: 180, quiet_until_hour: 9 } }),
    ).toEqual({ leadMinutes: 180, quietUntilHour: 9 });
  });

  it("anything not on offer falls back, so nobody is texted at 3 AM", () => {
    for (const bad of [
      { lead_minutes: 0, quiet_until_hour: 0 },
      { lead_minutes: 600, quiet_until_hour: 3 },
      { lead_minutes: "soon", quiet_until_hour: null },
    ]) {
      expect(resolveSameDayTextSettings({ same_day_reminder_sms: bad })).toEqual({
        leadMinutes: 120,
        quietUntilHour: 8,
      });
    }
  });
});

describe("the words", () => {
  it("says who, when, and how to stop, in one text segment", () => {
    const body = composeSameDayReminderSms({
      orgName: "Svit Cleaning Services Ltd.",
      scheduledAt: "2026-12-01T10:00:00-06:00",
      tz: TZ,
    });
    expect(body).toBe(
      "Hi, this is Svit Cleaning Services Ltd. checking in. Your clean is scheduled for 10:00 AM today. See you then! Reply STOP to opt out.",
    );
    expect(smsSegments(body)).toBe(1);
  });
});
