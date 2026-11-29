/**
 * A week, for the limit on online bookings: Monday to Sunday on the
 * company's own calendar. Pure, so the days either side of a week's edge are
 * tested without a database.
 */
const DAY = 86_400_000;
const noon = (ymd: string) => Date.parse(`${ymd}T12:00:00Z`);
const add = (ymd: string, n: number) => new Date(noon(ymd) + n * DAY).toISOString().slice(0, 10);

/** The Monday of this day's week, as YYYY-MM-DD. */
export function weekStart(ymd: string): string {
  const weekday = new Date(noon(ymd)).getUTCDay(); // 0 is Sunday, the week's last day
  return add(ymd, -((weekday + 6) % 7));
}

/** The Monday after: where this day's week ends. */
export const weekEnd = (ymd: string): string => add(weekStart(ymd), 7);

/**
 * What the owner typed. Empty is "no limit"; anything else is a whole number
 * from 1 to 500. Zero is refused in words: that is what "I confirm each one"
 * is for.
 */
export function readWeekLimit(text: string): { ok: true; limit: number | null } | { ok: false; error: string } {
  const t = text.trim();
  if (!t) return { ok: true, limit: null };
  if (/^0+$/.test(t)) {
    return { ok: false, error: "Bookings a week without asking you: to confirm every one, choose “Yes, and I confirm each one” instead." };
  }
  if (!/^\d{1,3}$/.test(t) || Number(t) > 500) {
    return { ok: false, error: "Bookings a week without asking you: type a whole number up to 500, or leave it empty for no limit." };
  }
  return { ok: true, limit: Number(t) };
}
