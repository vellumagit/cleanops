import "server-only";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import { resolveClientNotify } from "@/lib/notification-gate";
import type { OrgContactDefault } from "@/lib/notification-preferences";
import { isValidIanaTz } from "@/lib/org-timezone";
import { FALLBACK_TZ } from "@/lib/format";
import {
  MAX_LEAD_MINUTES,
  SAME_DAY_TEXT_KEY,
  resolveSameDayTextSettings,
  sameDayTextDecision,
  type SameDayTextSettings,
} from "@/lib/same-day-text";
import { admin } from "./shared";

type Visit = {
  id: string;
  organization_id: string;
  client_id: string | null;
  scheduled_at: string;
  created_at: string;
  same_day_text_for: string | null;
  client: { phone: string | null; archived_at: string | null } | null;
};

type Org = {
  id: string;
  name: string | null;
  timezone: string | null;
  automations_enabled: boolean | null;
  sms_enabled: boolean | null;
  automation_settings: Record<string, { enabled?: boolean } | undefined> | null;
};

type TextingOrg = { name: string; tz: string; settings: SameDayTextSettings };

/**
 * Text clients whose clean is later today. Runs every 15 minutes.
 *
 * The rules for WHEN are in src/lib/same-day-text.ts. WHO is the same as
 * every client text: the company's switch, the client's own booking setting
 * (and the per-message mute), and their opt-in, which sendOrgSms checks.
 *
 * At most once per visit per start time. The visit is stamped BEFORE the
 * text is sent, and the stamp is not taken back if sending fails: a missed
 * same-day text costs little (the day-before reminder went out), while a
 * timed-out send that actually went through would text the client twice.
 */
export async function sendSameDayTexts(): Promise<{
  considered: number;
  sent: number;
  skipped: number;
}> {
  const db = admin();
  const nowMs = Date.now();

  // Companies first: most have this off, and only theirs are worth reading.
  const orgs = await textingOrgs();
  if (orgs.size === 0) return { considered: 0, sent: 0, skipped: 0 };

  const { sendOrgSms } = await import("@/lib/sms");
  const { composeSameDayReminderSms } = await import("@/lib/twilio");

  const { data, error } = (await db
    .from("bookings")
    .select(
      "id, organization_id, client_id, scheduled_at, created_at, same_day_text_for, client:clients ( phone, archived_at )" as never,
    )
    .in("organization_id", [...orgs.keys()])
    // Confirmed only, like the day-before reminder: a pending visit's time is
    // a placeholder, and one already started needs no heads-up.
    .eq("status", "confirmed")
    .is("archived_at", null)
    .gt("scheduled_at", new Date(nowMs).toISOString())
    .lte("scheduled_at", new Date(nowMs + MAX_LEAD_MINUTES * 60_000).toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(1000)) as unknown as { data: Visit[] | null; error: { message: string } | null };
  if (error) throw new Error(`[same-day-texts] ${error.message}`);

  const visits = data ?? [];
  let sent = 0;
  let skipped = 0;
  const orgDefaultCache = new Map<string, OrgContactDefault>();
  // Two visits for one client at the same time (two crews, two services) are
  // one clean as far as the client is concerned.
  const texted = new Set<string>();

  for (const v of visits) {
    try {
      const org = orgs.get(v.organization_id);
      const phone = v.client?.phone?.trim();
      const startMs = Date.parse(v.scheduled_at);
      const handled =
        v.same_day_text_for != null && Date.parse(v.same_day_text_for) === startMs;
      if (!org || !phone || v.client?.archived_at || handled) {
        skipped += 1;
        continue;
      }
      const due = sameDayTextDecision({
        startMs,
        createdMs: Date.parse(v.created_at),
        nowMs,
        tz: org.tz,
        settings: org.settings,
      });
      if (due !== "send") {
        skipped += 1;
        continue;
      }
      const decision = await resolveClientNotify(db, {
        organizationId: v.organization_id,
        clientId: v.client_id,
        category: "booking",
        event: "same_day_reminder",
        orgDefaultCache,
      });
      if (!decision.sms) {
        skipped += 1;
        continue;
      }

      // Claim it. Matching on the time as well as the stamp means a visit
      // moved since it was read is left for the next run.
      const { data: claimed, error: claimErr } = (await db
        .from("bookings")
        .update({ same_day_text_for: v.scheduled_at } as never)
        .eq("id", v.id)
        .eq("status", "confirmed")
        .eq("scheduled_at", v.scheduled_at)
        .or(`same_day_text_for.is.null,same_day_text_for.neq."${v.scheduled_at}"`)
        .select("id")) as unknown as {
        data: Array<{ id: string }> | null;
        error: { message: string } | null;
      };
      if (claimErr) throw new Error(claimErr.message);
      if (!claimed || claimed.length === 0) {
        skipped += 1;
        continue;
      }

      const once = `${v.client_id}:${startMs}`;
      if (
        texted.has(once) ||
        (await justToldOfMove(v.organization_id, phone, org.settings, nowMs))
      ) {
        skipped += 1;
        continue;
      }
      const res = await sendOrgSms(v.organization_id, {
        to: phone,
        body: composeSameDayReminderSms({
          orgName: org.name,
          scheduledAt: v.scheduled_at,
          tz: org.tz,
        }),
        automationKey: SAME_DAY_TEXT_KEY,
      });
      if (res.ok && res.status === "sent") {
        texted.add(once);
        sent += 1;
      } else {
        skipped += 1;
      }
    } catch (err) {
      skipped += 1;
      console.error(`[same-day-texts] visit ${v.id} failed, continuing:`, err);
    }
  }

  return { considered: visits.length, sent, skipped };
}

/** The companies that have this text switched on and can send it. */
async function textingOrgs(): Promise<Map<string, TextingOrg>> {
  const { data, error } = (await admin()
    .from("organizations")
    .select("id, name, timezone, automations_enabled, sms_enabled, automation_settings")
    .eq("sms_enabled" as never, true as never)
    .eq("automations_enabled" as never, true as never)
    .limit(1000)) as unknown as { data: Org[] | null; error: { message: string } | null };
  if (error) throw new Error(`[same-day-texts] ${error.message}`);

  const out = new Map<string, TextingOrg>();
  for (const o of data ?? []) {
    if (!o.name) continue;
    if (!resolveAutomationEnabled(o.automation_settings, SAME_DAY_TEXT_KEY)) continue;
    out.set(o.id, {
      name: o.name,
      tz: o.timezone && isValidIanaTz(o.timezone) ? o.timezone : FALLBACK_TZ,
      settings: resolveSameDayTextSettings(o.automation_settings),
    });
  }
  return out;
}

/**
 * A visit moved to later today has just been announced by its own text.
 * Saying the new time again minutes later is noise.
 */
async function justToldOfMove(
  orgId: string,
  phone: string,
  settings: SameDayTextSettings,
  nowMs: number,
): Promise<boolean> {
  const since = new Date(nowMs - settings.leadMinutes * 60_000).toISOString();
  const { data, error } = (await admin()
    .from("sms_messages" as never)
    .select("id")
    .eq("organization_id" as never, orgId as never)
    .eq("to_number" as never, phone as never)
    .eq("automation_key" as never, "booking_rescheduled_sms" as never)
    .eq("status" as never, "sent" as never)
    .gte("created_at" as never, since as never)
    .limit(1)) as unknown as {
    data: Array<{ id: string }> | null;
    error: { message: string } | null;
  };
  // Only ever saves a repeat, so an unreadable ledger doesn't hold the text.
  if (error) console.error("[same-day-texts] ledger read failed:", error.message);
  return (data?.length ?? 0) > 0;
}
