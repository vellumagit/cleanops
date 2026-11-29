/**
 * Did someone clock out far from the job?
 *
 * A cleaner who forgets to clock out and taps it at home, or at the next
 * house, records the drive as work. The phone's location is saved with every
 * tap, so the distance is there to read.
 *
 * Where the job IS comes from the taps themselves, not a map lookup: people
 * tap "I'm here" when they arrive, so the spot most clock-ins at an address
 * share is the address. Nothing is sent to a mapping service. Until an
 * address has enough visits, the shift's own clock-in stands in for it.
 *
 * Pure, so it can be tested without a database.
 */

export const FAR_CLOCK_OUT_KM = 1;
/** Taps this close together are the same place (phone GPS wanders). */
const SAME_PLACE_KM = 0.3;
/** Visits to an address before its usual spot is trusted over the shift's own clock-in. */
const MIN_VISITS_TO_LEARN = 3;

export type Pin = { lat: number; lng: number };

/** A time entry, as far as this needs it. */
export type Punch = {
  id: string;
  employee_id: string;
  /** The place the job is at (see siteKey); null for time that isn't a job. */
  site: string | null;
  in: Pin | null;
  out: Pin | null;
  in_at: string;
  out_at: string | null;
};

export type FarClockOut = {
  km: number;
  /** What the distance is measured from. */
  from: "job" | "clock_in";
};

/** Straight-line distance between two points, in kilometres. */
export function distanceKm(a: Pin, b: Pin): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** A pin, or null when the phone gave no location. */
export function pin(lat: number | null | undefined, lng: number | null | undefined): Pin | null {
  return lat == null || lng == null ? null : { lat, lng };
}

/** One client at one address is one place, however the address was typed. */
export function siteKey(clientId: string | null | undefined, address: string | null | undefined): string | null {
  const a = (address ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  if (!clientId || !a) return null;
  return `${clientId}:${a}`;
}

const spot = (employeeId: string, p: Pin) => `${employeeId}:${p.lat},${p.lng}`;
/** One tap's end and start are written together, seconds apart at most. */
const ONE_TAP_MS = 60_000;

/**
 * The entries in `shown` whose clock-out was far from the job. `history` is
 * the company's recent punches, for learning where each address is; it may
 * repeat the ones in `shown`.
 */
export function farClockOuts(shown: Punch[], history: Punch[]): Map<string, FarClockOut> {
  const all = new Map<string, Punch>();
  for (const p of [...history, ...shown]) all.set(p.id, p);

  // Moving straight from one job to the next is a single tap that both ends
  // the old shift and starts the new one, so the new shift's "clock-in spot"
  // may be the old job. Such a pin says nothing about where the new job is.
  // (A break on the same job also ends and starts at one spot; that one is
  // still an arrival at the right place.)
  const outs = new Map<string, Punch[]>();
  for (const p of all.values()) {
    if (!p.out) continue;
    const key = spot(p.employee_id, p.out);
    const list = outs.get(key);
    if (list) list.push(p);
    else outs.set(key, [p]);
  }
  const arrival = (p: Punch): Pin | null => {
    if (!p.in) return null;
    const sameTap = (outs.get(spot(p.employee_id, p.in)) ?? []).some(
      (o) =>
        o.id !== p.id &&
        o.site !== p.site &&
        o.out_at != null &&
        Math.abs(Date.parse(o.out_at) - Date.parse(p.in_at)) <= ONE_TAP_MS,
    );
    return sameTap ? null : p.in;
  };

  const arrivals = new Map<string, Pin[]>();
  for (const p of all.values()) {
    const at = p.site ? arrival(p) : null;
    if (!at) continue;
    const list = arrivals.get(p.site!);
    if (list) list.push(at);
    else arrivals.set(p.site!, [at]);
  }
  const usual = new Map<string, Pin | null>();
  const usualSpot = (site: string): Pin | null => {
    if (!usual.has(site)) usual.set(site, commonSpot(arrivals.get(site) ?? []));
    return usual.get(site)!;
  };

  const far = new Map<string, FarClockOut>();
  for (const p of shown) {
    if (!p.site || !p.out) continue;
    const job = usualSpot(p.site);
    const from = job ?? arrival(p);
    if (!from) continue;
    const km = distanceKm(from, p.out);
    if (km >= FAR_CLOCK_OUT_KM) far.set(p.id, { km, from: job ? "job" : "clock_in" });
  }
  return far;
}

/** The spot more than half of these share, or null when there isn't one. */
function commonSpot(pins: Pin[]): Pin | null {
  if (pins.length < MIN_VISITS_TO_LEARN) return null;
  let best: Pin | null = null;
  let bestCount = 0;
  for (const p of pins) {
    const count = pins.filter((q) => distanceKm(p, q) <= SAME_PLACE_KM).length;
    if (count > bestCount) {
      best = p;
      bestCount = count;
    }
  }
  return bestCount > pins.length / 2 && bestCount >= 2 ? best : null;
}

/** "6.2 km", "12 km", or miles for a company in the United States. */
export function formatDistance(km: number, unit: "km" | "mi"): string {
  const n = unit === "mi" ? km * 0.621371 : km;
  return `${n >= 10 ? Math.round(n) : n.toFixed(1)} ${unit}`;
}
