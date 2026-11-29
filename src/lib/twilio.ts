/**
 * Twilio SMS scaffolding (Phase 11).
 *
 * Sollos 3 uses Twilio for outbound-only SMS to freelance cleaners when an
 * admin broadcasts a shift to the bench. DISABLED by default — flip
 * `TWILIO_ENABLED=true` in the environment once A2P 10DLC registration is
 * approved and you're ready to spend money on messages.
 *
 * Behavior:
 *   - `isTwilioEnabled()` — feature flag; the offer flow branches on this
 *   - `sendSms(to, body)` — when disabled, logs the message and returns
 *     `{ ok: true, sid: null, status: 'skipped_disabled' }` so the caller
 *     can still create a dispatch row and exercise the full UI. When
 *     enabled, calls Twilio's Messages API via raw fetch (no SDK required).
 *
 * Cost profile (US, Twilio list prices as of 2026):
 *   - Outbound SMS: ~$0.0079 per segment
 *   - Phone number: ~$1.15 / month
 *   - A2P 10DLC campaign: ~$10 / month + ~$44 one-time brand + campaign
 *   - First-month baseline: ~$55. Per-offer cost at 15 recipients: ~$0.12.
 *
 * Enabling checklist:
 *   1. Sign up at https://www.twilio.com and buy a US long code.
 *   2. Register A2P 10DLC brand + campaign (Twilio walks you through it;
 *      allow 1-3 business days for approval).
 *   3. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER in
 *      your Vercel env vars (and .env.local for dev).
 *   4. Set TWILIO_ENABLED=true.
 *   5. Redeploy.
 */

import "server-only";
import { isE164, normalizePhone } from "@/lib/phone";
import { maskPhone } from "@/lib/log-redact";

export type SmsSendResult =
  | { ok: true; sid: string | null; status: "sent" | "skipped_disabled"; segments: number }
  | { ok: false; error: string };

export function isTwilioEnabled(): boolean {
  return process.env.TWILIO_ENABLED === "true";
}

/**
 * Estimate how many SMS segments a body will cost — this is the billable unit,
 * not the message. GSM-7 fits 160 chars in one segment (153/segment when
 * concatenated); any non-GSM character forces UCS-2 (70 / 67). Approximate but
 * matches Twilio's own accounting closely enough for allotment/overage counting.
 */
export function smsSegments(body: string): number {
  if (!body) return 1;
  // GSM 03.38 basic + common extension set. Anything outside → UCS-2.
  const gsm =
    /^[A-Za-z0-9 \r\n@£$¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ!"#¤%&'()*+,\-./:;<=>?¡ÄÖÑÜ§¿äöñüà^{}\\\[~\]|€]*$/;
  const isGsm = gsm.test(body);
  const single = isGsm ? 160 : 70;
  const multi = isGsm ? 153 : 67;
  if (body.length <= single) return 1;
  return Math.ceil(body.length / multi);
}

/**
 * Send an outbound SMS.
 *
 * When `TWILIO_ENABLED !== "true"`, this function short-circuits: it logs
 * the rendered message to the server console and returns a success result
 * with `status: 'skipped_disabled'`. That lets the offer flow create real
 * `job_offer_dispatches` rows in dev without ever calling Twilio.
 */
export async function sendSms(
  to: string,
  body: string,
  /**
   * The sender number (E.164). Per-org callers pass the org's own provisioned
   * number so each business texts from its own line. Omitted → falls back to
   * the platform `TWILIO_FROM_NUMBER` (legacy / single-sender paths).
   */
  fromOverride?: string | null,
): Promise<SmsSendResult> {
  const segments = smsSegments(body);

  if (!isTwilioEnabled()) {
    // Never log the message body — it contains client name + address — nor the
    // full number. Length + segment count is enough for debugging.
    console.log(
      `[twilio:disabled] would send to ${maskPhone(to)} (${body.length} chars, ${segments} seg)`,
    );
    return { ok: true, sid: null, status: "skipped_disabled", segments };
  }

  // Re-normalise at the boundary. Numbers were normalised on the way in, but
  // rows saved before that logic existed (or by an import) can still hold a
  // malformed value — e.g. "+7802711971", a NA number whose "+" swallowed the
  // country code. Doing it here repairs legacy data at send time instead of
  // needing a migration, and is a no-op for already-clean numbers.
  to = normalizePhone(to);

  // Reject malformed numbers before hitting the Twilio API — a bad "To"
  // would return a 400 anyway, but this gives us a cleaner log message
  // and avoids burning an API call on obviously wrong input.
  if (!isE164(to)) {
    console.error(`[twilio] sendSms: ${maskPhone(to)} is not a valid E.164 number — skipping`);
    return { ok: false, error: `Invalid phone number (expected E.164 format): ${to}` };
  }

  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = fromOverride ?? process.env.TWILIO_FROM_NUMBER;

  if (!accountSid || !authToken || !from) {
    return {
      ok: false,
      error:
        "TWILIO_ENABLED=true but Twilio credentials or a sender number are not set",
    };
  }

  const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");

  const form = new URLSearchParams();
  form.set("To", to);
  form.set("From", from);
  form.set("Body", body);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });

    if (!res.ok) {
      const text = await res.text();
      return { ok: false, error: `Twilio ${res.status}: ${text.slice(0, 300)}` };
    }

    const json = (await res.json()) as { sid?: string };
    return { ok: true, sid: json.sid ?? null, status: "sent", segments };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Unknown Twilio error",
    };
  }
}

/**
 * Compose the standard offer SMS body.
 *
 * Target < 160 chars so it stays in a single SMS segment (1x cost).
 * Example: "Sollos 3: Coverage needed. Deep clean Tue Apr 14 2:00 PM, 3 hrs,
 * $180. 1247 Maple St. First to claim gets it: https://sollos.app/claim/abc"
 */
export function composeOfferSms(args: {
  serviceType: string;
  scheduledAt: string; // ISO
  durationMinutes: number;
  /** Flat pay for on-call recipients. Omit/null for roster subcontractors —
   *  they're paid from clocked hours at their own rate, so quoting the
   *  offer's flat amount to them would be a lie. */
  payCents?: number | null;
  addressShort: string;
  claimUrl: string;
  positionsNeeded?: number;
  /** "oncall" (default) = external on-call cleaner; "roster" = the org's own
   *  subcontractor. Roster texts are operational dispatch to your own crew
   *  (B2B, like composeBookingAssignmentSms) — no opt-out disclosure. */
  audience?: "oncall" | "roster";
  /** IANA org timezone — required for correct display time. On Vercel the
   *  server clock is UTC, so without this a 2 PM ET booking renders as
   *  6 PM in the SMS. Falls back to UTC if missing. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const duration =
    args.durationMinutes >= 60
      ? `${Math.round((args.durationMinutes / 60) * 10) / 10} hrs`
      : `${args.durationMinutes} min`;
  const service = args.serviceType.replace(/_/g, " ");
  const positions = args.positionsNeeded ?? 1;
  const cta =
    positions > 1
      ? `${positions} spots available — claim yours`
      : "First to claim gets it";
  if (args.audience === "roster") {
    // "Your usual rate" is spelled out so nobody shows up expecting a
    // premium that was never on offer.
    return `Sollos 3: Open shift. ${service} ${when}, ${duration}. ${args.addressShort}. Paid at your usual rate. ${cta}: ${args.claimUrl}`;
  }
  const dollars = `$${((args.payCents ?? 0) / 100).toFixed(0)}`;
  // Bench/freelancer recipients aren't employees of the org sending the
  // SMS — they're independent contractors getting a transactional offer.
  // A2P 10DLC carriers can throttle or suspend the campaign without the
  // opt-out disclosure on initial-contact messages. Acceptable cost: this
  // may push the body into a 2nd segment for some templates.
  return `Sollos 3: Coverage needed. ${service} ${when}, ${duration}, ${dollars}. ${args.addressShort}. ${cta}: ${args.claimUrl} Reply STOP to opt out.`;
}

/**
 * SMS to an employee when a booking is assigned to them. Target <160
 * chars (1 segment). The org name is prepended so the employee knows
 * which company the job is from when they work for multiple.
 *
 * "{Org}: New job. Deep clean for Smith Fri Apr 24 2:00 PM. 1247 Maple St."
 */
export function composeBookingAssignmentSms(args: {
  orgName: string;
  serviceType: string;
  clientName: string;
  scheduledAt: string;
  address: string | null;
  /** IANA org timezone. Without it the server (UTC) tz leaks in. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const service = args.serviceType.replace(/_/g, " ");
  const addressPart = args.address ? ` ${args.address}` : "";
  // Employee SMS is B2B (operational dispatch to your own crew) and
  // exempt from the TCPA opt-out disclosure that consumer SMS requires.
  return `${args.orgName}: New job. ${service} for ${args.clientName} ${when}.${addressPart}`;
}

/**
 * SMS to a client when their booking is first created / confirmed.
 * Stays < 160 chars in the common case (1 SMS segment = minimal cost).
 *
 * "Velluma: Your Deep clean is confirmed for Fri Apr 24 2:00 PM.
 * Questions? (555) 123-4567"
 */
export function composeBookingConfirmationSms(args: {
  orgName: string;
  serviceType: string;
  scheduledAt: string;
  contactPhone?: string | null;
  /** IANA org timezone. Without it the server (UTC) tz leaks in and
   *  clients see times offset by their org's UTC offset. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const cta = args.contactPhone
    ? ` Questions? ${args.contactPhone}`
    : "";
  // Use "cleaning" rather than the raw service-type slug (e.g. "standard"),
  // which reads awkwardly on its own.
  // TCPA / A2P 10DLC: client-facing marketing & transactional SMS
  // requires opt-out disclosure on initial-contact messages. Twilio's
  // Advanced Opt-Out auto-handles STOP keywords; the text reminder
  // here is still required for carrier review.
  return `${args.orgName}: Your cleaning is confirmed for ${when}.${cta} Reply STOP to opt out.`;
}

/**
 * Booking RESCHEDULED — tells the client the new time. Sent INSTEAD of the
 * rescheduled email when the client has opted in to SMS (channel preference,
 * not duplicate notices — see sendBookingRescheduled).
 *
 * "Svit Company: Your cleaning has been moved to Fri Apr 24, 2:00 PM.
 *  Questions? (555) 123-4567 Reply STOP to opt out."
 */
export function composeBookingRescheduledSms(args: {
  orgName: string;
  scheduledAt: string;
  contactPhone?: string | null;
  /** IANA org timezone — without it the server's UTC clock leaks into the time. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const cta = args.contactPhone ? ` Questions? ${args.contactPhone}` : "";
  return `${args.orgName}: Your cleaning has been moved to ${when}.${cta} Reply STOP to opt out.`;
}

/**
 * Booking CANCELLED — tells the client their visit is off. Sent INSTEAD of the
 * cancellation email when the client has opted in to SMS.
 */
export function composeBookingCancelledSms(args: {
  orgName: string;
  scheduledAt: string;
  contactPhone?: string | null;
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const cta = args.contactPhone ? ` Questions? ${args.contactPhone}` : "";
  return `${args.orgName}: Your cleaning on ${when} has been cancelled.${cta} Reply STOP to opt out.`;
}

/**
 * 24-hour heads-up SMS to a client before their booking. Keep it
 * short + warm — unlike a job assignment, the client didn't opt into
 * noisy texting.
 *
 * "Velluma: Reminder — your Deep clean is Fri Apr 24 2:00 PM.
 * Questions? (555) 123-4567"
 */
export function composeBookingReminderSms(args: {
  orgName: string;
  serviceType: string;
  scheduledAt: string;
  contactPhone?: string | null;
  /** IANA org timezone. Without it the server (UTC) tz leaks in. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const cta = args.contactPhone
    ? ` Questions? ${args.contactPhone}`
    : "";
  // "cleaning" rather than the raw service-type slug (see composeBookingConfirmationSms).
  // TCPA / A2P 10DLC opt-out disclosure (see composeBookingConfirmationSms).
  return `${args.orgName}: Reminder — your cleaning is ${when}.${cta} Reply STOP to opt out.`;
}

/**
 * A couple of hours before the visit: "Hi, this is Velluma checking in. Your
 * clean is scheduled for 10:00 AM today. See you then!" Kept to plain
 * characters so it costs one text segment, not two: newer runtimes put a
 * narrow no-break space before AM/PM, which alone would double the price.
 */
export function composeSameDayReminderSms(args: {
  orgName: string;
  scheduledAt: string;
  /** IANA org timezone. Without it the server (UTC) tz leaks in. */
  tz: string;
}): string {
  const time = new Date(args.scheduledAt)
    .toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      timeZone: args.tz,
    })
    .replace(/\s/g, " ");
  // TCPA / A2P 10DLC opt-out disclosure (see composeBookingConfirmationSms).
  return `Hi, this is ${args.orgName} checking in. Your clean is scheduled for ${time} today. See you then! Reply STOP to opt out.`;
}

/**
 * Confirmation SMS to a freelancer right after they claim a shift — gives them
 * the essentials in their texts (not just the ephemeral claim page) plus a link
 * back to the full details (address, map, client phone). B2B/transactional
 * (independent contractor responding to their own action), so no opt-out line.
 */
export function composeShiftClaimedConfirmationSms(args: {
  orgName: string;
  serviceType: string;
  scheduledAt: string;
  clientName: string | null;
  claimUrl: string;
  /** IANA org timezone — without it the server (UTC) tz leaks into the time. */
  tz?: string;
}): string {
  const when = new Date(args.scheduledAt).toLocaleString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: args.tz,
  });
  const service = args.serviceType.replace(/_/g, " ");
  const client = args.clientName ? ` Client: ${args.clientName}.` : "";
  return `${args.orgName}: You're confirmed — ${service} ${when}.${client} Address & full details: ${args.claimUrl}`;
}

/**
 * Double opt-in REQUEST — the one-time consent ask sent to a client who gave
 * the business their number but hasn't confirmed texts. Includes the carrier-
 * required disclosures (business name, message frequency, rates, HELP/STOP).
 * The client grants consent by replying YES.
 */
export function composeSmsOptInRequest(args: { orgName: string }): string {
  return `${args.orgName}: Reply YES to get appointment reminders & updates by text. Msg freq varies. Msg & data rates may apply. Reply HELP for help, STOP to cancel.`;
}

/**
 * Sent back automatically when a client replies YES — confirms the
 * subscription with the standard rate + HELP/STOP disclosures.
 */
export function composeSmsOptInConfirmation(args: { orgName: string }): string {
  return `${args.orgName}: You're subscribed to appointment updates. Msg & data rates may apply. Reply HELP for help, STOP to cancel.`;
}

/**
 * Billing texts — transactional money messages, each carrying the hosted
 * invoice link (/i/<token>) so "view & pay" is one tap. Kept short: SMS
 * over 160 GSM chars splits into billed segments.
 */
export function composeInvoiceSms(args: {
  orgName: string;
  invoiceNumber: string;
  amountFormatted: string;
  publicUrl: string;
}): string {
  return `${args.orgName}: Invoice ${args.invoiceNumber} for ${args.amountFormatted} — view & pay: ${args.publicUrl} Reply STOP to opt out.`;
}

export function composeOverdueReminderSms(args: {
  orgName: string;
  invoiceNumber: string;
  /** What is still owed: the total, or the balance when part-paid. */
  amountFormatted: string;
  partPaid?: boolean;
  publicUrl: string;
}): string {
  const owed = args.partPaid ? `balance ${args.amountFormatted}` : args.amountFormatted;
  return `${args.orgName}: Reminder — invoice ${args.invoiceNumber} (${owed}) is past due. View & pay: ${args.publicUrl} Reply STOP to opt out.`;
}

export function composePaymentReceiptSms(args: {
  orgName: string;
  invoiceNumber: string;
  amountFormatted: string;
}): string {
  return `${args.orgName}: Payment received — ${args.amountFormatted} for invoice ${args.invoiceNumber}. Thank you! Reply STOP to opt out.`;
}
