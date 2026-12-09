/**
 * A second cleaner added to a visit that is already on the company's Google
 * Calendar: the event has to shrink to the crew's shared hours.
 *
 * Svitlana, 2026-12-09: two six-hour visits each got a second cleaner that
 * morning, and the company calendar still showed 9:30 to 3:30 and 1:00 to
 * 7:00. Run against a real database with Google stood in for
 * (test/db/fake-google-calendar.ts).
 */
import { randomBytes } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { hasPostgrest, startApi, type Api } from "./api";
import { addClient, addMember, addOrg } from "./harness";
import { installFakeGoogleCalendar, type FakeGoogle } from "./fake-google-calendar";

const ENV: Record<string, string> = {
  INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  GOOGLE_CALENDAR_CLIENT_ID: "test-client",
  GOOGLE_CALENDAR_CLIENT_SECRET: "test-secret",
};
let api: Api;
let restoreEnv: () => void;
const saved: Record<string, string | undefined> = {};
let google: FakeGoogle;

beforeAll(async () => {
  if (!hasPostgrest) return;
  api = await startApi();
  restoreEnv = api.useAsSupabase();
  for (const [k, v] of Object.entries(ENV)) {
    saved[k] = process.env[k];
    process.env[k] = v;
  }
}, 240_000);

afterAll(async () => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  restoreEnv?.();
  await api?.stop();
});

beforeEach(() => {
  google = installFakeGoogleCalendar();
});
afterEach(() => {
  google?.restore();
});

const minutesLong = (e: { start: { dateTime: string }; end: { dateTime: string } }) =>
  (new Date(e.end.dateTime).getTime() - new Date(e.start.dateTime).getTime()) / 60_000;

describe.skipIf(!hasPostgrest)("company calendar: a second cleaner is added", { timeout: 120_000 }, () => {
  it("six hours for one becomes three hours for two on the same event", async () => {
    const { resyncBookingCalendars } = await import("@/lib/booking-calendar-sync");
    const { encryptSecret } = await import("@/lib/crypto");
    const org = await addOrg(api.sql, "Crew Added Co");
    await api.sql(
      "update public.organizations set timezone = 'America/Regina', automations_enabled = true, automation_settings = '{\"divide_crew_hours\":{\"enabled\":true}}'::jsonb where id = $1",
      [org],
    );
    await addMember(api.sql, org, "owner");
    const vira = await addMember(api.sql, org, "employee", "Vira");
    const veronika = await addMember(api.sql, org, "employee", "Veronika");
    const client = await addClient(api.sql, org, "Vicky");
    await api.sql(
      `insert into public.integration_connections
         (organization_id, membership_id, provider, status, scope, access_token_ciphertext, refresh_token_ciphertext, token_expires_at, metadata)
       values ($1, null, 'google_calendar', 'active', 'https://www.googleapis.com/auth/calendar.events openid', $2, $3, now() + interval '1 hour', '{}'::jsonb)`,
      [org, encryptSecret("tok-org"), encryptSecret("refresh-tok-org")],
    );

    const start = new Date(Date.now() + 86_400_000);
    start.setUTCHours(15, 30, 0, 0);
    const [b] = await api.sql<{ id: string }>(
      `insert into public.bookings (organization_id, client_id, scheduled_at, duration_minutes, service_type, status, assigned_to)
       values ($1, $2, $3::timestamptz, 360, 'standard', 'confirmed', $4) returning id`,
      [org, client, start.toISOString(), vira.membershipId],
    );
    const onCrew = (who: string, primary: boolean) =>
      api.sql(
        "insert into public.booking_assignees (organization_id, booking_id, membership_id, is_primary, acceptance_status) values ($1, $2, $3, $4, 'accepted')",
        [org, b.id, who, primary],
      );

    // Booked the night before with one cleaner: six hours on the calendar.
    await onCrew(vira.membershipId, true);
    expect((await resyncBookingCalendars(b.id)).org).toBe("created");
    const cal = google.calendar("tok-org");
    expect(cal.size).toBe(1);
    expect(minutesLong([...cal.values()][0])).toBe(360);

    // The next morning a second cleaner goes on.
    await onCrew(veronika.membershipId, false);
    expect((await resyncBookingCalendars(b.id)).org).toBe("patched");
    expect(cal.size).toBe(1);
    const event = [...cal.values()][0];
    expect(minutesLong(event)).toBe(180);
    expect(event.summary).toContain("2 cleaners");
  });
});
