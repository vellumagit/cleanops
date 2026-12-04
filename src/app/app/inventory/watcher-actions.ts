"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/actions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { allowDbErrors } from "@/lib/supabase/query-guard";
import { normalizePhone, isE164 } from "@/lib/phone";
import { phoneKey } from "@/lib/sms-inbound";
import { sendStockInvite, type StockContact } from "@/lib/stock-alerts";

/**
 * Inventory item → "Also tell someone outside the company".
 *
 * The office decides WHO is asked and about WHICH items. It never decides
 * the answer: yes, email or text, and stop are the person's own, on their
 * own page (lib/stock-alerts.ts). So these actions add, remove and re-send
 * the invitation, and nothing here can make someone "active".
 *
 * The tables have no write policy for signed-in users; the role is checked
 * here and the write is made as the server, pinned to the caller's company.
 */
export type WatcherState = { ok?: string; error?: string };

const CONTACT_COLUMNS = "id, organization_id, client_id, name, email, phone, channel, status, invited_at, invite_via";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function office() {
  const ctx = await getActionContext();
  if (!["owner", "admin", "manager"].includes(ctx.membership.role)) {
    return { error: "Only owners, admins and managers can change who is told about supplies." } as const;
  }
  return { membership: ctx.membership, admin: createSupabaseAdminClient() } as const;
}

export async function addWatcherAction(itemId: string, _prev: WatcherState, formData: FormData): Promise<WatcherState> {
  const who = await office();
  if ("error" in who) return { error: who.error };
  const { membership, admin } = who;
  const orgId = membership.organization_id;

  const { data: item } = (await admin
    .from("inventory_items")
    .select("id, name")
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .maybeSingle()) as unknown as { data: { id: string; name: string } | null };
  if (!item) return { error: "That item is gone. Reload the page." };

  // Either an existing client, whose saved details are copied, or a name
  // with an email or a mobile number.
  let name = String(formData.get("name") ?? "").trim();
  let email = String(formData.get("email") ?? "").trim().toLowerCase();
  let phone = String(formData.get("phone") ?? "").trim();
  let clientId: string | null = String(formData.get("client_id") ?? "").trim() || null;
  if (clientId) {
    const { data: client } = (await admin
      .from("clients")
      .select("id, name, email, phone")
      .eq("id", clientId)
      .eq("organization_id", orgId)
      .maybeSingle()) as unknown as { data: { id: string; name: string; email: string | null; phone: string | null } | null };
    if (!client) return { error: "That client is gone. Reload the page." };
    name = client.name;
    email = (client.email ?? "").trim().toLowerCase();
    phone = (client.phone ?? "").trim();
    clientId = client.id;
    if (!email && !phone) return { error: `${client.name} has no email or phone on their record. Add one there first, or type their details here.` };
  }

  if (!name) return { error: "Type their name." };
  if (name.length > 200) return { error: "Keep the name under 200 characters." };
  if (email && (!EMAIL.test(email) || email.length > 320)) return { error: "That email address doesn't look right." };
  if (phone) {
    phone = normalizePhone(phone);
    if (!isE164(phone)) return { error: "Type the mobile number with its area code, like 403 555 0123." };
  }
  if (!email && !phone) return { error: "Add an email or a mobile number, so they can be asked." };

  // The same person, added to a second item: found, not asked twice.
  const { data: known } = (await admin
    .from("stock_contacts" as never)
    .select(CONTACT_COLUMNS)
    .eq("organization_id" as never, orgId as never)) as unknown as { data: StockContact[] | null };
  let contact =
    (known ?? []).find((c) => email && c.email?.toLowerCase() === email) ??
    (known ?? []).find((c) => !email && phone && phoneKey(c.phone) === phoneKey(phone)) ??
    null;

  const isNew = !contact;
  if (!contact) {
    const { data: made, error } = (await admin
      .from("stock_contacts" as never)
      .insert({
        organization_id: orgId,
        client_id: clientId,
        name,
        email: email || null,
        phone: phone || null,
        invited_by: membership.id,
      } as never)
      .select(CONTACT_COLUMNS)
      .single()) as unknown as { data: StockContact | null; error: { message: string } | null };
    if (error || !made) return { error: error?.message ?? "They couldn't be added. Try again." };
    contact = made;
  }

  // 23505: they already hear about this item. Expected, answered in words.
  const { error: linkErr } = (await allowDbErrors(
    ["23505"],
    admin.from("inventory_item_watchers" as never).insert({
      organization_id: orgId,
      item_id: item.id,
      contact_id: contact.id,
      created_by: membership.id,
    } as never),
  )) as unknown as { error: { code?: string | null; message: string } | null };
  if (linkErr?.code === "23505") return { error: `${contact.name} is already on this item.` };
  if (linkErr) return { error: linkErr.message };

  revalidatePath(`/app/inventory/${item.id}/edit`);

  if (contact.status === "active") {
    return { ok: `${contact.name} already gets these messages, so they'll hear about ${item.name} too.` };
  }
  if (contact.status === "stopped") {
    return { ok: `${contact.name} is added, but they asked to stop these messages, so nothing will be sent unless they turn them back on from a message they already have.` };
  }
  // Invited before and still hasn't answered: don't ask again unprompted.
  if (!isNew && contact.invited_at) {
    return { ok: `${contact.name} is added. They were already asked and haven't answered yet; use "Ask again" if you want to remind them.` };
  }
  const invite = await sendStockInvite(admin, contact, membership.id);
  if (!invite.ok) return { error: `${contact.name} is added, but ${invite.error.charAt(0).toLowerCase()}${invite.error.slice(1)}` };
  return {
    ok: `${contact.name} was asked by ${invite.via === "email" ? "email" : "text"}. Nothing else is sent until they say yes.`,
  };
}

export async function removeWatcherAction(itemId: string, _prev: WatcherState, formData: FormData): Promise<WatcherState> {
  const who = await office();
  if ("error" in who) return { error: who.error };
  const { membership, admin } = who;
  const contactId = String(formData.get("contact_id") ?? "");

  const { data: gone, error } = (await admin
    .from("inventory_item_watchers" as never)
    .delete()
    .eq("item_id" as never, itemId as never)
    .eq("contact_id" as never, contactId as never)
    .eq("organization_id" as never, membership.organization_id as never)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
  if (error) return { error: error.message };
  if (!gone?.length) return { error: "They were already removed. Reload the page." };

  // Someone on no items at all, who never said yes, is forgotten: there is
  // no reason to keep a stranger's contact details. A person who answered is
  // kept, so a "stop" outlives being removed and added again.
  const { data: left } = (await admin
    .from("inventory_item_watchers" as never)
    .select("id")
    .eq("contact_id" as never, contactId as never)
    .limit(1)) as unknown as { data: Array<{ id: string }> | null };
  if (!left?.length) {
    await admin
      .from("stock_contacts" as never)
      .delete()
      .eq("id" as never, contactId as never)
      .eq("organization_id" as never, membership.organization_id as never)
      .eq("status" as never, "invited" as never);
  }

  revalidatePath(`/app/inventory/${itemId}/edit`);
  return { ok: "Removed. They won't hear about this item." };
}

/** Ask again: only someone who hasn't answered, and at most once a day. */
export async function resendWatcherInviteAction(itemId: string, _prev: WatcherState, formData: FormData): Promise<WatcherState> {
  const who = await office();
  if ("error" in who) return { error: who.error };
  const { membership, admin } = who;
  const contactId = String(formData.get("contact_id") ?? "");

  const { data: contact } = (await admin
    .from("stock_contacts" as never)
    .select(CONTACT_COLUMNS)
    .eq("id" as never, contactId as never)
    .eq("organization_id" as never, membership.organization_id as never)
    .maybeSingle()) as unknown as { data: StockContact | null };
  if (!contact) return { error: "They were removed. Reload the page." };
  if (contact.status !== "invited") return { error: `${contact.name} has already answered.` };
  if (contact.invited_at && Date.now() - new Date(contact.invited_at).getTime() < 24 * 3_600_000) {
    return { error: `${contact.name} was asked less than a day ago. Give them a day before asking again.` };
  }
  const invite = await sendStockInvite(admin, contact, membership.id);
  if (!invite.ok) return { error: invite.error };
  revalidatePath(`/app/inventory/${itemId}/edit`);
  return { ok: `${contact.name} was asked again by ${invite.via === "email" ? "email" : "text"}.` };
}
