import { teamMinutes } from "@/lib/job-state";
import type { ScheduleBooking } from "./data";

/**
 * How long the office schedule draws a visit for.
 *
 * The hours on a booking are the one-person estimate. When the company
 * divides crew hours and two or more are on the job, the crew is on site for
 * hours ÷ crew: six hours with two cleaners is 9:30 to 12:30, not 9:30 to
 * 3:30. Every screen here used to size its block from the hours entered, so
 * the office saw a window twice as long as the one the cleaners, Google
 * Calendar and the double-booking check were all working to (Svitlana,
 * 2026-12-09).
 *
 * Same rule as teamMinutes in job-state.ts, which decides when a job is
 * finished; this only adds what the board knows about split shifts. A split
 * shift is a hand-off, one person after another, so it fills the hours
 * entered and is never divided.
 */
type WindowBooking = Pick<
  ScheduleBooking,
  "duration_minutes" | "dividesHours" | "all_assignee_ids" | "assigneeSegments"
>;

function isSplit(b: WindowBooking): boolean {
  return Object.keys(b.assigneeSegments ?? {}).length > 0;
}

export function windowMinutes(b: WindowBooking): number {
  if (isSplit(b)) return b.duration_minutes;
  return teamMinutes(
    { duration_minutes: b.duration_minutes, divides_hours: b.dividesHours },
    b.all_assignee_ids.length,
  );
}

/** How many cleaners share the hours, or 0 when the hours are not shared. */
export function sharedCrewCount(b: WindowBooking): number {
  if (isSplit(b) || !b.dividesHours) return 0;
  return b.all_assignee_ids.length >= 2 && b.duration_minutes > 0
    ? b.all_assignee_ids.length
    : 0;
}

function hm(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

/**
 * The length as the office reads it: "3h" for an ordinary visit, and
 * "3h · 2 cleaners (6h booked)" when the hours are shared, so the number
 * that was typed in is still on the screen beside the window it makes.
 */
export function windowLengthLabel(b: WindowBooking): string {
  const crew = sharedCrewCount(b);
  const shown = hm(windowMinutes(b));
  return crew > 0
    ? `${shown} · ${crew} cleaners (${hm(b.duration_minutes)} booked)`
    : shown;
}
