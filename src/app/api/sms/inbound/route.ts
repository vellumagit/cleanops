/**
 * POST /api/sms/inbound — Twilio inbound-SMS webhook.
 *
 * Every org's provisioned number is configured with this route as its SmsUrl
 * (see lib/twilio-provision.ts). Until now the route didn't exist, so inbound
 * texts — including STOP — hit a 404. That left carrier opt-out compliance
 * resting entirely on Twilio's account-level Advanced Opt-Out toggle, and even
 * when that fired, our DB never learned about it: the app kept showing the
 * client as opted-in and would keep trying to text them.
 *
 * This handler:
 *   1. Verifies Twilio's request signature (HMAC-SHA1 over the URL + params).
 *   2. Resolves the org from the `To` number and the client from the `From`.
 *   3. Honors STOP / UNSUBSCRIBE / CANCEL … → flips clients.sms_opted_in false
 *      (the same flag every client send path gates on), and START/YES → true.
 *   4. Answers HELP with a support message.
 *   5. Replies with TwiML so the sender gets the mandatory opt-out/HELP
 *      confirmation.
 *   6. Anything else is a real reply: saved to sms_messages and sent to the
 *      office (lib/sms-inbound-reply.ts), with no text back. So is an
 *      opt-out that says more than STOP ("Cancel my Friday clean"), which
 *      still unsubscribes. YES and HELP count only on their own.
 *
 * Security: no auth session (Twilio is the caller), but the signature check
 * rejects anything not signed with our TWILIO_AUTH_TOKEN, so a stranger can't
 * forge opt-outs for other people's numbers.
 */

import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { enterFailClosed } from "@/lib/supabase/query-guard";
import { rateLimitByIp } from "@/lib/rate-limit-helpers";
import {
  classifyInboundSms,
  phoneKey,
  saysMoreThanKeyword,
  verifyTwilioSignature,
} from "@/lib/sms-inbound";
import { maskPhone } from "@/lib/log-redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** TwiML XML response with a single message (or empty when body is null). */
function twiml(message: string | null): NextResponse {
  const inner = message
    ? `<Message>${message
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")}</Message>`
    : "";
  return new NextResponse(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    status: 200,
    headers: { "Content-Type": "text/xml" },
  });
}

function appBaseUrl(): string {
  return (
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.APP_URL ??
    "https://sollos3.com"
  ).replace(/\/$/, "");
}

export async function POST(req: NextRequest) {
  // Generous IP cap — Twilio is the only legitimate caller; this just blunts
  // a flood against the endpoint.
  const limited = await rateLimitByIp(req, "sms-inbound", 600, 60_000);
  if (limited) return limited;

  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!authToken) {
    // Can't verify the signature without it — refuse rather than trust blindly.
    console.error("[sms/inbound] TWILIO_AUTH_TOKEN not set — cannot verify signature");
    return NextResponse.json({ error: "SMS not configured" }, { status: 503 });
  }

  const rawBody = await req.text();
  const params = new URLSearchParams(rawBody);

  const host = req.headers.get("host");
  const candidateUrls = [
    `${appBaseUrl()}/api/sms/inbound`,
    ...(host ? [`https://${host}/api/sms/inbound`] : []),
  ];

  if (
    !verifyTwilioSignature({
      candidateUrls,
      params,
      signature: req.headers.get("x-twilio-signature"),
      authToken,
    })
  ) {
    console.warn("[sms/inbound] signature verification failed");
    return NextResponse.json({ error: "Bad signature" }, { status: 403 });
  }
  enterFailClosed();

  const from = params.get("From");
  const to = params.get("To");
  const body = (params.get("Body") ?? "").trim();
  const firstWord = body.split(/\s+/)[0]?.toUpperCase() ?? ""; // for logging
  const intent = classifyInboundSms(body);
  const isStop = intent === "stop";
  const isStart = intent === "start";
  const isHelp = intent === "help";

  const admin = createSupabaseAdminClient();

  // Save a reply and put it in front of the office (lib/sms-inbound-reply.ts).
  // Never throws: Twilio always gets a 200, and a failure here is ours to
  // log, not the sender's to retry into.
  async function forwardToOffice(orgId: string, optedOut: boolean): Promise<void> {
    try {
      const { recordInboundReply } = await import("@/lib/sms-inbound-reply");
      const result = await recordInboundReply(admin, orgId, {
        to,
        from,
        body,
        messageSid: params.get("MessageSid") ?? params.get("SmsSid"),
        mediaCount: Number(params.get("NumMedia") ?? 0) || 0,
        optedOut,
      });
      console.log(
        `[sms/inbound] reply from ${maskPhone(from)} (${result.sender}) in org ${orgId}: ${result.duplicate ? "already seen" : `saved=${result.saved} emailed=${result.emailed}`}`,
      );
    } catch (err) {
      console.error(`[sms/inbound] reply from ${maskPhone(from)} not delivered to the office:`, err);
    }
  }

  // A real reply or question. Nothing is texted back.
  if (!isStop && !isStart && !isHelp) {
    try {
      const { data: org, error: orgErr } = (await admin
        .from("organizations")
        .select("id")
        .eq("sms_from_number" as never, to as never)
        .maybeSingle()) as unknown as {
        data: { id: string } | null;
        error: { message: string } | null;
      };
      if (orgErr) throw new Error(orgErr.message);
      if (!org) {
        console.warn(`[sms/inbound] reply to a number no company has: To=${maskPhone(to)}`);
        return twiml(null);
      }
      await forwardToOffice(org.id, false);
    } catch (err) {
      console.error(`[sms/inbound] reply from ${maskPhone(from)} not delivered to the office:`, err);
    }
    return twiml(null);
  }

  // Resolve the org from the number that was texted.
  const { data: orgRow } = (await admin
    .from("organizations")
    .select("id, name, contact_phone")
    .eq("sms_from_number" as never, to as never)
    .maybeSingle()) as unknown as {
    data: { id: string; name: string; contact_phone: string | null } | null;
  };

  if (!orgRow) {
    console.warn(`[sms/inbound] no org for To=${maskPhone(to)}; keyword=${firstWord}`);
    // Still answer HELP generically; can't map opt-out without an org.
    return isHelp
      ? twiml("For help, contact the business that messaged you. Reply STOP to unsubscribe.")
      : twiml(null);
  }

  if (isHelp) {
    const contact = orgRow.contact_phone ? ` at ${orgRow.contact_phone}` : "";
    return twiml(
      `${orgRow.name}: For help, contact us${contact}. Reply STOP to unsubscribe.`,
    );
  }

  // STOP / START — update every client in this org whose phone matches the
  // sender (normalized to the last 10 digits so stored-format differences
  // don't cause a miss).
  const fromKey = phoneKey(from);
  if (fromKey.length === 10) {
    // Every page, not PostgREST's first 1000 rows: an opt-out that misses
    // the client because they sorted late is an opt-out not recorded.
    const { allPages } = await import("@/lib/supabase/all-pages");
    type PhoneRow = { id: string; phone: string | null };
    const clients = await allPages<PhoneRow>(
      (lo, hi) =>
        admin
          .from("clients")
          .select("id, phone")
          .eq("organization_id", orgRow.id)
          .not("phone", "is", null)
          .order("id")
          .range(lo, hi) as unknown as PromiseLike<{
          data: PhoneRow[] | null;
          error: { message: string } | null;
        }>,
      "clients",
    );

    const matchIds = clients
      .filter((c) => phoneKey(c.phone) === fromKey)
      .map((c) => c.id);

    if (matchIds.length > 0) {
      const update = isStop
        ? { sms_opted_in: false, sms_opted_in_at: null, sms_opt_in_source: null }
        : {
            sms_opted_in: true,
            sms_opted_in_at: new Date().toISOString(),
            sms_opt_in_source: "sms_start_reply",
          };
      const { error } = await (admin
        .from("clients")
        .update(update as never)
        .in("id", matchIds) as unknown as Promise<{ error: { message: string } | null }>);
      if (error) {
        console.error(`[sms/inbound] opt-${isStop ? "out" : "in"} update failed:`, error.message);
      } else {
        console.log(
          `[sms/inbound] ${isStop ? "opted out" : "opted in"} ${matchIds.length} client(s) in org ${orgRow.id} (From=${maskPhone(from)})`,
        );
      }
    } else {
      console.warn(
        `[sms/inbound] ${firstWord} from ${maskPhone(from)} matched no client in org ${orgRow.id}`,
      );
    }

    // Also honor the opt-out for the SUBCONTRACTOR BENCH (freelancer_contacts).
    // The same phone may be a bench contact, and STOP must stop the shift-offer
    // broadcasts too — not just client messages. TCPA/CTIA applies to both.
    const benchRows = await allPages<PhoneRow>(
      (lo, hi) =>
        admin
          .from("freelancer_contacts")
          .select("id, phone")
          .eq("organization_id", orgRow.id)
          .order("id")
          .range(lo, hi) as unknown as PromiseLike<{
          data: PhoneRow[] | null;
          error: { message: string } | null;
        }>,
      "freelancer_contacts",
    );
    const benchIds = benchRows
      .filter((c) => phoneKey(c.phone) === fromKey)
      .map((c) => c.id);
    if (benchIds.length > 0) {
      const { error: benchErr } = await (admin
        .from("freelancer_contacts")
        .update({
          sms_opted_out_at: isStop ? new Date().toISOString() : null,
        } as never)
        .in("id", benchIds) as unknown as Promise<{
        error: { message: string } | null;
      }>);
      if (benchErr) {
        console.error(
          `[sms/inbound] bench opt-${isStop ? "out" : "in"} update failed:`,
          benchErr.message,
        );
      }
    }
  }

  // And for anyone outside the company getting supply alerts on this
  // number (lib/stock-alerts.ts): STOP stops them; YES or START is their yes.
  try {
    const { stockContactsReplied } = await import("@/lib/stock-alerts");
    const changed = await stockContactsReplied(admin, orgRow.id, from, isStop ? "stop" : "start");
    if (changed) console.log(`[sms/inbound] supply alerts ${isStop ? "stopped" : "started"} for ${changed} contact(s) in org ${orgRow.id}`);
  } catch (err) {
    console.error("[sms/inbound] supply-alert reply not recorded:", err);
  }

  // Mandatory confirmation reply.
  if (isStop) {
    // "Cancel my Friday clean" unsubscribes (above) and is also a message
    // someone needs to read. A bare STOP is not.
    if (saysMoreThanKeyword(body)) await forwardToOffice(orgRow.id, true);
    return twiml(
      `${orgRow.name}: You're unsubscribed and won't receive more messages. Reply START to resubscribe.`,
    );
  }
  // START / YES → opt-in confirmation with the standard rate + HELP/STOP
  // disclosures (this doubles as the double opt-in confirmation).
  const { composeSmsOptInConfirmation } = await import("@/lib/twilio");
  return twiml(composeSmsOptInConfirmation({ orgName: orgRow.name }));
}
