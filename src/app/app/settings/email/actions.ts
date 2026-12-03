"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/actions";
import { logAuditEvent } from "@/lib/audit";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { sendEmail } from "@/lib/email";
import { checkRateLimit } from "@/lib/rate-limit";
import { senderVerificationEmail } from "@/lib/email-templates";

export type SenderEmailFormState = {
  errors?: Partial<Record<"sender_email" | "_form", string>>;
  success?: boolean;
};

export type ContactInfoFormState = {
  errors?: Partial<Record<"contact_email" | "contact_phone" | "_form", string>>;
  success?: boolean;
};

const FREEMAIL_DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "yahoo.ca",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "icloud.com",
  "aol.com",
  "mail.com",
  "protonmail.com",
];

export async function saveSenderEmailAction(
  _prev: SenderEmailFormState,
  formData: FormData,
): Promise<SenderEmailFormState> {
  const { membership, supabase } = await getActionContext();

  if (!["owner", "admin"].includes(membership.role)) {
    return { errors: { _form: "You don't have permission." } };
  }

  const raw = String(formData.get("sender_email") ?? "").trim().toLowerCase();

  if (!raw) {
    // Clear the sender email
    const admin = createSupabaseAdminClient();
    await admin
      .from("organizations")
      .update({
        sender_email: null,
        sender_email_verified_at: null,
        sender_email_token: null,
      } as never)
      .eq("id", membership.organization_id);

    revalidatePath("/app/settings/email");
    return { success: true };
  }

  // Validate email format
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw)) {
    return { errors: { sender_email: "Enter a valid email address." } };
  }

  // Block freemail
  const domain = raw.split("@")[1];
  if (FREEMAIL_DOMAINS.includes(domain)) {
    return {
      errors: {
        sender_email:
          "Use a business domain email (not Gmail, Yahoo, etc). This ensures deliverability.",
      },
    };
  }

  // Five verification emails a day. This send is Sollos-branded, goes to
  // any address the owner types, and deliberately skips the org cap (it is
  // how an org earns its sender) — so it needs a ceiling of its own.
  // Checked BEFORE anything is written: a refused save used to have already
  // replaced and un-verified the working sender and killed the emailed link.
  const rl = await checkRateLimit(`verify-sender:${membership.organization_id}`, 5, 86_400_000);
  if (!rl.allowed) {
    return {
      errors: { _form: "Five verification emails a day is the limit. Try again tomorrow." },
    };
  }

  // Generate verification token
  // The time it was issued rides in front of the random part, so the link
  // can expire after the 24 hours its email promises (see verify-sender).
  const token = `${Date.now().toString(36)}.${crypto.randomBytes(32).toString("base64url")}`;

  const admin = createSupabaseAdminClient();
  await admin
    .from("organizations")
    .update({
      sender_email: raw,
      sender_email_verified_at: null,
      sender_email_token: token,
    } as never)
    .eq("id", membership.organization_id);

  // Fetch org name + brand for email template
  const { data: org } = await supabase
    .from("organizations")
    .select("name, brand_color")
    .eq("id", membership.organization_id)
    .maybeSingle() as unknown as {
    data: { name: string; brand_color: string | null } | null;
  };

  // Send verification email
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sollos3.com";
  const verifyUrl = `${siteUrl}/api/verify-sender?token=${token}&org=${membership.organization_id}`;
  const template = senderVerificationEmail({
    orgName: org?.name ?? "your organization",
    verifyUrl,
    brandColor: org?.brand_color ?? undefined,
  });

  await sendEmail({
    to: raw,
    ...template,
  });

  await logAuditEvent({
    membership,
    action: "update",
    entity: "settings",
    entity_id: membership.organization_id,
    after: { sender_email: raw, verification_sent: true },
  });

  revalidatePath("/app/settings/email");
  return { success: true };
}

/**
 * Save the public contact email + phone the client sees on invoices.
 * Separate from sender_email — this one doesn't need verification
 * because we never put it in the From header (only Reply-To and the
 * public invoice page body). The client uses it to actually reach the
 * business.
 */
export async function saveContactInfoAction(
  _prev: ContactInfoFormState,
  formData: FormData,
): Promise<ContactInfoFormState> {
  const { membership } = await getActionContext();

  if (!["owner", "admin"].includes(membership.role)) {
    return { errors: { _form: "You don't have permission." } };
  }

  const rawEmail = String(formData.get("contact_email") ?? "").trim();
  const rawPhone = String(formData.get("contact_phone") ?? "").trim();

  // Email is optional — leave empty to clear. If present, must look
  // like an email (no freemail block here; clients asking questions
  // can reply to the owner's Gmail without issue).
  const email = rawEmail.toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return {
      errors: { contact_email: "Enter a valid email address." },
    };
  }

  // Phone is free-form — we don't enforce E.164 because owners often
  // want "(555) 123-4567" or "+1 555 123 4567" depending on region.
  // Loose sanity: at least 7 digits somewhere.
  if (rawPhone && !/\d{7,}/.test(rawPhone.replace(/\D/g, ""))) {
    return {
      errors: { contact_phone: "Enter a valid phone number." },
    };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin
    .from("organizations")
    .update({
      contact_email: email || null,
      contact_phone: rawPhone || null,
    } as never)
    .eq("id", membership.organization_id);

  if (error) return { errors: { _form: error.message } };

  await logAuditEvent({
    membership,
    action: "update",
    entity: "settings",
    entity_id: membership.organization_id,
    after: { contact_email: email || null, contact_phone: rawPhone || null },
  });

  revalidatePath("/app/settings/email");
  return { success: true };
}

export type CompanyNameFormState = {
  errors?: Partial<Record<"name" | "_form", string>>;
  success?: boolean;
};

/**
 * The company's own name, as clients and the team see it: the From name on
 * every email, invoices, the sidebar. Until 2026-12-02 it could only be set
 * once, at sign-up: no screen changed it. Same limits as sign-up
 * (src/lib/validators/auth.ts): required, at most 120 characters.
 */
export async function saveCompanyNameAction(
  _prev: CompanyNameFormState,
  formData: FormData,
): Promise<CompanyNameFormState> {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) {
    return { errors: { _form: "You don't have permission." } };
  }

  const name = String(formData.get("name") ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { errors: { name: "Enter your company's name." } };
  if (name.length > 120) return { errors: { name: "Keep it to 120 characters or fewer." } };

  const admin = createSupabaseAdminClient();
  const { data: saved, error } = (await admin
    .from("organizations")
    .update({ name } as never)
    .eq("id", membership.organization_id)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
  if (error) return { errors: { _form: error.message } };
  if (!saved?.length) return { errors: { _form: "The name wasn't saved. Reload the page and try again." } };

  await logAuditEvent({
    membership,
    action: "update",
    entity: "settings",
    entity_id: membership.organization_id,
    before: { name: membership.organization_name },
    after: { name },
  });

  // The sidebar and every page header read the name through the layout.
  revalidatePath("/app", "layout");
  return { success: true };
}
