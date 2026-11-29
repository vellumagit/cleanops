import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { zonedWallClockUtc, zonedYmd } from "@/lib/wall-clock";
import { weekEnd, weekStart } from "@/lib/online-week";

/**
 * How many visits a company lets its booking page book straight away in one
 * week (migration 20261129010000). Past that, a booking for that week is
 * held for the office to confirm.
 *
 * This is for saying so beforehand, to the visitor and to the owner. The
 * save doesn't trust it: the database counts again under its own lock
 * (insert_online_booking).
 */
type Admin = ReturnType<typeof createSupabaseAdminClient>;

/** The company's limit, or null for none. */
export async function weekLimit(organizationId: string, admin: Admin = createSupabaseAdminClient()): Promise<number | null> {
  const { data, error } = (await admin
    .from("booking_pages" as never)
    .select("instant_per_week")
    .eq("organization_id" as never, organizationId as never)
    .maybeSingle()) as unknown as { data: { instant_per_week: number | null } | null; error: { message: string } | null };
  if (error) throw new Error(error.message);
  const n = Number(data?.instant_per_week);
  return data?.instant_per_week != null && Number.isFinite(n) && n >= 1 ? Math.floor(n) : null;
}

/** The instants a company's week runs between, for the day given. */
export function weekBounds(ymd: string, tz: string): { from: string; to: string } {
  return {
    from: zonedWallClockUtc(weekStart(ymd), "00:00", tz).toISOString(),
    to: zonedWallClockUtc(weekEnd(ymd), "00:00", tz).toISOString(),
  };
}

/** How many visits are booked online for each week these days touch, by the week's Monday. */
export async function onlineByWeek(
  organizationId: string,
  fromYmd: string,
  toYmd: string,
  tz: string,
  admin: Admin = createSupabaseAdminClient(),
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = (await admin
      .from("bookings")
      .select("scheduled_at")
      .eq("organization_id", organizationId)
      .not("booked_online_at" as never, "is" as never, null as never)
      .neq("status", "cancelled")
      .gte("scheduled_at", weekBounds(fromYmd, tz).from)
      .lt("scheduled_at", weekBounds(toYmd, tz).to)
      .order("id")
      .range(from, from + page - 1)) as unknown as { data: Array<{ scheduled_at: string }> | null; error: { message: string } | null };
    if (error) throw new Error(error.message);
    for (const b of data ?? []) {
      const week = weekStart(zonedYmd(new Date(b.scheduled_at), tz));
      out.set(week, (out.get(week) ?? 0) + 1);
    }
    if (!data || data.length < page) return out;
  }
}

/** The weeks that have reached the limit, by their Monday. Empty when there is no limit. */
export async function fullWeeks(organizationId: string, fromYmd: string, toYmd: string, tz: string): Promise<Set<string>> {
  const admin = createSupabaseAdminClient();
  const limit = await weekLimit(organizationId, admin);
  if (limit === null) return new Set();
  const counts = await onlineByWeek(organizationId, fromYmd, toYmd, tz, admin);
  return new Set([...counts].filter(([, n]) => n >= limit).map(([week]) => week));
}
