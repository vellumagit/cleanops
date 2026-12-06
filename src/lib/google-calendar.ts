/**
 * Google Calendar integration service.
 *
 * Handles OAuth token refresh and CRUD operations against the Google
 * Calendar API v3. All tokens are stored encrypted in
 * `integration_connections` — we decrypt on each call, use them, and
 * re-encrypt if refreshed.
 *
 * The design is deliberately simple: one calendar per org (the primary
 * calendar of whichever Google account the admin connected). We create /
 * update / delete events as bookings change, and store the mapping in
 * `bookings.google_calendar_event_id`.
 */

import { refreshFailureIsPermanent } from "@/lib/oauth-refresh";
import "server-only";
import { getEnv } from "@/lib/env";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { selectInChunks } from "@/lib/supabase/chunked-in";
import { resolveTeamDivision } from "@/lib/crew-hours";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type GoogleTokens = {
  access_token: string;
  refresh_token: string | null;
  expires_at: Date | null;
};

type CalendarEvent = {
  summary: string;
  description?: string;
  location?: string;
  /** Google Calendar event colorId (1-11); omitted = calendar default. */
  colorId?: string;
  start: { dateTime: string; timeZone?: string };
  end: { dateTime: string; timeZone?: string };
};

type ConnectionRow = {
  id: string;
  access_token_ciphertext: string | null;
  refresh_token_ciphertext: string | null;
  token_expires_at: string | null;
  metadata: Record<string, unknown>;
};

// ---------------------------------------------------------------------------
// OAuth helpers
// ---------------------------------------------------------------------------

const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/**
 * Build the Google OAuth consent URL. Called from the "Connect" button
 * server action.
 */
export function buildGoogleOAuthUrl(state: string): string {
  const env = getEnv();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CALENDAR_CLIENT_ID!,
    redirect_uri: `${env.NEXT_PUBLIC_SITE_URL}/api/integrations/google-calendar/callback`,
    response_type: "code",
    scope: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/userinfo.email",
    ].join(" "),
    access_type: "offline",
    // "select_account" forces Google to show the account picker every time
    // so users can't accidentally re-connect the wrong account silently.
    // "consent" ensures we always get a refresh token (required for long-lived
    // access — without it Google only issues one on the very first grant).
    prompt: "select_account consent",
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

/**
 * Exchange an authorization code for access + refresh tokens.
 */
export async function exchangeCodeForTokens(code: string): Promise<{
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope: string;
  email?: string;
}> {
  const env = getEnv();
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CALENDAR_CLIENT_ID!,
      client_secret: env.GOOGLE_CALENDAR_CLIENT_SECRET!,
      redirect_uri: `${env.NEXT_PUBLIC_SITE_URL}/api/integrations/google-calendar/callback`,
      grant_type: "authorization_code",
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Google token exchange failed: ${res.status} ${body}`);
  }

  const tokens = await res.json();

  // Fetch the user's email to show in the UI
  let email: string | undefined;
  try {
    const profileRes = await fetch(
      "https://www.googleapis.com/oauth2/v2/userinfo",
      { headers: { Authorization: `Bearer ${tokens.access_token}` } },
    );
    if (profileRes.ok) {
      const profile = await profileRes.json();
      email = profile.email;
    }
  } catch {
    // Non-critical — we just won't show the email
  }

  return { ...tokens, email };
}

/**
 * Whether a stored grant includes calendar access. Google's consent screen
 * lets a person untick the calendar box and still finish; such a grant
 * (email only) can neither read nor write their calendar. The callback
 * refuses those now, but one made before it did (2026-06-09) sat "active"
 * and failed every night. An empty scope is old data: assume it is fine.
 */
export function grantIncludesCalendar(scope: string | null | undefined): boolean {
  return !scope || /calendar/.test(scope);
}

const NO_CALENDAR_PERMISSION =
  "Google Calendar permission wasn't granted. Reconnect, and tick the box that lets Sollos see and edit calendar events.";

/**
 * Refresh an expired access token using the stored refresh token.
 * Updates the `integration_connections` row with the new ciphertext.
 */
async function refreshAccessToken(
  connectionId: string,
  refreshTokenCiphertext: string,
): Promise<string> {
  const env = getEnv();
  const refreshToken = decryptSecret(refreshTokenCiphertext);
  if (!refreshToken) throw new Error("No refresh token available");

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CALENDAR_CLIENT_ID!,
      client_secret: env.GOOGLE_CALENDAR_CLIENT_SECRET!,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    // Only Google refusing the token (400 invalid_grant: revoked or expired;
    // 401 invalid_client) means the connection is dead. Flag it AND alert the
    // org's admins (once) — otherwise sync silently stops with no one the
    // wiser. Anything else (a 503 or 429 is Google having a bad minute) leaves
    // it active for the next attempt: on 2026-11-09 a single 503 switched a
    // cleaner's calendar off for good, and nobody can "reconnect" their way
    // out of an outage that already ended.
    if (refreshFailureIsPermanent(res.status)) {
      await markConnectionError(connectionId, `Token refresh failed: ${res.status}`);
    }
    throw new Error(`Google token refresh failed: ${res.status} ${body}`);
  }

  const data = await res.json();
  const newAccessToken: string = data.access_token;
  const expiresAt = new Date(Date.now() + data.expires_in * 1000).toISOString();

  // Persist the refreshed token
  const admin = createSupabaseAdminClient();
  await admin
    .from("integration_connections")
    .update({
      access_token_ciphertext: encryptSecret(newAccessToken),
      token_expires_at: expiresAt,
      status: "active",
      last_error: null,
    })
    .eq("id", connectionId);

  return newAccessToken;
}

/**
 * Flip a connection active→error and — once, on that transition — alert the
 * org's admins so they know to reconnect. The `.eq(status,'active')` guard makes
 * the update a no-op (and the alert silent) if it was already flagged, so a
 * repeatedly-failing connection can't spam notifications.
 */
async function markConnectionError(
  connectionId: string,
  reason: string,
): Promise<void> {
  const admin = createSupabaseAdminClient();
  const { data } = (await admin
    .from("integration_connections")
    .update({ status: "error", last_error: reason.slice(0, 300) })
    .eq("id", connectionId)
    .eq("status", "active")
    .select("organization_id, membership_id")
    .maybeSingle()) as unknown as {
    data: { organization_id: string; membership_id: string | null } | null;
  };
  if (!data) return; // wasn't active → already flagged, don't re-alert

  try {
    let whose = "Your Google Calendar";
    if (data.membership_id) {
      const { data: m } = (await admin
        .from("memberships")
        .select("display_name, status, profile:profiles ( full_name )")
        .eq("id", data.membership_id)
        .maybeSingle()) as unknown as {
        data: {
          display_name: string | null;
          status: string | null;
          profile: { full_name: string | null } | null;
        } | null;
      };
      // Someone who has left: the connection is flagged (so it is not tried
      // again) but nobody is asked to reconnect a calendar that no longer
      // belongs to anyone on the team.
      if (m?.status !== "active") return;
      const name = m?.display_name ?? m?.profile?.full_name ?? "A team member";
      whose = `${name}'s Google Calendar`;
    }
    const { notify } = await import("@/lib/notify");
    await notify({
      audience: "org-admins",
      organizationId: data.organization_id,
      type: "calendar_disconnected",
      title: "Google Calendar disconnected",
      body: `${whose} stopped syncing and needs reconnecting — booking changes won't reach Google until it's reconnected in Settings → Integrations.`,
      href: "/app/settings/integrations",
    });
  } catch (err) {
    console.error("[gcal] disconnect alert failed:", err);
  }
}

// ---------------------------------------------------------------------------
// Core: get a valid access token for an org or member
// ---------------------------------------------------------------------------

/**
 * Short-lived in-process cache of resolved connections, so bulk paths (which
 * call getConnection once per booking) don't re-query + re-decrypt — and, when
 * the token is expired, don't fire a refresh-storm of concurrent calls. Safe:
 * tokens live ~1h and are refreshed at <60s to expiry, so a 30s cache never
 * serves a token that's about to die (and only successful resolutions are
 * cached). In serverless the win is within a single warm invocation.
 */
type ResolvedConnection = { id: string; access_token: string } & Record<
  string,
  unknown
>;
const _tokenCache = new Map<
  string,
  { conn: ResolvedConnection; until: number }
>();
const TOKEN_CACHE_MS = 30_000;

function cachedConn(key: string): ResolvedConnection | null {
  const hit = _tokenCache.get(key);
  if (hit && Date.now() < hit.until) return hit.conn;
  if (hit) _tokenCache.delete(key);
  return null;
}

function cacheConn(key: string, conn: ResolvedConnection): ResolvedConnection {
  _tokenCache.set(key, { conn, until: Date.now() + TOKEN_CACHE_MS });
  return conn;
}

/**
 * Forget the cached connection for a company's calendar or one person's.
 * Call it whenever that connection's tokens or status change (connect,
 * switch account, disconnect). Without it, switching Google accounts cleaned
 * up the old calendar (which cached the old token), then pushed every job
 * straight back onto the OLD calendar with it, leaving the new one empty;
 * and a just-disconnected calendar kept receiving events for 30 seconds.
 */
export function forgetCalendarConnection(who: { organizationId?: string; membershipId?: string }): void {
  if (who.organizationId) _tokenCache.delete(`org:${who.organizationId}`);
  if (who.membershipId) _tokenCache.delete(`mem:${who.membershipId}`);
}

/**
 * Get an active org-level Google Calendar connection. Returns null if
 * there isn't one.
 *
 * IMPORTANT: filters membership_id IS NULL so it never accidentally
 * matches a member-level connection that shares the same org+provider.
 */
async function getConnection(
  organizationId: string,
): Promise<(ConnectionRow & { access_token: string }) | null> {
  const cacheKey = `org:${organizationId}`;
  const cached = cachedConn(cacheKey);
  if (cached) return cached as ConnectionRow & { access_token: string };

  const admin = createSupabaseAdminClient();
  const { data } = (await admin
    .from("integration_connections")
    .select("id, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, metadata, scope")
    .eq("organization_id", organizationId)
    .eq("provider", "google_calendar")
    .eq("status", "active")
    .is("membership_id", null)
    .maybeSingle()) as unknown as { data: ConnectionRow | null };

  if (!data || !data.access_token_ciphertext) return null;

  // No calendar permission in the grant: every call would 403. Flag it once
  // (admins are told to reconnect) and stop trying.
  if (!grantIncludesCalendar((data as { scope?: string | null }).scope)) {
    await markConnectionError(data.id, NO_CALENDAR_PERMISSION);
    return null;
  }

  // Check if token is expired (with 60s buffer)
  const isExpired =
    data.token_expires_at &&
    new Date(data.token_expires_at).getTime() < Date.now() + 60_000;

  let accessToken: string;
  if (isExpired) {
    if (!data.refresh_token_ciphertext) {
      // Expired with nothing to refresh from → a dead connection. Flag it and
      // return null instead of handing back a token that 401s on every call.
      await markConnectionError(
        data.id,
        "Access token expired and no refresh token on file",
      );
      return null;
    }
    accessToken = await refreshAccessToken(data.id, data.refresh_token_ciphertext);
  } else {
    accessToken = decryptSecret(data.access_token_ciphertext)!;
  }

  return cacheConn(cacheKey, {
    ...data,
    access_token: accessToken,
  }) as ConnectionRow & { access_token: string };
}

// ---------------------------------------------------------------------------
// Google Calendar API calls
// ---------------------------------------------------------------------------

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";

/** Transient HTTP statuses worth retrying (server-side / rate-limit). */
const GCAL_RETRY_5XX = new Set([500, 502, 503, 504]);

/**
 * Google Calendar fetch with transient-failure retry — so a booking edit's
 * live push (or any calendar op) rides out a token blip / rate-limit / brief
 * Google outage instead of silently drifting until the nightly reconcile.
 *
 * Retry policy (max 3 attempts, backoff honoring Retry-After):
 *   - 429 (rate limited): retry ANY method — the request was rejected, not
 *     processed, so re-sending is safe even for a create.
 *   - 5xx / network error: retry only IDEMPOTENT methods (PATCH/DELETE/GET).
 *     A POST create is NOT retried on these — a 5xx-after-success would create
 *     a duplicate event; a failed create instead self-heals via the backfill,
 *     which only fills bookings whose event id is still null.
 *   - 403 "rateLimitExceeded" / "userRateLimitExceeded": Google Calendar's
 *     usual way of saying "too fast" is a 403, not a 429. Treated as the 429
 *     it is. Left unretried it stranded 33 of Velluma's events on the
 *     calendar when it was disconnected (2026-12-05). Any other 403 (no
 *     permission) is returned as it is.
 * 401 is never retried here — the caller passes an already-refreshed token, so
 * a re-send with the same token wouldn't help.
 */
async function isRateLimit403(res: Response): Promise<boolean> {
  try {
    return /rateLimitExceeded/i.test(await res.clone().text());
  } catch {
    return false;
  }
}

async function gcalFetch(
  accessToken: string,
  path: string,
  options?: RequestInit,
): Promise<Response> {
  const url = `${CALENDAR_API}${path}`;
  const init: RequestInit = {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
      ...options?.headers,
    },
  };
  const method = (init.method ?? "GET").toUpperCase();
  const isIdempotent = method !== "POST";
  const maxAttempts = 3;

  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, init);
      const retryable =
        res.status === 429 ||
        (res.status === 403 && (await isRateLimit403(res))) ||
        (isIdempotent && GCAL_RETRY_5XX.has(res.status));
      if (attempt < maxAttempts && retryable) {
        const retryAfter = Number(res.headers.get("retry-after"));
        const backoff =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 5000)
            : attempt * 600;
        await res.body?.cancel().catch(() => {});
        await new Promise((r) => setTimeout(r, backoff));
        continue;
      }
      return res;
    } catch (err) {
      // Network-level failure. Retry only idempotent methods; otherwise re-throw
      // immediately so the caller's .catch runs (and a create self-heals later).
      lastErr = err;
      if (!isIdempotent || attempt >= maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, attempt * 600));
    }
  }
  throw lastErr;
}

/**
 * Create a Google Calendar event for a booking.
 * Returns the event ID or null if no connection exists.
 */
/**
 * Build the calendar event title + description from a booking. Shared by
 * create + update so they never drift. Split shifts get a "Split shift" tag
 * so a glance at the shared calendar shows it's a multi-cleaner hand-off
 * (individual cleaners still see only their own segment on their personal
 * calendar).
 */
/**
 * Resolve the event length for an ORG-calendar booking event, applying the
 * "divide hours across the crew" behavior for team jobs. Split shifts keep the
 * duration the caller passed (their own summed segments) and are never divided.
 * Returns dividedCrew > 1 only when the hours were actually divided, for the
 * event's tag.
 */
async function effectiveEventMinutes(booking: {
  id: string;
  duration_minutes: number;
  split_count?: number;
}): Promise<{ minutes: number; dividedCrew: number }> {
  if ((booking.split_count ?? 0) > 1) {
    return { minutes: booking.duration_minutes, dividedCrew: 0 };
  }
  const div = await resolveTeamDivision(booking.id, booking.duration_minutes);
  return {
    minutes: div.effectiveMinutes,
    dividedCrew: div.divideOn ? div.crewCount : 0,
  };
}

/** All crew names on a booking (junction), for the event description. */
async function resolveCrewNames(bookingId: string): Promise<string[]> {
  try {
    const admin = createSupabaseAdminClient();
    const { data } = (await admin
      .from("booking_assignees" as never)
      .select(
        "member:memberships ( display_name, profile:profiles ( full_name ) )",
      )
      .eq("booking_id" as never, bookingId as never)) as unknown as {
      data: Array<{
        member: {
          display_name: string | null;
          profile: { full_name: string | null } | null;
        } | null;
      }> | null;
    };
    return (data ?? [])
      .map(
        (r) =>
          r.member?.display_name ?? r.member?.profile?.full_name ?? null,
      )
      .filter((n): n is string => Boolean(n));
  } catch {
    return [];
  }
}

function buildBookingEventContent(
  b: {
    id: string;
    service_type: string;
    notes: string | null;
    client_name?: string;
    employee_name?: string;
    split_count?: number;
  },
  /** When > 1, the job's hours are divided across this many cleaners (team job
   *  with "divide hours" on) — tag it so the shortened window is understood. */
  dividedCrew = 0,
  /** Every crew member's name (junction). Svitlana's ask: the calendar
   *  showed only the first cleaner on team jobs. */
  crewNames: string[] = [],
): { summary: string; description: string } {
  const isSplit = (b.split_count ?? 0) > 1;
  const isDivided = dividedCrew > 1;
  const summary = [
    b.service_type ? `${b.service_type} clean` : "Cleaning",
    b.client_name ? `— ${b.client_name}` : "",
    isSplit ? "· Split shift" : "",
    isDivided ? `· ${dividedCrew} cleaners` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const parts: string[] = [];
  if (isSplit) {
    parts.push(`Split shift — ${b.split_count} cleaners (sequential hand-off)`);
  }
  if (isDivided) {
    parts.push(
      `${dividedCrew} cleaners working together — hours divided evenly (each on site for the shown window).`,
    );
  }
  const crew = [
    ...(b.employee_name ? [b.employee_name] : []),
    ...crewNames.filter((n) => n && n !== b.employee_name),
  ];
  if (crew.length > 1) parts.push(`Crew: ${crew.join(", ")}`);
  else if (crew.length === 1) parts.push(`Assigned to: ${crew[0]}`);
  if (b.notes) parts.push(`Notes: ${b.notes}`);
  parts.push(`\nManaged by Sollos — /app/bookings/${b.id}`);

  return { summary, description: parts.join("\n") };
}

export async function createCalendarEvent(
  organizationId: string,
  booking: {
    id: string;
    scheduled_at: string;
    duration_minutes: number;
    service_type: string;
    address: string | null;
    notes: string | null;
    client_name?: string;
    employee_name?: string;
    /** Number of cleaners on a split shift; > 1 adds a "Split shift" tag. */
    split_count?: number;
  },
): Promise<string | null> {
  const conn = await getConnection(organizationId);
  if (!conn) return null;

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const start = new Date(booking.scheduled_at);

  // Team jobs with "divide hours" on finish in duration/crew — reflect that on
  // the org calendar (the job really ends earlier with more cleaners). Splits
  // are excluded: they pass their own summed/segment duration + split_count>1.
  const { minutes, dividedCrew } = await effectiveEventMinutes(booking);
  const end = new Date(start.getTime() + minutes * 60_000);

  const crewNames = await resolveCrewNames(booking.id);
  const { summary, description } = buildBookingEventContent(
    booking,
    dividedCrew,
    crewNames,
  );

  const event: CalendarEvent = {
    summary,
    description,
    location: booking.address ?? undefined,
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
  };

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", body: JSON.stringify(event) },
  );

  if (!res.ok) {
    console.error(
      "[gcal] Failed to create event:",
      res.status,
      await res.text(),
    );
    return null;
  }

  const created = await res.json();
  const eventId: string = created.id;

  // Store the event ID on the booking — but only if it's still null.
  // A concurrent createCalendarEvent call (e.g. two overlapping bulkSync
  // runs) may have already written an ID.  The conditional prevents us from
  // overwriting it, which would leave a GCal orphan with no tracked ID.
  const admin = createSupabaseAdminClient();
  await admin
    .from("bookings")
    .update({ google_calendar_event_id: eventId })
    .eq("id", booking.id)
    .is("google_calendar_event_id", null);

  return eventId;
}

/**
 * Update an existing Google Calendar event when a booking changes.
 */
export async function updateCalendarEvent(
  organizationId: string,
  booking: {
    id: string;
    google_calendar_event_id: string;
    scheduled_at: string;
    duration_minutes: number;
    service_type: string;
    address: string | null;
    notes: string | null;
    client_name?: string;
    employee_name?: string;
    /** Number of cleaners on a split shift; > 1 adds a "Split shift" tag. */
    split_count?: number;
  },
): Promise<boolean> {
  const conn = await getConnection(organizationId);
  if (!conn) return false;

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const start = new Date(booking.scheduled_at);

  const { minutes, dividedCrew } = await effectiveEventMinutes(booking);
  const end = new Date(start.getTime() + minutes * 60_000);

  const crewNames = await resolveCrewNames(booking.id);
  const { summary, description } = buildBookingEventContent(
    booking,
    dividedCrew,
    crewNames,
  );

  const event: CalendarEvent = {
    summary,
    description,
    location: booking.address ?? undefined,
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
  };

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(booking.google_calendar_event_id)}`,
    { method: "PATCH", body: JSON.stringify(event) },
  );

  if (!res.ok) {
    // 404/410 means the event was deleted or is on a different calendar
    // (e.g. after an account switch). Fall through to create a fresh event
    // so the booking self-heals rather than silently failing forever.
    if (res.status === 404 || res.status === 410) {
      // The stored event id is dead. Clear it FIRST (only if it still matches,
      // to avoid clobbering a concurrent writer) so createCalendarEvent's
      // ".is(google_calendar_event_id, null)" precondition matches and the new
      // id actually persists. Without this the booking keeps pointing at the
      // dead id, the new id is discarded, and every future sync creates and
      // abandons another orphan event on the customer's calendar.
      const adminForClear = createSupabaseAdminClient();
      await adminForClear
        .from("bookings")
        .update({ google_calendar_event_id: null })
        .eq("id", booking.id)
        .eq("google_calendar_event_id", booking.google_calendar_event_id);
      const newEventId = await createCalendarEvent(organizationId, {
        id: booking.id,
        scheduled_at: booking.scheduled_at,
        duration_minutes: booking.duration_minutes,
        service_type: booking.service_type,
        address: booking.address,
        notes: booking.notes,
        client_name: booking.client_name,
        employee_name: booking.employee_name,
      });
      return newEventId !== null;
    }
    console.error(
      "[gcal] Failed to update event:",
      res.status,
      await res.text(),
    );
    return false;
  }

  return true;
}

/**
 * Delete a Google Calendar event when a booking is deleted or cancelled.
 */
export async function deleteCalendarEvent(
  organizationId: string,
  googleCalendarEventId: string,
): Promise<boolean> {
  const conn = await getConnection(organizationId);
  if (!conn) return false;

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(googleCalendarEventId)}`,
    { method: "DELETE" },
  );

  // 410 Gone means already deleted — that's fine
  if (!res.ok && res.status !== 410) {
    console.error(
      "[gcal] Failed to delete event:",
      res.status,
      await res.text(),
    );
    return false;
  }

  return true;
}

/**
 * Prune orphaned ORG-level calendar events: Sollos-managed events on the org's
 * calendar whose id is referenced by NO current booking. These accumulate when
 * booking rows disappear without their event being cleaned — a direct DB
 * delete, or the org purge (purgeOrgData wipes rows but a lost token can strand
 * the events). Events still referenced by a booking are never touched.
 *
 * Shared by the one-shot admin tool (/api/admin/gcal-prune-orphans) and the
 * weekly safety-net cron (/api/cron/gcal-prune). Idempotent + resumable: `cap`
 * bounds deletions per call; re-run until `remaining` is 0.
 *
 * skipWhenNoValid: SHARED-CALENDAR SAFETY. listManagedEventIds sees every
 * managed event on the calendar and cannot tell which org authored it. If two
 * orgs point at the SAME Google account (e.g. a test setup) and this org has
 * ZERO booking-linked events, every managed event looks like an orphan — so
 * pruning would delete the OTHER org's live events. The blanket cron passes
 * skipWhenNoValid=true to refuse that case; the manual admin tool leaves it
 * false so an operator can still deliberately clean a wound-down org.
 */
export async function pruneOrgCalendarOrphans(
  organizationId: string,
  opts?: { dryRun?: boolean; cap?: number; skipWhenNoValid?: boolean },
): Promise<{
  managed: number;
  valid: number;
  orphans: number;
  deleted: number;
  remaining: number;
  skipped: boolean;
  errors: string[];
}> {
  const dryRun = opts?.dryRun ?? false;
  const cap = Math.min(Math.max(opts?.cap ?? 100, 1), 300);

  const admin = createSupabaseAdminClient();
  const now = new Date().toISOString();
  // Reaches the org's furthest booking, so far-future managed events are also
  // considered. A short horizon is SAFE here in the under-delete direction
  // (orphans = managed − valid, so a smaller list finds fewer orphans) but it
  // also meant events past 3 years could never be cleaned up at all.
  const timeMax = await orgCalendarHorizon(organizationId);

  // Valid ids = every event id referenced by ANY booking (no date filter, so a
  // still-running booking that started earlier today can't be mis-flagged).
  const validIds = new Set<string>();
  for (let from = 0; ; from += 1000) {
    const { data } = (await admin
      .from("bookings")
      .select("google_calendar_event_id")
      .eq("organization_id", organizationId)
      .not("google_calendar_event_id", "is", null)
      // Ordered so the pages don't overlap or skip. Without a sort key
      // Postgres may return rows in a different order per page, and a valid
      // id missed that way is deleted off the customer's calendar. The time
      // alone is not enough: two 9:00 jobs tie, and a tie that straddles a
      // page can come back once twice and the other never. The id breaks it.
      .order("scheduled_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + 999)) as unknown as {
      data: Array<{ google_calendar_event_id: string | null }> | null;
    };
    const rows = data ?? [];
    for (const r of rows) {
      if (r.google_calendar_event_id) validIds.add(r.google_calendar_event_id);
    }
    if (rows.length < 1000) break;
  }

  // Refuse to prune an empty org on a possibly-shared calendar (see doc above).
  // Check BEFORE the Google list call — saves quota and removes all risk.
  if (opts?.skipWhenNoValid && validIds.size === 0) {
    return {
      managed: 0,
      valid: 0,
      orphans: 0,
      deleted: 0,
      remaining: 0,
      skipped: true,
      errors: [],
    };
  }

  const managedEvents = await listOrgManagedEvents(organizationId, now, timeMax);
  const managed = managedEvents.map((e) => e.id);
  // Never another company's live event. skipWhenNoValid covers a shared
  // calendar only when THIS company has no events of its own; with some of
  // its own, every event of the other company's looked like an orphan and
  // was deleted. Each event names its booking (/app/bookings/{id}): one
  // whose booking belongs to another company is theirs, and stays.
  const candidateIds = managedEvents.filter((e) => !validIds.has(e.id));
  const namedBookings = [...new Set(candidateIds.map((e) => e.bookingId).filter((b): b is string => Boolean(b)))];
  const elsewhere = new Set<string>();
  for (let i = 0; i < namedBookings.length; i += 150) {
    const { data: rows, error } = (await admin
      .from("bookings")
      .select("id")
      .in("id", namedBookings.slice(i, i + 150))
      .neq("organization_id", organizationId)) as unknown as {
      data: Array<{ id: string }> | null;
      error: { message: string } | null;
    };
    // "Couldn't check" must never read as "nobody else's".
    if (error) throw new Error(`prune: checking event owners failed: ${error.message}`);
    for (const r of rows ?? []) elsewhere.add(r.id);
  }
  const orphans = candidateIds.filter((e) => !e.bookingId || !elsewhere.has(e.bookingId)).map((e) => e.id);

  if (dryRun) {
    return {
      managed: managed.length,
      valid: validIds.size,
      orphans: orphans.length,
      deleted: 0,
      remaining: orphans.length,
      skipped: false,
      errors: [],
    };
  }

  // Delete orphans, throttled to stay well under Google's rate limit.
  let deleted = 0;
  const errors: string[] = [];
  for (const id of orphans.slice(0, cap)) {
    try {
      await deleteCalendarEvent(organizationId, id);
      deleted++;
    } catch (err) {
      errors.push(`${id}: ${String(err)}`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }

  return {
    managed: managed.length,
    valid: validIds.size,
    orphans: orphans.length,
    deleted,
    remaining: orphans.length - deleted,
    skipped: false,
    errors,
  };
}

// ---------------------------------------------------------------------------
// Pull: list events from Google Calendar
// ---------------------------------------------------------------------------

export type GoogleCalendarListEvent = {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  start: string; // ISO datetime
  end: string; // ISO datetime
  htmlLink?: string;
};

/**
 * Fetch events from the connected Google Calendar in a given time range.
 * Returns an empty array if no connection exists or on any failure.
 */
export async function listCalendarEvents(
  organizationId: string,
  timeMin: string,
  timeMax: string,
): Promise<GoogleCalendarListEvent[]> {
  const conn = await getConnection(organizationId);
  if (!conn) return [];

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";

  const params = new URLSearchParams({
    timeMin,
    timeMax,
    singleEvents: "true", // expand recurring events
    orderBy: "startTime",
    maxResults: "250",
  });

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
  );

  if (!res.ok) {
    console.error("[gcal] Failed to list events:", res.status, await res.text());
    return [];
  }

  const data = await res.json();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return ((data.items ?? []) as any[])
    .filter((item) => item.status !== "cancelled")
    // Filter out events pushed from Sollos to avoid duplicates
    .filter((item) => !(item.description ?? "").includes("Managed by Sollos"))
    .map((item) => ({
      id: item.id,
      summary: item.summary ?? "(No title)",
      description: item.description,
      location: item.location,
      start: item.start?.dateTime ?? item.start?.date ?? "",
      end: item.end?.dateTime ?? item.end?.date ?? "",
      htmlLink: item.htmlLink,
    }));
}

/**
 * How far out to look when listing an org's managed events.
 *
 * This was a hardcoded 3 years (1095 days) at every call site, which is
 * SHORTER than a monthly series can generate. On 2026-09-21 that horizon
 * landed on 2029-09-20; a client booked monthly into Dec 2030 had 16 live
 * events sitting past it. Every caller reads "absent from the list" as
 * "event deleted", so gcal-reconcile nulled those 16 good event ids and the
 * next backfill would have duplicated all of them onto the customer's
 * calendar.
 *
 * Derive it from the data instead: the org's furthest booking plus a day.
 * Floored at the old 1095 days, so an org with no far-future work behaves
 * exactly as before.
 *
 * Throws on a failed lookup rather than falling back to the floor. Callers
 * treat a short list as evidence of deletion, so guessing low here is the
 * one thing that must never happen quietly.
 */
export async function orgCalendarHorizon(
  organizationId: string,
): Promise<string> {
  const floor = new Date(Date.now() + 1095 * 24 * 60 * 60 * 1000);

  const admin = createSupabaseAdminClient();
  const { data, error } = (await admin
    .from("bookings")
    .select("scheduled_at")
    .eq("organization_id", organizationId)
    .order("scheduled_at", { ascending: false })
    .limit(1)
    .maybeSingle()) as unknown as {
    data: { scheduled_at: string } | null;
    error: { message: string } | null;
  };
  if (error) {
    throw new Error(`orgCalendarHorizon failed: ${error.message}`);
  }
  if (!data) return floor.toISOString();

  const furthest = new Date(
    new Date(data.scheduled_at).getTime() + 24 * 60 * 60 * 1000,
  );
  return (furthest > floor ? furthest : floor).toISOString();
}

/**
 * List Sollos-managed events on the org calendar within a window, each with
 * the booking id parsed out of the "Managed by Sollos — /app/bookings/{id}"
 * marker in its description. The inverse of listCalendarEvents (which
 * excludes Sollos events).
 *
 * The booking id is what lets the backfill ADOPT an existing event instead of
 * creating a second one for the same job.
 */
export async function listOrgManagedEvents(
  organizationId: string,
  timeMin: string,
  timeMax: string,
): Promise<Array<{ id: string; bookingId: string | null }>> {
  const conn = await getConnection(organizationId);
  if (!conn) return [];

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const out: Array<{ id: string; bookingId: string | null }> = [];
  // Paginate via nextPageToken so the result is COMPLETE — the reconcile
  // tool treats "not in this list" as "event deleted", so a truncated list
  // would mis-flag live events as stale and create duplicates on re-sync.
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await gcalFetch(
      conn.access_token,
      `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    );
    if (!res.ok) {
      const body = await res.text();
      console.error("[gcal] listOrgManagedEvents failed:", res.status, body);
      // Do NOT return a partial list. Callers (reconcile) treat "absent from
      // this list" as "event deleted" and would mass-null live bookings' event
      // ids on a transient mid-pagination error. Fail loudly so the caller
      // aborts instead of corrupting data.
      throw new Error(`listOrgManagedEvents failed: HTTP ${res.status}`);
    }

    const data = await res.json();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const item of (data.items ?? []) as any[]) {
      const desc = (item.description ?? "") as string;
      if (item.status === "cancelled" || !desc.includes("Managed by Sollos")) {
        continue;
      }
      const m = desc.match(
        /\/app\/bookings\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
      );
      out.push({ id: item.id as string, bookingId: m ? m[1] : null });
    }
    pageToken = data.nextPageToken as string | undefined;
  } while (pageToken);

  return out;
}

/**
 * Event ids only — the shape the prune + reconcile tools want.
 */
export async function listManagedEventIds(
  organizationId: string,
  timeMin: string,
  timeMax: string,
): Promise<string[]> {
  const events = await listOrgManagedEvents(organizationId, timeMin, timeMax);
  return events.map((e) => e.id);
}

/**
 * List Sollos-managed events on a MEMBER's personal calendar within a window.
 * Returns full-enough detail to reconcile against our mapping table: the Google
 * event id, its start, and the booking id parsed from the "Managed by Sollos —
 * /field/jobs/{id}" marker in the description. Used by the member-calendar
 * audit + orphan-sweep to find events whose booking/mapping no longer exists.
 * Paginated so the result is complete (a truncated list would mis-flag live
 * events as orphans).
 */
export async function listMemberManagedEvents(
  membershipId: string,
  timeMin: string,
  timeMax: string,
): Promise<Array<{ id: string; summary: string; start: string; bookingId: string | null }>> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return [];

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const out: Array<{ id: string; summary: string; start: string; bookingId: string | null }> = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
    });
    if (pageToken) params.set("pageToken", pageToken);

    const res = await gcalFetch(
      conn.access_token,
      `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    );
    if (!res.ok) {
      console.error(
        "[gcal/member] listMemberManagedEvents failed:",
        res.status,
        await res.text(),
      );
      break;
    }

    const data = await res.json();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const item of (data.items ?? []) as any[]) {
      const desc = (item.description ?? "") as string;
      if (item.status === "cancelled" || !desc.includes("Managed by Sollos")) {
        continue;
      }
      const m = desc.match(
        /\/field\/jobs\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i,
      );
      out.push({
        id: item.id as string,
        summary: (item.summary ?? "(No title)") as string,
        start: (item.start?.dateTime ?? item.start?.date ?? "") as string,
        bookingId: m ? m[1] : null,
      });
    }
    pageToken = data.nextPageToken as string | undefined;
  } while (pageToken);

  return out;
}

/**
 * Self-heal a member's personal calendar: find Sollos-managed events whose
 * booking no longer exists (deleted during a series reschedule, etc.) and
 * delete them. These are the "ghost" duplicates — an old occurrence's event
 * that lingered at its stale time after the booking row was removed.
 *
 * SAFETY: only deletes events we can positively tie to a booking id that the
 * DB confirms is gone. Events with no parseable booking id, or whose booking
 * still exists, are never touched. If the booking-existence lookup errors we
 * abort rather than risk deleting a live event. Pass dryRun to report without
 * deleting.
 */
export async function sweepMemberCalendarOrphans(
  membershipId: string,
  opts: { dryRun?: boolean; daysAhead?: number } = {},
): Promise<{
  scanned: number;
  orphans: Array<{ eventId: string; start: string; summary: string; bookingId: string | null }>;
  deleted: number;
}> {
  const daysAhead = opts.daysAhead ?? 400;
  const now = new Date();
  const timeMin = now.toISOString();
  const timeMax = new Date(
    now.getTime() + daysAhead * 24 * 60 * 60 * 1000,
  ).toISOString();

  const events = await listMemberManagedEvents(membershipId, timeMin, timeMax);
  if (events.length === 0) return { scanned: 0, orphans: [], deleted: 0 };

  const admin = createSupabaseAdminClient();
  const bookingIds = [
    ...new Set(events.map((e) => e.bookingId).filter(Boolean) as string[]),
  ];

  // Which of the referenced bookings still exist. Chunked to stay well under
  // any IN() limit. A query error THROWS — we must never treat a failed lookup
  // as "booking deleted" and nuke a live event.
  const found = new Set<string>();
  for (let i = 0; i < bookingIds.length; i += 200) {
    const chunk = bookingIds.slice(i, i + 200);
    const { data, error } = (await admin
      .from("bookings")
      .select("id")
      .in("id", chunk)) as unknown as {
      data: Array<{ id: string }> | null;
      error: { message: string } | null;
    };
    if (error) {
      throw new Error(`[sweep] booking existence check failed: ${error.message}`);
    }
    for (const b of data ?? []) found.add(b.id);
  }

  // Orphan = event tied to a booking id the DB says is gone.
  const orphans = events.filter((e) => e.bookingId && !found.has(e.bookingId));
  const orphanReport = orphans.map((o) => ({
    eventId: o.id,
    start: o.start,
    summary: o.summary,
    bookingId: o.bookingId,
  }));

  let deleted = 0;
  if (!opts.dryRun && orphans.length > 0) {
    const conn = await getMemberConnection(membershipId);
    if (conn) {
      const calendarId = (conn.metadata?.calendar_id as string) || "primary";
      const BATCH = 10;
      for (let i = 0; i < orphans.length; i += BATCH) {
        const results = await Promise.allSettled(
          orphans.slice(i, i + BATCH).map(async (o) => {
            const res = await gcalFetch(
              conn.access_token,
              `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(o.id)}`,
              { method: "DELETE" },
            );
            // 404/410 = already gone on Google's side — count as cleaned.
            if (res.ok || res.status === 404 || res.status === 410) return true;
            console.error(
              "[gcal/member] sweep delete failed:",
              res.status,
              await res.text(),
            );
            return false;
          }),
        );
        deleted += results.filter(
          (r) => r.status === "fulfilled" && r.value === true,
        ).length;
      }
      // Belt-and-suspenders: drop any lingering mapping rows for these events
      // (there shouldn't be any — the booking delete cascaded them — but a
      // partial state is possible).
      const orphanEventIds = orphans.map((o) => o.id);
      await admin
        .from("booking_member_calendar_events")
        .delete()
        .eq("membership_id", membershipId)
        .in("google_calendar_event_id", orphanEventIds);
    }
  }

  return { scanned: events.length, orphans: orphanReport, deleted };
}

/**
 * Delete all upcoming Google Calendar events for an org from the currently
 * connected calendar, then null out google_calendar_event_id on those
 * bookings so the next create/update pushes fresh events to whatever
 * calendar is connected afterward.
 *
 * Called before disconnecting and before switching accounts so:
 *   - the old calendar is left clean (no orphaned Sollos events)
 *   - stale event IDs don't cause silent failures on future updates
 *
 * Fire-and-forget safe: every individual failure is swallowed so a partial
 * GCal outage never blocks the disconnect flow.
 */
export async function cleanupOrgCalendarEvents(
  organizationId: string,
): Promise<void> {
  const conn = await getConnection(organizationId);
  if (!conn) return;

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const admin = createSupabaseAdminClient();

  // Find all upcoming bookings that have a linked calendar event.
  // Bookings have organization_id directly, so no join needed.
  const now = new Date().toISOString();
  const { data: bookings } = (await admin
    .from("bookings")
    .select("id, google_calendar_event_id")
    .eq("organization_id", organizationId)
    .gte("scheduled_at", now)
    .not(
      "google_calendar_event_id",
      "is",
      null,
    )) as unknown as {
    data: Array<{ id: string; google_calendar_event_id: string }> | null;
  };

  if (!bookings || bookings.length === 0) return;

  // Delete from Google Calendar — track per-booking outcome so we only null
  // IDs for events we KNOW are gone. If a delete fails (e.g. expired token,
  // network blip) we keep the ID in the DB. This prevents a later
  // bulkSyncUpcomingBookings from creating a second event for the same
  // booking while the original still exists on the calendar (doubling bug).
  // A few at a time. Sent all at once (a company has hundreds of upcoming
  // visits) Google refused part of them as too fast, those events stayed
  // on the calendar, and with the connection then switched off nothing
  // came back for them.
  const BATCH = 5;
  const results: PromiseSettledResult<Response>[] = [];
  for (let i = 0; i < bookings.length; i += BATCH) {
    results.push(
      ...(await Promise.allSettled(
        bookings.slice(i, i + BATCH).map((b) =>
          gcalFetch(
            conn.access_token,
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(b.google_calendar_event_id)}`,
            { method: "DELETE" },
          ),
        ),
      )),
    );
  }

  // An event is "confirmed gone" if the delete returned 2xx, 404 (not found
  // — already deleted), or 410 (gone). Any other status or a network error
  // means we can't be sure, so we leave the ID intact.
  const clearedIds = bookings
    .filter((_, i) => {
      const r = results[i];
      if (r.status === "rejected") return false;
      const { status } = r.value;
      return status === 204 || status === 200 || status === 404 || status === 410;
    })
    .map((b) => b.id);

  if (clearedIds.length === 0) return;

  // Reset IDs only for confirmed-gone events so future creates/updates go to
  // the correct calendar without risk of duplication.
  await admin
    .from("bookings")
    .update({ google_calendar_event_id: null })
    .in(
      "id",
      clearedIds,
    );
}

/**
 * Push all upcoming bookings for an org to the newly-connected calendar.
 *
 * Called immediately after a new connection is saved so the calendar
 * is fully populated without the user having to touch every booking.
 * Only syncs bookings that don't already have a google_calendar_event_id
 * (i.e. new connections and post-switch cleanups).
 *
 * Runs in parallel batches of 10 to stay well within Google's per-second
 * quota while not taking forever for orgs with many upcoming bookings.
 */
export async function bulkSyncUpcomingBookings(
  organizationId: string,
  opts?: { clientIds?: string[] },
): Promise<{ created: number; relinked: number }> {
  const conn = await getConnection(organizationId);
  if (!conn) return { created: 0, relinked: 0 };

  const admin = createSupabaseAdminClient();
  // Start of today (UTC), not the current instant, so already-started-today
  // and in-progress bookings get an event too — not just strictly-future.
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const sinceIso = since.toISOString();

  // Fetch upcoming bookings that haven't been synced yet, joined to client
  // for the client name. Limit to 500 to guard against pathological cases.
  // splits is included so split-shift bookings get an event spanning the
  // sum of segment durations (matching createBookingAction's behavior)
  // rather than the booking's overall duration_minutes which is a slot
  // length and can be longer than the actual work.
  let query = admin
    .from("bookings")
    .select(
      `id, scheduled_at, duration_minutes, service_type, address, notes,
       assigned_to, splits,
       client:clients!inner ( name ),
       assignee:memberships!bookings_assigned_to_fkey ( display_name, profile:profiles ( full_name ) )`,
    )
    .eq("organization_id", organizationId)
    .gte("scheduled_at", sinceIso)
    .is("google_calendar_event_id", null)
    .neq("status", "cancelled")
    .order("scheduled_at", { ascending: true })
    .limit(500);
  // Optional client scope — used by the backfill tool to verify on a few
  // clients before running the whole org.
  if (opts?.clientIds && opts.clientIds.length > 0) {
    query = query.in("client_id", opts.clientIds);
  }
  const { data: fetched } = (await query) as unknown as {
    data: Array<{
      id: string;
      scheduled_at: string;
      duration_minutes: number;
      service_type: string;
      address: string | null;
      notes: string | null;
      assigned_to: string | null;
      splits: Array<{ duration_minutes?: number }> | null;
      client: { name: string } | null;
      assignee: {
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  };

  if (!fetched || fetched.length === 0) return { created: 0, relinked: 0 };
  let bookings = fetched;

  // ── Re-link before creating ───────────────────────────────────────────────
  // A null event id does NOT prove the calendar has no event for this job.
  // gcal-reconcile nulls any id it can't find in its listing, and that listing
  // used to stop at 3 years — so 16 of Svit's live 2029/2030 events were
  // unlinked while still sitting on the customer's calendar. Creating blindly
  // from that state puts a SECOND event on every one of those days and only
  // tracks the new one, leaving the original permanently untrackable.
  //
  // So: look for an event that already carries this booking's id in its
  // description and adopt it. The update is guarded on the id still being
  // null, so a concurrent createCalendarEvent can't be clobbered.
  let relinked = 0;
  try {
    const horizon = await orgCalendarHorizon(organizationId);
    const byBooking = new Map<string, string>();
    for (const e of await listOrgManagedEvents(
      organizationId,
      sinceIso,
      horizon,
    )) {
      if (e.bookingId) byBooking.set(e.bookingId, e.id);
    }

    const adopted = new Set<string>();
    for (const b of bookings) {
      const existing = byBooking.get(b.id);
      if (!existing) continue;
      const { data: claimed } = (await admin
        .from("bookings")
        .update({ google_calendar_event_id: existing })
        .eq("id", b.id)
        .is("google_calendar_event_id", null)
        .select("id")) as unknown as { data: Array<{ id: string }> | null };
      if (claimed && claimed.length > 0) relinked++;
      adopted.add(b.id);
    }
    if (adopted.size > 0) {
      bookings = bookings.filter((b) => !adopted.has(b.id));
    }
  } catch (err) {
    // A failed listing must not block the create path. Worst case we create a
    // duplicate — recoverable by the prune. Skipping the sync is not.
    console.error("[gcal] re-link pass failed, creating fresh:", err);
  }

  if (bookings.length === 0) return { created: 0, relinked };

  // Process in batches of 10 (parallel within batch, sequential between).
  const BATCH = 10;
  for (let i = 0; i < bookings.length; i += BATCH) {
    await Promise.allSettled(
      bookings.slice(i, i + BATCH).map((b) => {
        const employeeName =
          b.assignee?.display_name ??
          b.assignee?.profile?.full_name ??
          undefined;
        // For split bookings, use the sum of segment durations so the
        // org GCal event matches what createBookingAction originally
        // wrote. duration_minutes on the bookings row may be the slot
        // length, not the actual work span.
        const splitsArr = Array.isArray(b.splits) ? b.splits : [];
        const effectiveDuration =
          splitsArr.length > 0
            ? splitsArr.reduce(
                (sum, s) => sum + (Number(s.duration_minutes) || 0),
                0,
              )
            : b.duration_minutes;
        return createCalendarEvent(organizationId, {
          id: b.id,
          scheduled_at: b.scheduled_at,
          duration_minutes: effectiveDuration,
          service_type: b.service_type,
          address: b.address,
          notes: b.notes,
          client_name: b.client?.name,
          employee_name: employeeName,
          split_count: splitsArr.length,
        }).catch(() => {});
      }),
    );
  }

  return { created: bookings.length, relinked };
}

/**
 * Self-healing ORG-calendar reconcile.
 *
 * Booking edits push to Google best-effort (`.catch()` swallows failures). When
 * that push fails — a token blip mid-edit, a transient Google error — the org
 * calendar event is left DRIFTED: it still exists, but shows the pre-edit day /
 * crew / details, while the DB moved on. No existing tool fixes this:
 * gcal-reconcile only nulls DEAD ids (this one is live), bulkSync only fills
 * MISSING ids (this one has one), and force-resync's list starts at "now" so a
 * past-dated drifted event is missed.
 *
 * This re-PATCHes every upcoming booking's org event in place (same id, so no
 * orphan is created — updateCalendarEvent moves it to the correct day and
 * re-renders the crew/details from live data, self-healing to a fresh event
 * only on 404/410). Then fills any genuinely missing events. Idempotent and
 * paced for Google's rate limits — safe to run nightly and on demand.
 */
export async function reconcileOrgCalendarEvents(
  organizationId: string,
): Promise<{
  patched: number;
  failed: number;
  created: number;
  unlinked: number;
}> {
  const conn = await getConnection(organizationId);
  if (!conn) return { patched: 0, failed: 0, created: 0, unlinked: 0 };

  const admin = createSupabaseAdminClient();
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0); // include today's in-progress bookings
  // Near horizon only: drift that matters is upcoming, and re-patching a year of
  // recurring occurrences every night would blow Google's write quota. Anything
  // further out is reconciled once it enters this window (the cron runs daily).
  const until = new Date(since.getTime() + 45 * 24 * 60 * 60 * 1000);

  // ── Full-horizon staleness sweep (read-only against Google) ───────────────
  // The PATCH loop below covers 45 days on purpose — re-pushing a year of
  // occurrences nightly would blow the write quota. But a booking whose event
  // was DELETED is a different problem from drift: it needs finding wherever
  // it sits, and nothing looked past 45 days. A deleted event beyond that
  // window stayed invisible for months, because bulkSyncUpcomingBookings only
  // fills bookings whose id is NULL — a dead id looks synced forever.
  //
  // This is one paginated READ, so it costs no write quota. Nulling the dead
  // ids hands them to the backfill at the end of this function.
  //
  // SAFETY: "absent from the list" means "deleted", so a list we don't trust
  // must never null anything. listOrgManagedEvents throws rather than return a
  // partial page, and an empty list is treated as "can't tell" and skipped —
  // the same guard pruneOrgCalendarOrphans uses for shared calendars.
  let unlinked = 0;
  try {
    const horizon = await orgCalendarHorizon(organizationId);
    const liveIds = new Set(
      await listManagedEventIds(organizationId, since.toISOString(), horizon),
    );
    if (liveIds.size > 0) {
      // Read every page BEFORE writing anything. Nulling as we go would
      // change which rows match `google_calendar_event_id is not null`, so
      // the next .range() page would land on a shifted result set and skip
      // rows — the same trap gcal-reconcile avoids by collecting first.
      const dead: Array<{ id: string; eventId: string }> = [];
      for (let from = 0; ; from += 1000) {
        const { data: claiming, error } = (await admin
          .from("bookings")
          .select("id, google_calendar_event_id")
          .eq("organization_id", organizationId)
          .gte("scheduled_at", since.toISOString())
          .not("google_calendar_event_id", "is", null)
          .neq("status", "cancelled")
          // The id breaks ties between jobs at the same time, so a tie on a
          // page boundary is neither read twice nor skipped.
          .order("scheduled_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + 999)) as unknown as {
          data: Array<{ id: string; google_calendar_event_id: string }> | null;
          error: { message: string } | null;
        };
        if (error) throw new Error(error.message);
        const page = claiming ?? [];
        for (const r of page) {
          if (liveIds.has(r.google_calendar_event_id)) continue;
          dead.push({ id: r.id, eventId: r.google_calendar_event_id });
        }
        if (page.length < 1000) break;
      }

      for (const d of dead) {
        await admin
          .from("bookings")
          .update({ google_calendar_event_id: null })
          .eq("id", d.id)
          // Only if it still holds the dead id we read.
          .eq("google_calendar_event_id", d.eventId);
        unlinked++;
      }
    }
  } catch (err) {
    console.error("[gcal] staleness sweep skipped:", err);
  }

  const { data: bookings } = (await admin
    .from("bookings")
    .select(
      `id, scheduled_at, duration_minutes, service_type, address, notes,
       google_calendar_event_id, splits,
       client:clients ( name ),
       assignee:memberships!bookings_assigned_to_fkey ( display_name, profile:profiles ( full_name ) )`,
    )
    .eq("organization_id", organizationId)
    .gte("scheduled_at", since.toISOString())
    .lte("scheduled_at", until.toISOString())
    .not("google_calendar_event_id", "is", null)
    .neq("status", "cancelled")
    .order("scheduled_at", { ascending: true })
    .limit(300)) as unknown as {
    data: Array<{
      id: string;
      scheduled_at: string;
      duration_minutes: number;
      service_type: string;
      address: string | null;
      notes: string | null;
      google_calendar_event_id: string;
      splits: Array<{ duration_minutes?: number; assigned_to?: string }> | null;
      client: { name: string } | null;
      assignee: {
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  };

  const rows = bookings ?? [];
  let patched = 0;
  let failed = 0;

  // Sequential, ~6 writes/sec (matches the delete pacing in gcal-force-resync)
  // so we stay under Google's per-user write quota, with one backoff retry to
  // ride out a transient rate-limit. updateCalendarEvent PATCHes in place and
  // self-heals to a fresh event only on 404/410, so no orphan is created.
  for (const b of rows) {
    const splitsArr = Array.isArray(b.splits) ? b.splits : [];
    // Match the org event to the same duration the edit path writes: sum of
    // split segments for split shifts, otherwise the booking duration.
    // updateCalendarEvent applies crew-division from LIVE assignees itself.
    const effectiveDuration =
      splitsArr.length > 0
        ? splitsArr.reduce((s, x) => s + (Number(x.duration_minutes) || 0), 0)
        : b.duration_minutes;
    const employeeName =
      b.assignee?.display_name ?? b.assignee?.profile?.full_name ?? undefined;
    const splitCount = new Set(
      splitsArr.map((s) => s.assigned_to).filter(Boolean),
    ).size;
    const payload = {
      id: b.id,
      google_calendar_event_id: b.google_calendar_event_id,
      scheduled_at: b.scheduled_at,
      duration_minutes: effectiveDuration,
      service_type: b.service_type,
      address: b.address,
      notes: b.notes,
      client_name: b.client?.name,
      employee_name: employeeName,
      split_count: splitCount,
    };

    let ok = await updateCalendarEvent(organizationId, payload).catch(() => false);
    if (!ok) {
      await new Promise((r) => setTimeout(r, 800)); // back off a transient 429
      ok = await updateCalendarEvent(organizationId, payload).catch(() => false);
    }
    if (ok) patched++;
    else failed++;

    await new Promise((r) => setTimeout(r, 170)); // ~6 writes/sec
  }

  // Fill any bookings that have no event at all yet (null id) — including the
  // ones the sweep above just unlinked. Re-links where an event still exists.
  const fill = await bulkSyncUpcomingBookings(organizationId);

  return { patched, failed, created: fill.created, unlinked };
}

/**
 * Check if an org has an active org-level Google Calendar connection.
 * Lightweight check — no token decryption.
 */
export async function hasGoogleCalendarConnection(
  organizationId: string,
): Promise<boolean> {
  const admin = createSupabaseAdminClient();
  const { count } = await admin
    .from("integration_connections")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("provider", "google_calendar")
    .eq("status", "active")
    .is("membership_id", null);
  return (count ?? 0) > 0;
}

// ===========================================================================
// PER-MEMBER GOOGLE CALENDAR
// ===========================================================================
// Each member can optionally connect their own personal Google Calendar.
// Events for their assigned bookings are pushed to their personal calendar
// independently of the org-level connection.
// All tokens are encrypted with the same INTEGRATION_ENCRYPTION_KEY and
// stored in integration_connections with membership_id set.
// Event IDs are tracked in booking_member_calendar_events (not bookings).
// ===========================================================================

// ---------------------------------------------------------------------------
// Member connection helpers
// ---------------------------------------------------------------------------

type MemberConnectionRow = ConnectionRow; // same shape, different lookup

/**
 * Get an active member-level Google Calendar connection.
 * Handles token refresh just like getConnection does for org-level.
 */
async function getMemberConnection(
  membershipId: string,
): Promise<(MemberConnectionRow & { access_token: string }) | null> {
  const cacheKey = `mem:${membershipId}`;
  const cached = cachedConn(cacheKey);
  if (cached) return cached as MemberConnectionRow & { access_token: string };

  const admin = createSupabaseAdminClient();
  const { data } = (await admin
    .from("integration_connections")
    .select("id, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, metadata, scope")
    .eq("membership_id", membershipId)
    .eq("provider", "google_calendar")
    .eq("status", "active")
    .maybeSingle()) as unknown as { data: MemberConnectionRow | null };

  if (!data || !data.access_token_ciphertext) return null;

  // No calendar permission in the grant: every call would 403. Flag it once
  // (admins are told to reconnect) and stop trying.
  if (!grantIncludesCalendar((data as { scope?: string | null }).scope)) {
    await markConnectionError(data.id, NO_CALENDAR_PERMISSION);
    return null;
  }

  const isExpired =
    data.token_expires_at &&
    new Date(data.token_expires_at).getTime() < Date.now() + 60_000;

  let accessToken: string;
  if (isExpired) {
    if (!data.refresh_token_ciphertext) {
      await markConnectionError(
        data.id,
        "Access token expired and no refresh token on file",
      );
      return null;
    }
    accessToken = await refreshAccessToken(data.id, data.refresh_token_ciphertext);
  } else {
    accessToken = decryptSecret(data.access_token_ciphertext)!;
  }

  return cacheConn(cacheKey, {
    ...data,
    access_token: accessToken,
  }) as MemberConnectionRow & { access_token: string };
}

/**
 * Check if a member has an active personal Google Calendar connection.
 * Lightweight — no token decryption.
 */
export async function hasMemberCalendarConnection(
  membershipId: string,
): Promise<boolean> {
  const admin = createSupabaseAdminClient();
  const { count } = await admin
    .from("integration_connections")
    .select("id", { count: "exact", head: true })
    .eq("membership_id", membershipId)
    .eq("provider", "google_calendar")
    .eq("status", "active");
  return (count ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Member-level CRUD
// ---------------------------------------------------------------------------

type BookingForMemberEvent = {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  service_type: string;
  address: string | null;
  notes: string | null;
  client_name?: string;
  /** Google colorId to highlight the event (used for own jobs on an 'all'
   *  scope calendar). Undefined = the calendar's default color. */
  colorId?: string;
  /** For a job NOT assigned to the calendar owner (shown on an 'all' scope
   *  calendar), who IS on it — appended to the title so a manager can see
   *  coverage at a glance. */
  assignee_name?: string;
};

function buildMemberEventPayload(
  booking: BookingForMemberEvent,
): CalendarEvent {
  const start = new Date(booking.scheduled_at);
  const end = new Date(start.getTime() + booking.duration_minutes * 60_000);
  const summary = [
    booking.service_type ? `${booking.service_type} clean` : "Cleaning",
    booking.client_name ? `— ${booking.client_name}` : "",
    booking.assignee_name ? `· ${booking.assignee_name}` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const descParts: string[] = [];
  if (booking.assignee_name) descParts.push(`Assigned to: ${booking.assignee_name}`);
  if (booking.notes) descParts.push(`Notes: ${booking.notes}`);
  descParts.push(`\nManaged by Sollos — /field/jobs/${booking.id}`);
  return {
    summary,
    description: descParts.join("\n"),
    location: booking.address ?? undefined,
    ...(booking.colorId ? { colorId: booking.colorId } : {}),
    start: { dateTime: start.toISOString() },
    end: { dateTime: end.toISOString() },
  };
}

/**
 * Create a Google Calendar event on a member's personal calendar for an
 * assigned booking. Upserts the mapping in booking_member_calendar_events.
 * Returns the event ID or null on failure / no connection.
 */
export async function createMemberCalendarEvent(
  membershipId: string,
  booking: BookingForMemberEvent,
): Promise<string | null> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return null;

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const admin = createSupabaseAdminClient();

  // Orphan guard: if we already track an event for this (booking, member),
  // delete it on Google BEFORE creating a replacement. Without this, the
  // upsert below overwrites the stored id and strands the old event on the
  // cleaner's calendar forever — a prime source of "ghost" duplicates.
  const { data: prior, error: priorError } = (await admin
    .from("booking_member_calendar_events")
    .select("google_calendar_event_id")
    .eq("booking_id", booking.id)
    .eq("membership_id", membershipId)
    .maybeSingle()) as unknown as {
    data: { google_calendar_event_id: string } | null;
    error: { message: string } | null;
  };
  if (priorError) {
    console.error("[gcal/member] Failed to read prior event mapping:", booking.id, membershipId, priorError);
    return null;
  }
  if (prior?.google_calendar_event_id) {
    await gcalFetch(
      conn.access_token,
      `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(prior.google_calendar_event_id)}`,
      { method: "DELETE" },
    ).catch(() => {});
  }

  const event = buildMemberEventPayload(booking);

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events`,
    { method: "POST", body: JSON.stringify(event) },
  );

  if (!res.ok) {
    console.error("[gcal/member] Failed to create event:", res.status, await res.text());
    return null;
  }

  const created = await res.json();
  const eventId: string = created.id;

  // Upsert the mapping — concurrent calls are fine; ON CONFLICT DO UPDATE
  // just refreshes the ID.
  await admin
    .from("booking_member_calendar_events")
    .upsert(
      {
        booking_id: booking.id,
        membership_id: membershipId,
        google_calendar_event_id: eventId,
      },
      { onConflict: "booking_id,membership_id" },
    );

  return eventId;
}

/**
 * Update an existing event on a member's personal calendar.
 * Falls back to create if the event is gone (404/410).
 */
export async function updateMemberCalendarEvent(
  membershipId: string,
  booking: BookingForMemberEvent,
): Promise<boolean> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return false;

  // Look up the existing event ID for this (booking, member) pair.
  const admin = createSupabaseAdminClient();
  const { data: mapping, error: mappingError } = (await admin
    .from("booking_member_calendar_events")
    .select("google_calendar_event_id")
    .eq("booking_id", booking.id)
    .eq("membership_id", membershipId)
    .maybeSingle()) as unknown as {
    data: { google_calendar_event_id: string } | null;
    error: { message: string } | null;
  };

  if (mappingError) {
    console.error("[gcal/member] Failed to read event mapping before update:", booking.id, membershipId, mappingError);
    return false;
  }

  if (!mapping) {
    // No existing event — create one instead.
    const newId = await createMemberCalendarEvent(membershipId, booking);
    return newId !== null;
  }

  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const event = buildMemberEventPayload(booking);

  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(mapping.google_calendar_event_id)}`,
    { method: "PATCH", body: JSON.stringify(event) },
  );

  if (!res.ok) {
    if (res.status === 404 || res.status === 410) {
      // Event missing on Google's side — create a fresh one.
      // Remove the stale row first so createMemberCalendarEvent upserts cleanly.
      await admin
        .from("booking_member_calendar_events")
        .delete()
        .eq("booking_id", booking.id)
        .eq("membership_id", membershipId);
      const newId = await createMemberCalendarEvent(membershipId, booking);
      return newId !== null;
    }
    console.error("[gcal/member] Failed to update event:", res.status, await res.text());
    return false;
  }

  return true;
}

/**
 * Delete a member's personal calendar event for a booking and remove
 * the mapping row.
 */
export async function deleteMemberCalendarEvent(
  membershipId: string,
  bookingId: string,
): Promise<boolean> {
  const conn = await getMemberConnection(membershipId);
  const admin = createSupabaseAdminClient();

  if (conn) {
    const { data: mapping } = (await admin
      .from("booking_member_calendar_events")
      .select("google_calendar_event_id")
      .eq("booking_id", bookingId)
      .eq("membership_id", membershipId)
      .maybeSingle()) as unknown as {
      data: { google_calendar_event_id: string } | null;
    };

    if (mapping) {
      const calendarId = (conn.metadata?.calendar_id as string) || "primary";
      const res = await gcalFetch(
        conn.access_token,
        `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(mapping.google_calendar_event_id)}`,
        { method: "DELETE" },
      );
      if (!res.ok && res.status !== 404 && res.status !== 410) {
        console.error("[gcal/member] Failed to delete event:", res.status, await res.text());
      }
    }
  }

  // Always clean up the mapping row regardless of API outcome.
  await admin
    .from("booking_member_calendar_events")
    .delete()
    .eq("booking_id", bookingId)
    .eq("membership_id", membershipId);

  return true;
}

/**
 * List the ids of Sollos-managed events on a MEMBER's calendar in a window,
 * identified by the "Managed by Sollos" marker in the description. The member
 * equivalent of listManagedEventIds — used to find orphans on a member's own
 * calendar (events whose booking was deleted, cascading away the
 * booking_member_calendar_events mapping and stranding the Google event).
 *
 * Paginated + fail-loud: a truncated list must NEVER be treated as "these
 * events are gone", or the caller would delete live events.
 */
export async function listMemberManagedEventIds(
  membershipId: string,
  timeMin: string,
  timeMax: string,
): Promise<string[]> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return [];
  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "2500",
    });
    if (pageToken) params.set("pageToken", pageToken);
    const res = await gcalFetch(
      conn.access_token,
      `/calendars/${encodeURIComponent(calendarId)}/events?${params.toString()}`,
    );
    if (!res.ok) {
      const body = await res.text();
      console.error(
        "[gcal/member] listMemberManagedEventIds failed:",
        res.status,
        body,
      );
      throw new Error(`listMemberManagedEventIds failed: HTTP ${res.status}`);
    }
    const data = await res.json();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const item of (data.items ?? []) as any[]) {
      if (
        item.status !== "cancelled" &&
        (item.description ?? "").includes("Managed by Sollos")
      ) {
        ids.push(item.id as string);
      }
    }
    pageToken = data.nextPageToken as string | undefined;
  } while (pageToken);
  return ids;
}

/**
 * Delete a single event by id directly on a member's calendar — for orphan
 * cleanup where there is NO booking_member_calendar_events mapping to look up
 * (deleteMemberCalendarEvent resolves the event via the mapping, which is gone
 * once the booking was deleted). 404/410 counts as success (already gone).
 */
export async function deleteMemberCalendarEventById(
  membershipId: string,
  eventId: string,
): Promise<boolean> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return false;
  const calendarId = (conn.metadata?.calendar_id as string) || "primary";
  const res = await gcalFetch(
    conn.access_token,
    `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}`,
    { method: "DELETE" },
  );
  return res.ok || res.status === 404 || res.status === 410;
}

// ---------------------------------------------------------------------------
// Sync: called after every booking assignee change
// ---------------------------------------------------------------------------

/**
 * Active members whose personal calendar mirrors the WHOLE org ('all' scope),
 * mapped to the color that highlights their OWN jobs. Empty for orgs with no
 * such members (the common case), so it adds nothing to the normal path.
 */
async function allScopeMemberColors(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  organizationId: string,
): Promise<Map<string, string>> {
  const { data } = (await admin
    .from("memberships")
    .select("id, calendar_color")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .eq("calendar_scope" as never, "all" as never)) as unknown as {
    data: Array<{ id: string; calendar_color: string | null }> | null;
  };
  return new Map((data ?? []).map((m) => [m.id, m.calendar_color || "6"]));
}

/**
 * Sync personal-calendar events for a booking.
 *
 * Targets = the booking's assignees (their own job) PLUS any 'all'-scope
 * members (managers mirroring the whole org). Assignees get their own segment/
 * divided event; 'all'-scope members get the full job. A member's OWN job on an
 * 'all' calendar is stamped with their highlight color. Members who are neither
 * an assignee nor 'all'-scope get their stale event deleted.
 *
 * Idempotent + fire-and-forget: individual failures are swallowed so booking
 * saves complete even when GCal is unreachable.
 */
export async function syncMemberCalendarEvents(
  bookingId: string,
  assigneeIds: string[], // membership IDs currently assigned
  booking: BookingForMemberEvent,
): Promise<void> {
  const admin = createSupabaseAdminClient();

  const { data: existingRows } = (await admin
    .from("booking_member_calendar_events")
    .select("membership_id, google_calendar_event_id")
    .eq("booking_id", bookingId)) as unknown as {
    data: Array<{ membership_id: string; google_calendar_event_id: string }> | null;
  };

  const existingSet = new Set((existingRows ?? []).map((r) => r.membership_id));
  const assigneeSet = new Set(assigneeIds);

  const { data: segmentRows } = (await admin
    .from("booking_assignees")
    .select("membership_id, split_start_offset_minutes, split_duration_minutes")
    .eq("booking_id", bookingId)
    .in("membership_id", assigneeIds)) as unknown as {
    data: Array<{
      membership_id: string;
      split_start_offset_minutes: number | null;
      split_duration_minutes: number | null;
    }> | null;
  };
  const segmentByMember = new Map(
    (segmentRows ?? []).map((r) => [r.membership_id, r]),
  );

  const teamDiv = await resolveTeamDivision(bookingId, booking.duration_minutes);

  // 'all'-scope members (managers mirroring the whole org) + their highlight color.
  const { data: bRow } = (await admin
    .from("bookings")
    .select("organization_id")
    .eq("id", bookingId)
    .maybeSingle()) as unknown as { data: { organization_id: string } | null };
  const colorByMember = bRow
    ? await allScopeMemberColors(admin, bRow.organization_id)
    : new Map<string, string>();

  // Assignee's own event: their segment (split) or the divided job, highlighted
  // if they're an 'all'-scope member (own job stands out on their all-calendar).
  function ownBooking(mid: string): BookingForMemberEvent {
    const seg = segmentByMember.get(mid);
    const base =
      seg?.split_start_offset_minutes != null && seg.split_duration_minutes != null
        ? {
            ...booking,
            scheduled_at: new Date(
              new Date(booking.scheduled_at).getTime() +
                seg.split_start_offset_minutes * 60_000,
            ).toISOString(),
            duration_minutes: seg.split_duration_minutes,
          }
        : { ...booking, duration_minutes: teamDiv.effectiveMinutes };
    const color = colorByMember.get(mid); // set only for 'all'-scope members
    return color ? { ...base, colorId: color } : base;
  }

  // A job NOT assigned to an 'all'-scope member: the full (divided) booking,
  // default color — it's on their calendar for visibility, not highlighted.
  const nonOwn: BookingForMemberEvent = {
    ...booking,
    duration_minutes: teamDiv.effectiveMinutes,
  };

  // Everyone who should have an event: assignees ∪ 'all'-scope members.
  const targetMembers = new Set<string>([
    ...assigneeIds,
    ...colorByMember.keys(),
  ]);

  const upsertTasks = [...targetMembers].map(async (mid) => {
    const payload = assigneeSet.has(mid) ? ownBooking(mid) : nonOwn;
    if (existingSet.has(mid)) {
      await updateMemberCalendarEvent(mid, payload).catch(() => {});
    } else {
      await createMemberCalendarEvent(mid, payload).catch(() => {});
    }
  });

  // Delete events for members who are NEITHER an assignee NOR 'all'-scope.
  const deleteTasks = (existingRows ?? [])
    .filter((r) => !targetMembers.has(r.membership_id))
    .map((r) => deleteMemberCalendarEvent(r.membership_id, bookingId).catch(() => {}));

  await Promise.allSettled([...upsertTasks, ...deleteTasks]);
}

/**
 * Delete personal-calendar events for a member and clean up the mapping
 * table. Called when a member disconnects their calendar.
 *
 * Scope: we attempt to delete every event we have a mapping row for,
 * not just upcoming. Previously the query was scoped to upcoming
 * (`bookings.scheduled_at >= now`) but then the mapping rows for ALL
 * events were deleted at the end — past events were never DELETE'd
 * from Google and their event IDs vanished from our tracker, leaving
 * months of orphaned "cleaning" events on the cleaner's calendar with
 * no way for us to clean them up later.
 *
 * Now we walk every mapping row and attempt a DELETE on each. Google
 * 404s for events the user already removed manually — those are
 * swallowed. Then the mapping rows are dropped.
 */
export async function cleanupMemberCalendarEvents(
  membershipId: string,
): Promise<void> {
  const conn = await getMemberConnection(membershipId);
  const admin = createSupabaseAdminClient();

  // Paginate so long-history members (years of weekly recurring) don't
  // silently lose events past the default ~1000-row response cap.
  // .order("booking_id") gives a stable cursor across pages — without
  // an explicit order, Postgres makes no consistency guarantee between
  // .range() calls and rows could repeat or skip.
  const PAGE = 500;
  const rows: Array<{ booking_id: string; google_calendar_event_id: string }> = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data: page } = (await admin
      .from("booking_member_calendar_events")
      .select("booking_id, google_calendar_event_id")
      .eq("membership_id", membershipId)
      .order("booking_id", { ascending: true })
      .range(offset, offset + PAGE - 1)) as unknown as {
      data: Array<{
        booking_id: string;
        google_calendar_event_id: string;
      }> | null;
    };
    const got = page ?? [];
    rows.push(...got);
    if (got.length < PAGE) break;
    if (rows.length >= 10000) {
      console.warn(
        "[gcal/member] cleanupMemberCalendarEvents hit 10k row cap for",
        membershipId,
        "— excess events will not be cleaned from Google Calendar.",
      );
      break;
    }
  }

  if (conn && rows && rows.length > 0) {
    const calendarId = (conn.metadata?.calendar_id as string) || "primary";
    // Batch the DELETEs to avoid hammering the Google Calendar API for
    // members with many historical events (a year of weekly jobs ≈ 52).
    const BATCH = 10;
    for (let i = 0; i < rows.length; i += BATCH) {
      await Promise.allSettled(
        rows.slice(i, i + BATCH).map((r) =>
          gcalFetch(
            conn.access_token,
            `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(r.google_calendar_event_id)}`,
            { method: "DELETE" },
          ).catch(() => {}),
        ),
      );
    }
  }

  // Remove all mapping rows for this member (past and upcoming).
  await admin
    .from("booking_member_calendar_events")
    .delete()
    .eq("membership_id", membershipId);
}

/**
 * On connect: push all upcoming bookings assigned to this member to their
 * newly-connected personal calendar.
 * Only syncs bookings that don't already have a mapping row.
 */
export async function bulkSyncMemberBookings(
  membershipId: string,
): Promise<void> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return;

  const admin = createSupabaseAdminClient();
  const now = new Date().toISOString();

  // Fetch upcoming assigned bookings without an existing member event.
  // Pull split metadata too so split-segment employees get an event for
  // their segment window only — not the full booking duration.
  // Paginated: long-time employees with weekly recurring + ad-hoc jobs
  // can easily exceed 500 upcoming rows; we walk all of them.
  const PAGE = 500;
  const bookings: Array<{
    membership_id: string;
    split_start_offset_minutes: number | null;
    split_duration_minutes: number | null;
    booking: {
      id: string;
      scheduled_at: string;
      duration_minutes: number;
      service_type: string;
      address: string | null;
      notes: string | null;
      status: string;
      client: { name: string } | null;
    };
  }> = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data: page } = (await admin
      .from("booking_assignees")
      .select(
        `membership_id, split_start_offset_minutes, split_duration_minutes,
         booking:bookings!inner(
           id, scheduled_at, duration_minutes, service_type, address, notes, status,
           client:clients!inner(name)
         )`,
      )
      .eq("membership_id", membershipId)
      .neq("booking.status", "cancelled")
      .gte("booking.scheduled_at", now)
      // Stable cursor across pages. Without .order(), Postgres can
      // repeat or skip rows between .range() calls.
      .order("booking_id", { ascending: true })
      .range(offset, offset + PAGE - 1)) as unknown as {
      data: Array<(typeof bookings)[number]> | null;
    };
    const got = page ?? [];
    bookings.push(...got);
    if (got.length < PAGE) break;
    // Safety: never sync more than 5000 in one go.
    if (bookings.length >= 5000) {
      console.warn(
        "[gcal/member] bulkSyncMemberBookings hit 5k row cap for",
        membershipId,
        "— excess bookings will not be synced. Consider keyset pagination if this is a real workload.",
      );
      break;
    }
  }

  if (bookings.length === 0) return;

  // Find which booking IDs already have a member event (don't double-create).
  // In chunks: every id goes in the request address, production refuses one
  // past about 375 ids, and Olha alone had 273 upcoming jobs on 2026-11-16.
  const bookingIds = bookings.map((b) => b.booking.id);
  const { data: existingMappings, error: mappingsErr } = await selectInChunks(bookingIds, (chunk) =>
    admin
      .from("booking_member_calendar_events")
      .select("booking_id")
      .eq("membership_id", membershipId)
      .in("booking_id", chunk) as unknown as Promise<{
      data: Array<{ booking_id: string }> | null;
      error: { message: string } | null;
    }>,
  );
  if (mappingsErr) throw new Error(`member calendar: reading existing events failed: ${mappingsErr.message}`);
  const alreadySynced = new Set((existingMappings ?? []).map((r) => r.booking_id));

  const toSync = bookings.filter((b) => !alreadySynced.has(b.booking.id));
  if (toSync.length === 0) return;

  const BATCH = 10;
  for (let i = 0; i < toSync.length; i += BATCH) {
    await Promise.allSettled(
      toSync.slice(i, i + BATCH).map(async (b) => {
        // For split-segment employees, adjust start time and duration to
        // their segment window. Non-split rows have null offset/duration.
        const segOffset = b.split_start_offset_minutes;
        const segDuration = b.split_duration_minutes;
        const scheduled_at =
          segOffset != null
            ? new Date(
                new Date(b.booking.scheduled_at).getTime() +
                  segOffset * 60_000,
              ).toISOString()
            : b.booking.scheduled_at;
        // Non-split member: apply team-job division (no-op when the behavior
        // is off). Split members keep their own segment duration.
        let duration_minutes = segDuration ?? b.booking.duration_minutes;
        if (segDuration == null) {
          const div = await resolveTeamDivision(
            b.booking.id,
            b.booking.duration_minutes,
          );
          duration_minutes = div.effectiveMinutes;
        }
        return createMemberCalendarEvent(membershipId, {
          id: b.booking.id,
          scheduled_at,
          duration_minutes,
          service_type: b.booking.service_type,
          address: b.booking.address,
          notes: b.booking.notes,
          client_name: b.booking.client?.name,
        }).catch(() => {});
      }),
    );
  }
}

/**
 * Self-healing, SCOPE-AWARE member-calendar reconcile.
 *
 * Brings a member's personal calendar to exactly match what they should see:
 *   • scope 'mine' → only their assigned upcoming (≤45d) jobs.
 *   • scope 'all'  → EVERY upcoming org booking; their own jobs highlighted with
 *                    their color, everyone else's in the default color.
 * Creates missing events, re-pushes drifted ones, and DELETES stale ones (e.g.
 * after switching 'all'→'mine', or after an unassignment). Sequential ~6
 * writes/sec + one backoff retry; updateMemberCalendarEvent self-heals on
 * 404/410. Runs on the setting toggle and nightly.
 */
export async function reconcileMemberCalendarEvents(
  membershipId: string,
): Promise<{ patched: number; failed: number; removed: number }> {
  const conn = await getMemberConnection(membershipId);
  if (!conn) return { patched: 0, failed: 0, removed: 0 };

  const admin = createSupabaseAdminClient();
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  const until = new Date(since.getTime() + 45 * 24 * 60 * 60 * 1000);
  const sinceIso = since.toISOString();
  const untilIso = until.toISOString();

  const { data: memb } = (await admin
    .from("memberships")
    .select("organization_id, calendar_scope, calendar_color")
    .eq("id", membershipId)
    .maybeSingle()) as unknown as {
    data: {
      organization_id: string;
      calendar_scope: string | null;
      calendar_color: string | null;
    } | null;
  };
  if (!memb) return { patched: 0, failed: 0, removed: 0 };
  const scopeAll = memb.calendar_scope === "all";
  const color = memb.calendar_color || "6";

  type MB = {
    id: string;
    scheduled_at: string;
    duration_minutes: number;
    service_type: string;
    address: string | null;
    notes: string | null;
    status: string;
    client: { name: string } | null;
  };

  // Target booking set for this scope.
  let targets: MB[];
  if (scopeAll) {
    const { data } = (await admin
      .from("bookings")
      .select("id, scheduled_at, duration_minutes, service_type, address, notes, status, client:clients ( name )")
      .eq("organization_id", memb.organization_id)
      .gte("scheduled_at", sinceIso)
      .lte("scheduled_at", untilIso)
      .neq("status", "cancelled")
      .order("scheduled_at", { ascending: true })
      .limit(500)) as unknown as { data: MB[] | null };
    targets = data ?? [];
  } else {
    // The jobs she is ON: her crew rows, and any job naming her as its first
    // cleaner without one. Not the jobs she already has an event for: that
    // set used to be added in, so a job she had been taken off stayed a
    // "target" and its event was re-pushed every night instead of removed.
    const { data: assigned } = (await admin
      .from("booking_assignees")
      .select(
        `booking:bookings!inner ( id, scheduled_at, duration_minutes, service_type, address, notes, status, client:clients ( name ) )`,
      )
      .eq("membership_id", membershipId)
      .gte("booking.scheduled_at", sinceIso)
      .lte("booking.scheduled_at", untilIso)
      .neq("booking.status", "cancelled")
      .limit(300)) as unknown as { data: Array<{ booking: MB | null }> | null };
    const { data: leading } = (await admin
      .from("bookings")
      .select("id, scheduled_at, duration_minutes, service_type, address, notes, status, client:clients ( name )")
      .eq("assigned_to", membershipId)
      .gte("scheduled_at", sinceIso)
      .lte("scheduled_at", untilIso)
      .neq("status", "cancelled")
      .limit(300)) as unknown as { data: MB[] | null };
    const byId = new Map<string, MB>();
    for (const r of assigned ?? []) if (r.booking) byId.set(r.booking.id, r.booking);
    for (const b of leading ?? []) byId.set(b.id, b);
    targets = [...byId.values()];
  }

  // Which target bookings are THIS member's own jobs (+ their split segment).
  const targetIds = targets.map((b) => b.id);
  const { data: segs } = (await admin
    .from("booking_assignees")
    .select("booking_id, split_start_offset_minutes, split_duration_minutes")
    .eq("membership_id", membershipId)
    .in("booking_id", targetIds.length ? targetIds : ["00000000-0000-0000-0000-000000000000"])) as unknown as {
    data: Array<{
      booking_id: string;
      split_start_offset_minutes: number | null;
      split_duration_minutes: number | null;
    }> | null;
  };
  const segByBooking = new Map((segs ?? []).map((s) => [s.booking_id, s]));

  // Existing in-window mappings → to detect which are already synced + which are
  // now stale (present but not in target, e.g. after 'all'→'mine').
  const { data: existingRows } = (await admin
    .from("booking_member_calendar_events")
    .select(`booking_id, booking:bookings!inner ( scheduled_at )`)
    .eq("membership_id", membershipId)
    .gte("booking.scheduled_at", sinceIso)
    .lte("booking.scheduled_at", untilIso)) as unknown as {
    data: Array<{ booking_id: string }> | null;
  };
  const existingIds = new Set((existingRows ?? []).map((r) => r.booking_id));
  const targetSet = new Set(targetIds);

  let patched = 0;
  let failed = 0;

  for (const b of targets) {
    const own = !scopeAll || segByBooking.has(b.id);
    const seg = segByBooking.get(b.id);
    let scheduled_at = b.scheduled_at;
    let duration_minutes = b.duration_minutes;
    if (own && seg?.split_start_offset_minutes != null && seg.split_duration_minutes != null) {
      scheduled_at = new Date(
        new Date(b.scheduled_at).getTime() + seg.split_start_offset_minutes * 60_000,
      ).toISOString();
      duration_minutes = seg.split_duration_minutes;
    } else {
      const div = await resolveTeamDivision(b.id, b.duration_minutes);
      duration_minutes = div.effectiveMinutes;
    }

    const payload: BookingForMemberEvent = {
      id: b.id,
      scheduled_at,
      duration_minutes,
      service_type: b.service_type,
      address: b.address,
      notes: b.notes,
      client_name: b.client?.name,
      ...(scopeAll && own ? { colorId: color } : {}),
    };

    const run = () =>
      existingIds.has(b.id)
        ? updateMemberCalendarEvent(membershipId, payload).catch(() => false)
        : createMemberCalendarEvent(membershipId, payload)
            .then((id) => id !== null)
            .catch(() => false);
    let ok = await run();
    if (!ok) {
      await new Promise((r) => setTimeout(r, 800));
      ok = await run();
    }
    if (ok) patched++;
    else failed++;
    await new Promise((r) => setTimeout(r, 170)); // ~6 writes/sec
  }

  // Delete events for in-window bookings that are no longer in the target set.
  const toRemove = [...existingIds].filter((id) => !targetSet.has(id));
  for (const id of toRemove) {
    await deleteMemberCalendarEvent(membershipId, id).catch(() => {});
    await new Promise((r) => setTimeout(r, 170));
  }

  return { patched, failed, removed: toRemove.length };
}

/**
 * Re-push org + member calendar events for an org's upcoming TEAM bookings so
 * they reflect the CURRENT "divide hours" state. Called when the org-level
 * `divide_crew_hours` toggle is flipped — in both directions (turning it OFF
 * restores full durations). Split shifts and solo bookings are skipped
 * (division only applies to 2+ same-time crew). Best-effort per booking; meant
 * to run in the background (after()).
 */
export async function resyncCrewDivisionForOrg(
  organizationId: string,
  opts: { offset?: number; limit?: number } = {},
): Promise<{ processed: number; scanned: number; hasMore: boolean }> {
  const admin = createSupabaseAdminClient();
  const now = new Date().toISOString();
  let processed = 0;

  // Chunkable + resumable: a full org can have hundreds of upcoming team
  // bookings, and reshaping each is several rate-limited Google writes — too
  // much for one serverless invocation. Callers can page via offset/limit and
  // loop until hasMore is false; a stable scheduled_at order keeps paging
  // consistent. The background toggle-flip caller processes everything at once
  // (bounded by the function's max duration; stragglers reshape on edit).
  const offset = opts.offset ?? 0;
  const limit = opts.limit ?? 2000;
  const { data: bookings } = (await admin
    .from("bookings")
    .select(
      "id, google_calendar_event_id, scheduled_at, duration_minutes, service_type, address, notes, assigned_to, client:clients ( name )",
    )
    .eq("organization_id", organizationId)
    .neq("status", "cancelled")
    .gte("scheduled_at", now)
    .order("scheduled_at", { ascending: true })
    .order("id", { ascending: true })
    .range(offset, offset + limit - 1)) as unknown as {
    data: Array<{
      id: string;
      google_calendar_event_id: string | null;
      scheduled_at: string;
      duration_minutes: number;
      service_type: string;
      address: string | null;
      notes: string | null;
      assigned_to: string | null;
      client: { name: string | null } | null;
    }> | null;
  };
  const scanned = (bookings ?? []).length;

  for (const b of bookings ?? []) {
    const { data: crew } = (await admin
      .from("booking_assignees")
      .select("membership_id, split_duration_minutes")
      .eq("booking_id", b.id)) as unknown as {
      data: Array<{
        membership_id: string;
        split_duration_minutes: number | null;
      }> | null;
    };
    const rows = crew ?? [];
    const isSplit =
      rows.filter((r) => r.split_duration_minutes != null).length >= 2;
    // Division only affects same-time teams of 2+.
    if (isSplit || rows.length < 2) continue;

    const assigneeIds = rows.map((r) => r.membership_id);
    const clientName = b.client?.name ?? undefined;

    // Keep the "Assigned to" line intact by passing the primary's name.
    let employeeName: string | undefined;
    if (b.assigned_to) {
      const { data: m } = (await admin
        .from("memberships")
        .select("display_name, profile:profiles ( full_name )")
        .eq("id", b.assigned_to)
        .maybeSingle()) as unknown as {
        data: {
          display_name: string | null;
          profile: { full_name: string | null } | null;
        } | null;
      };
      employeeName =
        m?.display_name?.trim() || m?.profile?.full_name?.trim() || undefined;
    }

    if (b.google_calendar_event_id) {
      await updateCalendarEvent(organizationId, {
        id: b.id,
        google_calendar_event_id: b.google_calendar_event_id,
        scheduled_at: b.scheduled_at,
        duration_minutes: b.duration_minutes,
        service_type: b.service_type,
        address: b.address,
        notes: b.notes,
        client_name: clientName,
        employee_name: employeeName,
      }).catch(() => {});
    }
    await syncMemberCalendarEvents(b.id, assigneeIds, {
      id: b.id,
      scheduled_at: b.scheduled_at,
      duration_minutes: b.duration_minutes,
      service_type: b.service_type,
      address: b.address,
      notes: b.notes,
      client_name: clientName,
    }).catch(() => {});

    processed += 1;
    // Pace the org-calendar writes (all hit ONE Google account) so a large
    // backfill doesn't 403-storm Google's per-user rate limit.
    await new Promise((r) => setTimeout(r, 200));
  }
  return { processed, scanned, hasMore: scanned === limit };
}
