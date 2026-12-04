import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { normalizePhone, isE164 } from "@/lib/phone";
import { phoneKey } from "@/lib/sms-inbound";

/**
 * Supply alerts for someone outside the company.
 *
 * A cleaning company keeps supplies at a client's place. The office adds a
 * person to an inventory item ("also tell someone outside the company"); that
 * person is asked once whether they want to hear, says yes on their own page
 * and picks email or text there; from then on, when the item drops to its
 * low-stock level, they get one short message.
 *
 * The rules, in one place:
 *   - Nothing but the invitation reaches a person who hasn't said yes.
 *   - Only the person can say yes, choose the channel, or turn it back on
 *     after stopping. Their page opens with a signed link the server computes
 *     from the contact's id; no token is stored, so reading the database
 *     (which the office can) is not enough to answer for them.
 *   - One alert each time an item CROSSES to low. Saving a low item again
 *     says nothing; restocking and running low again says it again.
 *   - The message names the item and how many are left, nothing else.
 */
type Admin = ReturnType<typeof createSupabaseAdminClient>;

export type StockContact = {
  id: string;
  organization_id: string;
  client_id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  channel: "email" | "sms" | null;
  status: "invited" | "active" | "stopped";
  invited_at: string | null;
  invite_via: "email" | "sms" | null;
};

const CONTACT_COLUMNS = "id, organization_id, client_id, name, email, phone, channel, status, invited_at, invite_via";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://sollos3.com").replace(/\/$/, "");

// ── The person's link ──────────────────────────────────────────────────────

function signingKey(): Buffer {
  const base = process.env.STOCK_LINK_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base) throw new Error("supply alert links need STOCK_LINK_SECRET or SUPABASE_SERVICE_ROLE_KEY");
  return createHmac("sha256", base).update("sollos:stock-link:v1").digest();
}

function signature(contactId: string): string {
  return createHmac("sha256", signingKey()).update(contactId.toLowerCase()).digest("base64url").slice(0, 32);
}

/** The token for this person's page. Always the same one, never stored. */
export function stockLinkToken(contactId: string): string {
  return `s1.${contactId.toLowerCase()}.${signature(contactId)}`;
}

/** The contact id a token names, or null when it isn't one of ours. */
export function parseStockLinkToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "s1" || !UUID.test(parts[1])) return null;
  const want = Buffer.from(signature(parts[1]));
  const got = Buffer.from(parts[2]);
  return want.length === got.length && timingSafeEqual(want, got) ? parts[1].toLowerCase() : null;
}

export function stockLink(contactId: string): string {
  return `${siteUrl()}/supplies/${stockLinkToken(contactId)}`;
}

// ── Reading ────────────────────────────────────────────────────────────────

export type StockPage = {
  contact: StockContact;
  org: { name: string; logo_url: string | null; brand_color: string | null; contact_phone: string | null; sms_enabled: boolean };
  items: Array<{ id: string; name: string; quantity: number; low: boolean }>;
};

/** Everything the person's page shows, or null when the link isn't good. */
export async function stockPageByToken(token: string, admin: Admin = createSupabaseAdminClient()): Promise<StockPage | null> {
  const contactId = parseStockLinkToken(token);
  if (!contactId) return null;
  const { data: contact } = (await admin
    .from("stock_contacts" as never)
    .select(CONTACT_COLUMNS)
    .eq("id" as never, contactId as never)
    .maybeSingle()) as unknown as { data: StockContact | null };
  if (!contact) return null;

  const [{ data: org }, { data: rows }] = (await Promise.all([
    admin
      .from("organizations")
      .select("name, logo_url, brand_color, contact_phone, sms_enabled" as never)
      .eq("id", contact.organization_id)
      .maybeSingle(),
    admin
      .from("inventory_item_watchers" as never)
      .select("item:inventory_items ( id, name, quantity, reorder_threshold )")
      .eq("contact_id" as never, contact.id as never),
  ])) as unknown as [
    { data: { name: string; logo_url: string | null; brand_color: string | null; contact_phone: string | null; sms_enabled: boolean | null } | null },
    { data: Array<{ item: { id: string; name: string; quantity: number; reorder_threshold: number } | null }> | null },
  ];
  if (!org) return null;

  const items = (rows ?? [])
    .map((r) => r.item)
    .filter((i): i is NonNullable<typeof i> => i != null)
    .map((i) => ({ id: i.id, name: i.name, quantity: i.quantity, low: i.quantity <= i.reorder_threshold }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    contact,
    org: { name: org.name, logo_url: org.logo_url, brand_color: org.brand_color, contact_phone: org.contact_phone, sms_enabled: org.sms_enabled === true },
    items,
  };
}

// ── The invitation ─────────────────────────────────────────────────────────

/** What the invitation text says. One segment-and-a-bit; the link is the point. */
export function composeStockInviteSms(args: { orgName: string; link: string }): string {
  return `${args.orgName} can text you when supplies at your place run low. Reply YES to get these, or pick email here: ${args.link} Msg & data rates may apply. Reply STOP to cancel.`;
}

export function composeStockLowSms(args: { orgName: string; itemName: string; quantity: number }): string {
  const left = args.quantity === 0 ? "none left" : `${args.quantity} left`;
  return `${args.orgName}: ${args.itemName} is running low (${left}). Reply STOP to stop these.`;
}

export type InviteResult = { ok: true; via: "email" | "sms" } | { ok: false; error: string };

/**
 * Ask the person, once, whether they want these messages. By email when
 * there is an address, since that needs no prior consent; by one text when
 * a mobile number is all the office has. Records that it went.
 */
export async function sendStockInvite(admin: Admin, contact: StockContact, invitedBy: string | null): Promise<InviteResult> {
  if (contact.status !== "invited") return { ok: false, error: "They have already answered." };
  const [{ data: org }, { data: rows }] = (await Promise.all([
    admin.from("organizations").select("name, logo_url, brand_color" as never).eq("id", contact.organization_id).maybeSingle(),
    admin.from("inventory_item_watchers" as never).select("item:inventory_items ( name )").eq("contact_id" as never, contact.id as never),
  ])) as unknown as [
    { data: { name: string; logo_url: string | null; brand_color: string | null } | null },
    { data: Array<{ item: { name: string } | null }> | null },
  ];
  const orgName = org?.name ?? "Your cleaning company";
  const link = stockLink(contact.id);
  let via: "email" | "sms";

  if (contact.email) {
    const { stockInviteEmail } = await import("@/lib/email-templates");
    const { sendOrgEmailDetailed } = await import("@/lib/email");
    const mail = stockInviteEmail({
      name: contact.name,
      orgName,
      items: (rows ?? []).map((r) => r.item?.name).filter((n): n is string => Boolean(n)),
      link,
      brandColor: org?.brand_color ?? undefined,
      logoUrl: org?.logo_url ?? undefined,
    });
    const sent = await sendOrgEmailDetailed(contact.organization_id, { to: contact.email, toName: contact.name, ...mail });
    if (!sent.ok) return { ok: false, error: `The invitation wasn't sent: ${sent.reason ?? "the email could not be sent"}` };
    via = "email";
  } else if (contact.phone) {
    // An invitation goes to a number that has not agreed to anything, so it
    // is counted: a hundred a day per company across every kind of consent
    // request (the same counter the client opt-in request uses).
    const { checkRateLimit } = await import("@/lib/rate-limit");
    const rl = await checkRateLimit(`sms-optin:${contact.organization_id}`, 100, 86_400_000);
    if (!rl.allowed) return { ok: false, error: "That's a hundred consent requests today, the daily limit. Try again tomorrow, or add their email instead." };
    const { sendOrgSms } = await import("@/lib/sms");
    const res = await sendOrgSms(contact.organization_id, {
      to: contact.phone,
      body: composeStockInviteSms({ orgName, link }),
      automationKey: "stock_alert_invite_sms",
    });
    if (!res.ok) return { ok: false, error: "The invitation text couldn't be sent. Check the number, or add their email instead." };
    if (res.status !== "sent") {
      return { ok: false, error: "Texting isn't switched on for your company, so the invitation wasn't sent. Add their email instead, or turn texting on in Settings." };
    }
    via = "sms";
  } else {
    return { ok: false, error: "Add an email or a mobile number for them first." };
  }

  await admin
    .from("stock_contacts" as never)
    .update({ invited_at: new Date().toISOString(), invite_via: via, invited_by: invitedBy } as never)
    .eq("id" as never, contact.id as never);
  return { ok: true, via };
}

// ── The person's answer ────────────────────────────────────────────────────

export type AnswerResult = { ok: true } | { ok: false; error: string };

/**
 * Yes, and how. Also how a person who stopped turns it back on, or changes
 * between email and text. The address or number they type here is theirs to
 * give, so it replaces what the office entered.
 */
export async function answerStockInvite(
  token: string,
  answer: { channel: string; email?: string; phone?: string },
  admin: Admin = createSupabaseAdminClient(),
): Promise<AnswerResult> {
  const page = await stockPageByToken(token, admin);
  if (!page) return { ok: false, error: "This link has stopped working. Ask your cleaning company to send a new one." };

  const patch: Record<string, unknown> = { status: "active", responded_at: new Date().toISOString(), stopped_at: null };
  if (answer.channel === "email") {
    const email = (answer.email ?? "").trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 320) return { ok: false, error: "Type the email address the messages should go to." };
    patch.channel = "email";
    patch.email = email;
  } else if (answer.channel === "sms") {
    if (!page.org.sms_enabled) return { ok: false, error: `${page.org.name} doesn't send texts yet. Choose email instead.` };
    const phone = normalizePhone(answer.phone ?? "");
    if (!isE164(phone)) return { ok: false, error: "Type your mobile number with its area code, like 403 555 0123." };
    patch.channel = "sms";
    patch.phone = phone;
  } else {
    return { ok: false, error: "Choose email or text." };
  }

  const { data: saved, error } = (await admin
    .from("stock_contacts" as never)
    .update(patch as never)
    .eq("id" as never, page.contact.id as never)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { code?: string; message: string } | null };
  // 23505: another person in this company already uses that email.
  if (error?.code === "23505") return { ok: false, error: "That email is already getting these messages. Use a different one, or choose text." };
  if (error || !saved?.length) return { ok: false, error: "That wasn't saved. Try again in a moment." };
  return { ok: true };
}

/** Stop. Theirs to press, from the link in any message. */
export async function stopStockAlerts(token: string, admin: Admin = createSupabaseAdminClient()): Promise<AnswerResult> {
  const contactId = parseStockLinkToken(token);
  if (!contactId) return { ok: false, error: "This link has stopped working." };
  const { data: saved, error } = (await admin
    .from("stock_contacts" as never)
    .update({ status: "stopped", stopped_at: new Date().toISOString() } as never)
    .eq("id" as never, contactId as never)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
  if (error || !saved?.length) return { ok: false, error: "That wasn't saved. Try again in a moment." };
  return { ok: true };
}

/**
 * A text came in from this number to this company's line: STOP stops every
 * supply alert to it; YES or START says yes by text for anyone with that
 * number who was invited or had stopped. Returns how many people changed.
 */
export async function stockContactsReplied(admin: Admin, organizationId: string, from: string | null, reply: "stop" | "start"): Promise<number> {
  const key = phoneKey(from);
  if (key.length !== 10) return 0;
  const { allPages } = await import("@/lib/supabase/all-pages");
  type Row = { id: string; phone: string | null; status: string };
  const rows = await allPages<Row>(
    (lo, hi) =>
      admin
        .from("stock_contacts" as never)
        .select("id, phone, status")
        .eq("organization_id" as never, organizationId as never)
        .not("phone" as never, "is", null)
        .order("id" as never)
        .range(lo, hi) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
    "stock_contacts",
  );
  const ids = rows
    .filter((r) => phoneKey(r.phone) === key)
    .filter((r) => (reply === "stop" ? r.status !== "stopped" : r.status !== "active"))
    .map((r) => r.id);
  if (!ids.length) return 0;
  const now = new Date().toISOString();
  const { error } = (await admin
    .from("stock_contacts" as never)
    .update((reply === "stop" ? { status: "stopped", stopped_at: now } : { status: "active", channel: "sms", responded_at: now, stopped_at: null }) as never)
    .in("id" as never, ids as never)) as unknown as { error: { message: string } | null };
  if (error) {
    console.error("[stock-alerts] reply not recorded:", error.message);
    return 0;
  }
  return ids.length;
}

// ── The alert ──────────────────────────────────────────────────────────────

export type StockLevel = { quantity: number; reorder_threshold: number };

/** Low now, and it wasn't before (or there was no before). */
export function justWentLow(before: StockLevel | null, after: StockLevel): boolean {
  const lowNow = after.quantity <= after.reorder_threshold;
  const lowBefore = before ? before.quantity <= before.reorder_threshold : false;
  return lowNow && !lowBefore;
}

/**
 * Tell the outside people watching this item, when it has just crossed to
 * low. Call it from every place that changes an item's count or level, with
 * what the item was before and is now. Best-effort: never fails the save.
 * Returns how many messages went, for tests and logs.
 */
export async function alertWatchersIfJustLow(input: {
  organizationId: string;
  itemId: string;
  itemName: string;
  before: StockLevel | null;
  after: StockLevel;
}): Promise<number> {
  if (!justWentLow(input.before, input.after)) return 0;
  let sent = 0;
  try {
    const admin = createSupabaseAdminClient();
    const { data: rows, error } = (await admin
      .from("inventory_item_watchers" as never)
      .select(`id, contact:stock_contacts ( ${CONTACT_COLUMNS} )`)
      .eq("item_id" as never, input.itemId as never)
      .eq("organization_id" as never, input.organizationId as never)) as unknown as {
      data: Array<{ id: string; contact: StockContact | null }> | null;
      error: { message: string } | null;
    };
    if (error) throw new Error(error.message);
    const watchers = (rows ?? []).filter((r) => r.contact?.status === "active" && r.contact.channel);
    if (!watchers.length) return 0;

    const { data: org } = (await admin
      .from("organizations")
      .select("name, logo_url, brand_color" as never)
      .eq("id", input.organizationId)
      .maybeSingle()) as unknown as { data: { name: string; logo_url: string | null; brand_color: string | null } | null };
    const orgName = org?.name ?? "Your cleaning company";

    for (const w of watchers) {
      const contact = w.contact!;
      let ok = false;
      try {
        if (contact.channel === "email" && contact.email) {
          const { stockLowEmail } = await import("@/lib/email-templates");
          const { sendOrgEmail } = await import("@/lib/email");
          ok = await sendOrgEmail(input.organizationId, {
            to: contact.email,
            toName: contact.name,
            ...stockLowEmail({
              name: contact.name,
              orgName,
              itemName: input.itemName,
              quantity: input.after.quantity,
              link: stockLink(contact.id),
              brandColor: org?.brand_color ?? undefined,
              logoUrl: org?.logo_url ?? undefined,
            }),
          });
        } else if (contact.channel === "sms" && contact.phone) {
          const { sendOrgSms } = await import("@/lib/sms");
          const res = await sendOrgSms(input.organizationId, {
            to: contact.phone,
            body: composeStockLowSms({ orgName, itemName: input.itemName, quantity: input.after.quantity }),
            automationKey: "stock_alert_sms",
          });
          ok = res.ok && res.status === "sent";
        }
      } catch (err) {
        console.error(`[stock-alerts] alert to contact ${contact.id} failed:`, err);
      }
      if (!ok) continue;
      sent++;
      await admin
        .from("inventory_item_watchers" as never)
        .update({ last_alert_at: new Date().toISOString() } as never)
        .eq("id" as never, w.id as never);
    }
  } catch (err) {
    console.error("[stock-alerts] low-stock alert failed:", err);
  }
  return sent;
}
