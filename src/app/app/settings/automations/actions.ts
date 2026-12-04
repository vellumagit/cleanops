"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getActionContext } from "@/lib/actions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { NOTIFICATION_EVENTS } from "@/lib/notification-preferences";
import { updateAutomationSettings } from "@/lib/automation-settings-write";
import { pageKeys } from "./automation-pages";

export type AutomationKey =
  | "auto_invoice_on_job_complete"
  | "booking_confirmation_email"
  | "booking_rescheduled_email"
  | "booking_reminder_client_email"
  | "invoice_paid_receipt"
  | "invoice_overdue_reminder"
  | "review_submitted_notify"
  | "booking_assignment_notify"
  | "unassigned_booking_alert"
  | "low_review_alert"
  | "stripe_payout_alert"
  | "weekly_ops_digest"
  | "monthly_ops_digest"
  | "employee_daily_schedule"
  | "employee_weekly_schedule"
  | "overtime_warning"
  | "pto_status_notify"
  | "payroll_paid_receipt"
  | "training_assigned_notify"
  | "certification_expiry_reminder"
  | "auto_expire_stale_estimates"
  | "auto_booking_on_estimate_approval"
  | "stale_estimate_alert"
  | "job_starting_soon_push"
  | "auto_void_overdue_invoices"
  | "auto_complete_past_bookings"
  | "auto_archive_old_records"
  | "auto_recurring_invoices"
  // Morning heads-up listing yesterday's jobs + today's scheduled invoice
  // sends — the review window companion to Settings → Invoicing auto-send.
  | "invoice_review_digest"
  // Nudges an employee still clocked in past their job's end, then caps the
  // shift at +2h and alerts management. Guards against forgotten clock-outs.
  | "shift_clock_out_reminder"
  // The other end of the same shift: a job whose start passed with nobody
  // clocked in (crew nudge), and one whose whole window passed in silence
  // (office alert, before auto-complete bills it).
  | "job_not_started_nudge"
  | "no_clock_in_alert"
  | "shift_confirm_reminder"
  | "booking_cancelled_email"
  | "rebooking_prompt_email"
  | "estimate_followup_email"
  // Review requests — default ON (revenue-positive; owners opt out not in)
  | "review_request_after_completion"
  // Google review ask (separate track from internal review).
  // Fires 48h after a client's FIRST completed booking, reminder at
  // 1 week, then monthly
  // reminders while the client's gbp_review_state is "pending", capped
  // by organizations.gbp_review_max_reminders.
  | "gbp_review_request"
  // SMS automations (Twilio) — all default OFF; requires TWILIO_ENABLED=true
  // and A2P 10DLC registration before messages actually send. When
  // TWILIO_ENABLED is false the code path is exercised but messages are
  // only logged (skipped_disabled), so enabling these toggles is safe to
  // do before Twilio is live.
  | "booking_confirmation_sms"
  | "booking_reminder_client_sms"
  // The visit's own day, about two hours before (src/lib/same-day-text.ts).
  | "same_day_reminder_sms"
  | "booking_assignment_sms"
  | "booking_rescheduled_sms"
  | "booking_cancelled_sms"
  // Feed
  // Feed FEATURE visibility — when off (default), the /app/feed and
  // /field/feed routes 404 and the sidebar links are hidden. system_
  // feed_events only matters when this is on.
  | "feed_visible"
  // Scheduling: when ON, every team job (2+ cleaners working together)
  // automatically shows each cleaner their share of the hours (duration ÷
  // crew) in the field app — no per-booking checkbox needed. Default OFF.
  | "divide_crew_hours"
  // What a client can see in their portal: the photos the crew added to
  // their own visits (src/lib/job-photos.ts). A feature switch, not a
  // message; off until the owner turns it on.
  | "client_job_photos"
  // Print the date and time onto each job photo as it is added
  // (src/lib/stamp-photo.ts). A feature switch; off until turned on.
  | "stamp_job_photos"
  // Cleaners get a Supplies screen and can change an item's count from
  // their phone (src/app/field/supplies). A feature switch; off until on.
  | "cleaners_update_supplies"
  | "product_changelog_email"
  // Website lead alerts (src/lib/lead-alerts.ts). Email is on unless turned
  // off and ignores the master switch; the text is opt-in like every SMS.
  | "lead_alert_email"
  | "lead_alert_sms";

/**
 * Runtime allowlist derived from the AutomationKey union. Keeps the type
 * and the validation in lockstep — add a key to the type above and it
 * automatically becomes valid here. A form submission with an unknown key
 * is silently dropped rather than writing an orphaned entry into the JSON
 * blob that would silently shadow any future key with the same name.
 */
const VALID_AUTOMATION_KEYS = new Set<AutomationKey>([
  "auto_invoice_on_job_complete",
  "booking_confirmation_email",
  "booking_rescheduled_email",
  "booking_reminder_client_email",
  "invoice_paid_receipt",
  "invoice_overdue_reminder",
  "review_submitted_notify",
  "booking_assignment_notify",
  "unassigned_booking_alert",
  "low_review_alert",
  "stripe_payout_alert",
  "weekly_ops_digest",
  "monthly_ops_digest",
  "employee_daily_schedule",
  "employee_weekly_schedule",
  "overtime_warning",
  "pto_status_notify",
  "payroll_paid_receipt",
  "training_assigned_notify",
  "certification_expiry_reminder",
  "auto_expire_stale_estimates",
  "auto_booking_on_estimate_approval",
  "stale_estimate_alert",
  "job_starting_soon_push",
  "auto_void_overdue_invoices",
  "auto_complete_past_bookings",
  "auto_archive_old_records",
  "auto_recurring_invoices",
  "invoice_review_digest",
  "shift_clock_out_reminder",
  "job_not_started_nudge",
  "no_clock_in_alert",
  "shift_confirm_reminder",
  "booking_cancelled_email",
  "rebooking_prompt_email",
  "estimate_followup_email",
  "review_request_after_completion",
  "gbp_review_request",
  "booking_confirmation_sms",
  "booking_reminder_client_sms",
  "same_day_reminder_sms",
  "booking_assignment_sms",
  "booking_rescheduled_sms",
  "booking_cancelled_sms",
  "feed_visible",
  "divide_crew_hours",
  "client_job_photos",
  "stamp_job_photos",
  "cleaners_update_supplies",
  "product_changelog_email",
  "lead_alert_email",
  "lead_alert_sms",
]);

/**
 * One-click starting bundles. Each preset writes `enabled: true` for its keys
 * (merging over whatever's already set — it never turns anything OFF) and
 * flips the master switch on. Opt-in is preserved: the owner clicked the
 * bundle, that's the opt-in.
 *
 * Key sets live SERVER-SIDE so a crafted POST can't enable arbitrary keys —
 * the form only submits a preset name.
 */
const PRESET_ESSENTIALS: AutomationKey[] = [
  "booking_confirmation_email",
  "booking_rescheduled_email",
  "booking_cancelled_email",
  "booking_reminder_client_email",
  "booking_assignment_notify",
  "auto_invoice_on_job_complete",
  "invoice_overdue_reminder",
  "invoice_paid_receipt",
];

const PRESET_FULL_SERVICE: AutomationKey[] = [
  ...PRESET_ESSENTIALS,
  "estimate_followup_email",
  "review_request_after_completion",
  "gbp_review_request",
  "rebooking_prompt_email",
  "weekly_ops_digest",
  "monthly_ops_digest",
  "employee_daily_schedule",
  "employee_weekly_schedule",
  "auto_complete_past_bookings",
  "unassigned_booking_alert",
];

const PRESETS: Record<string, AutomationKey[]> = {
  essentials: PRESET_ESSENTIALS,
  full_service: PRESET_FULL_SERVICE,
  // Each automation page's "Turn all of these on": exactly the switches on
  // that page (automation-pages.ts), nothing from another page. Clients and
  // Done for you have no such button on purpose (see AutomationPage.bundle).
  page_crew: pageKeys("crew"),
  page_office: pageKeys("office"),
  // "custom" = enable the master switch only; the owner picks below.
  custom: [],
};

export async function applyAutomationPresetAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const presetName = String(formData.get("preset") ?? "");
  const keys = PRESETS[presetName];
  if (!keys) {
    console.warn(`[automations] unknown preset rejected: "${presetName}"`);
    return;
  }

  // Spread each entry, as the single switch does: a preset turns things on,
  // it doesn't reset their thresholds or cadence.
  const saved = await updateAutomationSettings(
    membership.organization_id,
    (current) => {
      const merged = { ...current };
      for (const key of keys) merged[key] = { ...(current[key] ?? {}), enabled: true };
      return merged;
    },
    { automations_enabled: true },
  );
  if (!saved.ok) console.error("[automations] preset not saved:", saved.error);

  revalidatePath("/app/settings", "layout");
  revalidatePath("/app", "layout");
}

// The old routing-mode switch ("all clients" vs "per client") is retired —
// the page now always shows two flows (client / internal) with one rule set:
// org toggles gate the message type, the house default + per-client settings
// gate delivery. Orgs that used per-client mode were grandfathered by
// migration (client keys on, house default "none") so behavior is unchanged.
// organizations.automation_mode still exists as a dead column.

/**
 * Lightweight per-client notification save for the per-client manager rows
 * (the full client form has its own path). Org-scoped; whitelists every value
 * so a crafted POST can't write arbitrary JSON.
 */
export async function setClientNotificationPrefsAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const clientId = String(formData.get("client_id") ?? "");
  const preference = String(formData.get("contact_preference") ?? "inherit");
  if (!clientId) return;
  if (!["inherit", "custom", "do_not_contact"].includes(preference)) return;

  const overrides: Record<string, unknown> = {};
  const channels = ["off", "email", "sms", "both", "inherit"];
  for (const cat of ["booking", "billing", "growth"] as const) {
    const v = String(formData.get(`override_${cat}`) ?? "");
    if (channels.includes(v)) overrides[cat] = v;
  }

  // Advanced per-message mutes (JSON array of event ids) + disclosure flag,
  // both whitelisted server-side.
  const VALID_EVENTS = new Set<string>(NOTIFICATION_EVENTS.map((e) => e.id));
  try {
    const rawMuted = JSON.parse(String(formData.get("muted_events") ?? "[]"));
    if (Array.isArray(rawMuted)) {
      const muted = rawMuted.filter(
        (e): e is string => typeof e === "string" && VALID_EVENTS.has(e),
      );
      if (muted.length > 0) overrides.muted_events = muted;
    }
  } catch {
    // malformed JSON → no mutes
  }
  if (String(formData.get("advanced") ?? "") === "true") {
    overrides.advanced = true;
  }

  const admin = createSupabaseAdminClient();
  await admin
    .from("clients")
    .update({
      contact_preference: preference,
      contact_overrides: overrides,
    } as never)
    .eq("id", clientId)
    .eq("organization_id", membership.organization_id);

  revalidatePath("/app/settings", "layout");
  revalidatePath(`/app/clients/${clientId}`, "page");
  revalidatePath("/app/clients", "page");
}

/**
 * Master switch. When off, NO automation fires for the org regardless of the
 * per-key toggles — the single "stop everything" control. New orgs start off.
 */
export async function toggleAutomationsMasterAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const enabled = formData.get("enabled") === "true";

  const admin = createSupabaseAdminClient();
  await admin
    .from("organizations")
    .update({ automations_enabled: enabled } as never)
    .eq("id", membership.organization_id);

  revalidatePath("/app/settings", "layout");
  revalidatePath("/app", "layout");
}

/**
 * Quiet mode (lib/quiet-mode.ts): nothing is sent for this company at all,
 * whatever else is switched on. Owner and admin only, like the master switch.
 */
export async function setQuietModeAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const quiet = formData.get("quiet") === "true";

  const admin = createSupabaseAdminClient();
  const { error } = (await admin
    .from("organizations")
    .update({ quiet_mode: quiet } as never)
    .eq("id", membership.organization_id)) as unknown as { error: { message: string } | null };
  if (error) {
    console.error("[quiet-mode] could not save:", error.message);
    throw new Error("Quiet mode could not be saved. Try again.");
  }

  revalidatePath("/app/settings", "layout");
  revalidatePath("/app", "layout");
}

/**
 * Set the org's house default for automated client messages. Clients on
 * contact_preference='inherit' (the default) follow this; per-client settings
 * override it. Setting this to 'none' is the "silence everyone, then switch on
 * the few I want" flow.
 */
export async function setOrgContactDefaultAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const value = String(formData.get("default_contact_preference") ?? "");
  if (!["email", "sms", "both", "none"].includes(value)) {
    console.warn(`[automations] invalid contact default rejected: "${value}"`);
    return;
  }

  const admin = createSupabaseAdminClient();
  await admin
    .from("organizations")
    .update({ default_contact_preference: value } as never)
    .eq("id", membership.organization_id);

  revalidatePath("/app/settings", "layout");
}

export async function toggleAutomationAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const rawKey = String(formData.get("key") ?? "");
  if (!VALID_AUTOMATION_KEYS.has(rawKey as AutomationKey)) {
    console.warn(`[automations] unknown key rejected: "${rawKey}"`);
    return;
  }
  const key = rawKey as AutomationKey;
  const enabled = formData.get("enabled") === "true";

  // Spread the EXISTING entry, don't replace it. Some automations store
  // numeric config beside `enabled` (shift_clock_out_reminder's thresholds);
  // `{ enabled }` alone would silently reset those every time the switch
  // was flipped. And merge onto what is there NOW (updateAutomationSettings),
  // or a second switch flipped at the same moment is undone.
  const saved = await updateAutomationSettings(membership.organization_id, (current) => ({
    ...current,
    [key]: { ...(current[key] ?? {}), enabled },
  }));
  if (!saved.ok) {
    console.error(`[automations] ${key} not saved:`, saved.error);
    return;
  }

  // Flipping "divide crew hours" changes the length of every existing team
  // booking's calendar events — reshape them now (both directions) so existing
  // jobs aren't left stale. Background via after() so the toggle responds fast.
  if (key === "divide_crew_hours") {
    const orgId = membership.organization_id;
    after(async () => {
      try {
        const { resyncCrewDivisionForOrg } = await import(
          "@/lib/google-calendar"
        );
        await resyncCrewDivisionForOrg(orgId);
      } catch (err) {
        console.error("[automations] divide_crew_hours resync failed:", err);
      }
    });
  }

  revalidatePath("/app/settings", "layout");
}

/**
 * Set the forgotten-clock-out thresholds for this org.
 *
 * Both live beside `enabled` in automation_settings.shift_clock_out_reminder
 * rather than in their own columns — they are configuration for one
 * automation, and keeping them together is what lets the cron read the
 * toggle and its settings in the same row it already fetches.
 *
 * Values are snapped to 5-minute steps and clamped by
 * resolveClockOutThresholds, so a hand-crafted form post can't disable the
 * guard by asking for a 30-day grace period.
 */
export async function updateClockOutThresholdsAction(
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) {
    return { ok: false, error: "You don't have permission to change this." };
  }

  const { resolveClockOutThresholds } = await import("@/lib/shift-overrun");
  const requested = resolveClockOutThresholds({
    shift_clock_out_reminder: {
      grace_minutes: Number(formData.get("grace_minutes")),
      reminder_interval_minutes: Number(
        formData.get("reminder_interval_minutes"),
      ),
    },
  });

  const saved = await updateAutomationSettings(membership.organization_id, (current) => ({
    ...current,
    shift_clock_out_reminder: {
      ...(current["shift_clock_out_reminder"] ?? {}),
      grace_minutes: requested.graceMinutes,
      reminder_interval_minutes: requested.reminderIntervalMinutes,
    },
  }));
  if (!saved.ok) return { ok: false, error: saved.error };

  revalidatePath("/app/settings", "layout");
  return { ok: true };
}

/**
 * When the same-day reminder text goes out (src/lib/same-day-text.ts). Kept
 * beside `enabled` in automation_settings.same_day_reminder_sms, like the
 * clock-out thresholds above. Anything that isn't one of the offered choices
 * falls back to the default, so a crafted post can't text people at 3 AM.
 */
export async function updateSameDayTextAction(
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) {
    return { ok: false, error: "You don't have permission to change this." };
  }

  const { resolveSameDayTextSettings, SAME_DAY_TEXT_KEY } = await import("@/lib/same-day-text");
  const requested = resolveSameDayTextSettings({
    [SAME_DAY_TEXT_KEY]: {
      lead_minutes: Number(formData.get("lead_minutes")),
      quiet_until_hour: Number(formData.get("quiet_until_hour")),
    },
  });

  const saved = await updateAutomationSettings(membership.organization_id, (current) => ({
    ...current,
    [SAME_DAY_TEXT_KEY]: {
      ...(current[SAME_DAY_TEXT_KEY] ?? {}),
      lead_minutes: requested.leadMinutes,
      quiet_until_hour: requested.quietUntilHour,
    },
  }));
  if (!saved.ok) return { ok: false, error: saved.error };

  revalidatePath("/app/settings", "layout");
  return { ok: true };
}

/**
 * Cadence knobs living beside the toggles they configure, in the same
 * automation_settings entry (precedent: clock-out thresholds). One action,
 * per-key validation — see lib/review-cadence.ts. Absent = legacy gap.
 */
export async function setAutomationFrequencyAction(formData: FormData) {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) return;

  const { isReviewAskFrequency, isRebookingFrequency } = await import(
    "@/lib/review-cadence"
  );
  const key = String(formData.get("key") ?? "");
  const raw = String(formData.get("frequency") ?? "");
  const valid =
    (key === "review_request_after_completion" && isReviewAskFrequency(raw)) ||
    (key === "rebooking_prompt_email" && isRebookingFrequency(raw));
  if (!valid) return;

  const saved = await updateAutomationSettings(membership.organization_id, (current) => ({
    ...current,
    [key]: {
      ...(current[key] ?? {}),
      frequency: raw,
    },
  }));
  if (!saved.ok) console.error(`[automations] ${key} frequency not saved:`, saved.error);

  revalidatePath("/app/settings", "layout");
}

export type GoogleReviewUrlState = { ok?: boolean; error?: string };

/**
 * The company's Google review link, saved beside the Google review request
 * that needs it (Settings → Automations → Messages to clients). It lived on
 * Settings → Branding until 2026-12-02. Empty clears it; anything else must
 * be an https link, as Google Business Profile gives it.
 */
export async function saveGoogleReviewUrlAction(
  _prev: GoogleReviewUrlState,
  formData: FormData,
): Promise<GoogleReviewUrlState> {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) {
    return { error: "You don't have permission." };
  }
  const url = String(formData.get("google_review_url") ?? "").trim();
  if (url && !/^https:\/\/\S+$/i.test(url)) {
    return { error: "Paste the full link starting with https://, straight from Google Business Profile." };
  }
  const { data: saved, error } = (await createSupabaseAdminClient()
    .from("organizations")
    .update({ google_review_url: url || null } as never)
    .eq("id", membership.organization_id)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
  if (error) return { error: error.message };
  if (!saved?.length) return { error: "The link wasn't saved. Reload the page and try again." };
  revalidatePath("/app/settings", "layout");
  return { ok: true };
}
