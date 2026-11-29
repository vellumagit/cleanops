/**
 * The same-day reminder text: "Your clean is scheduled for 10:00 AM today.
 * See you then!", about two hours before the visit. Off until an owner turns
 * it on, like every automation.
 *
 * Pure: when a text is due, and when it must not go. The cron that sends it
 * is src/lib/automations/same-day-texts.ts.
 *
 * The settings live beside the toggle, in
 * organizations.automation_settings.same_day_reminder_sms (the same place as
 * the forgotten-clock-out thresholds).
 */
import { zonedParts } from "@/lib/wall-clock";

export const SAME_DAY_TEXT_KEY = "same_day_reminder_sms";

export const LEAD_OPTIONS = [
  { value: 60, label: "1 hour" },
  { value: 90, label: "1.5 hours" },
  { value: 120, label: "2 hours" },
  { value: 180, label: "3 hours" },
  { value: 240, label: "4 hours" },
] as const;
export const DEFAULT_LEAD_MINUTES = 120;
export const MAX_LEAD_MINUTES = 240;

/** No text before this hour. Owners can't choose earlier than 7 AM. */
export const QUIET_UNTIL_OPTIONS = [7, 8, 9, 10] as const;
export const DEFAULT_QUIET_UNTIL_HOUR = 8;
/** And none from 9 PM on. Not a setting: nobody wants one later. */
export const QUIET_FROM_HOUR = 21;

/**
 * Closer to the start than this, the text is no help and the cleaner may
 * already be at the door. Also the slack for the 15-minute cron: a text set
 * to one hour ahead still goes if the tick that sends it is a little late.
 */
export const MIN_NOTICE_MINUTES = 40;

export type SameDayTextSettings = {
  leadMinutes: number;
  quietUntilHour: number;
};

/** Unknown or missing values fall back to the defaults. */
export function resolveSameDayTextSettings(automationSettings: unknown): SameDayTextSettings {
  const entry = (automationSettings as Record<string, unknown> | null | undefined)?.[
    SAME_DAY_TEXT_KEY
  ] as { lead_minutes?: unknown; quiet_until_hour?: unknown } | null | undefined;
  const lead = LEAD_OPTIONS.find((o) => o.value === Number(entry?.lead_minutes));
  const quiet = QUIET_UNTIL_OPTIONS.find((h) => h === Number(entry?.quiet_until_hour));
  return {
    leadMinutes: lead?.value ?? DEFAULT_LEAD_MINUTES,
    quietUntilHour: quiet ?? DEFAULT_QUIET_UNTIL_HOUR,
  };
}

export type SameDayDecision =
  | "send"
  | "not_yet"
  | "quiet_hours"
  | "too_late"
  | "just_booked"
  | "other_day";

/**
 * Should this visit's text go out right now?
 *
 * A text that falls due in quiet hours waits for them to end, and still goes
 * if there is time left: a 9:00 AM visit is texted at 8:00. An 8:00 AM one
 * isn't texted at all; the day-before reminder has covered it.
 */
export function sameDayTextDecision(args: {
  startMs: number;
  createdMs: number;
  nowMs: number;
  tz: string;
  settings: SameDayTextSettings;
}): SameDayDecision {
  const { startMs, createdMs, nowMs, tz, settings } = args;
  const dueMs = startMs - settings.leadMinutes * 60_000;
  if (nowMs < dueMs) return "not_yet";
  if (startMs - nowMs < MIN_NOTICE_MINUTES * 60_000) return "too_late";
  // Booked inside the lead time: they arranged it a moment ago, and the
  // confirmation has just told them the same thing.
  if (createdMs > dueMs) return "just_booked";
  const now = zonedParts(new Date(nowMs), tz);
  // The text says "today", so the local calendar day has to be the visit's.
  if (now.ymd !== zonedParts(new Date(startMs), tz).ymd) return "other_day";
  if (now.hour < settings.quietUntilHour || now.hour >= QUIET_FROM_HOUR) return "quiet_hours";
  return "send";
}
