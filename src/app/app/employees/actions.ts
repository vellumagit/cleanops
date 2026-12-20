"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getActionContext, parseForm, type ActionState } from "@/lib/actions";
import { logAuditEvent } from "@/lib/audit";
import { toEngagement } from "@/lib/engagement";
import { capabilitiesFromForm } from "@/lib/capabilities";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { allowDbErrors } from "@/lib/supabase/query-guard";
import { readWorkHistory, workHistoryRefusal } from "@/lib/member-history";
import { InvitationSchema } from "@/lib/validators/invitations";
import { checkCleanerSeat, cleanerLimitMessage } from "@/lib/plan-limits";
import { applyRateChange, effectiveFrom, rateChangeNotice, scheduleRateChange } from "@/lib/pay-rate-change";
import { getOrgTimezone } from "@/lib/org-timezone";
import { zonedMidnightUtc, zonedYmd } from "@/lib/wall-clock";
import { memberDisplayName } from "@/lib/member-display";

type Field = "name" | "email" | "role" | "pay_rate";
export type InviteFormState = ActionState<Field>;

/* ------------------------------------------------------------------ */
/*  Send invitation                                                    */
/* ------------------------------------------------------------------ */

export async function sendInvitationAction(
  _prev: InviteFormState,
  formData: FormData,
): Promise<InviteFormState> {
  const raw = {
    name: String(formData.get("name") ?? "").trim(),
    email: String(formData.get("email") ?? "").trim().toLowerCase(),
    role: String(formData.get("role") ?? "employee"),
    engagement: toEngagement(formData.get("engagement")),
    pay_rate: String(formData.get("pay_rate") ?? ""),
  };

  const parsed = parseForm(InvitationSchema, raw);
  if (!parsed.ok) return { errors: parsed.errors, values: raw };

  const { membership, supabase } = await getActionContext();

  // Only owners and admins can invite
  if (!["owner", "admin"].includes(membership.role)) {
    return { errors: { _form: "You don\u0027t have permission to invite team members." }, values: raw };
  }

  // Check if this email already has an active membership in this org
  const admin = createSupabaseAdminClient();
  const { data: existingUsers } = await admin.auth.admin.listUsers({ perPage: 1000 });
  const existingUser = existingUsers?.users.find(
    (u) => u.email?.toLowerCase() === parsed.data.email.toLowerCase(),
  );

  if (existingUser) {
    const { data: existingMembership } = await supabase
      .from("memberships")
      .select("id, status")
      .eq("organization_id", membership.organization_id)
      .eq("profile_id", existingUser.id)
      .maybeSingle();

    if (existingMembership) {
      if (existingMembership.status === "active") {
        return { errors: { email: "This person is already a member of your team." }, values: raw };
      }
      if (existingMembership.status === "disabled") {
        return { errors: { email: "This person was previously removed. Re-activate them from Settings → Team members." }, values: raw };
      }
    }
  }

  // Check for an existing pending invitation
  const { data: existingInvite } = await supabase
    .from("invitations")
    .select("id, accepted_at")
    .eq("organization_id", membership.organization_id)
    .eq("email", parsed.data.email)
    .is("accepted_at", null)
    .maybeSingle();

  if (existingInvite) {
    return { errors: { email: "An invitation is already pending for this email." }, values: raw };
  }

  // The plan's cleaner limit. Open invites count, or a Starter company could
  // send ten invites at 2 of 3 and have them all accepted.
  if (parsed.data.role === "employee") {
    const seat = await checkCleanerSeat(admin, membership.organization_id, {
      includePendingInvites: true,
    });
    if (!seat.ok) {
      return {
        errors: { _form: cleanerLimitMessage(seat, { countsInvites: true }) },
        values: raw,
      };
    }
  }

  // Create the invitation
  const { data: invitation, error } = await supabase
    .from("invitations")
    .insert({
      organization_id: membership.organization_id,
      email: parsed.data.email,
      role: parsed.data.role as "admin" | "manager" | "employee",
      // Carried on the invitation, not applied now — the membership doesn't
      // exist until they accept. Without this the invitee lands as an
      // employee and silently appears in the next payroll run.
      engagement: raw.engagement,
      // The wage the form asked for. It was validated, audit-logged, and
      // then DROPPED for months — the join flow now applies it the moment
      // the membership exists.
      ...(parsed.data.pay_rate != null
        ? { pay_rate_cents: parsed.data.pay_rate }
        : {}),
      invited_by: membership.profile_id,
    })
    .select("id, token")
    .single();

  if (error || !invitation) {
    return { errors: { _form: error?.message ?? "Could not create invitation." }, values: raw };
  }

  await logAuditEvent({
    membership,
    action: "invite",
    entity: "membership",
    entity_id: invitation.id,
    after: {
      email: parsed.data.email,
      role: parsed.data.role,
      pay_rate_cents: parsed.data.pay_rate ?? null,
    },
  });

  // Send the invite email — AWAITED so we can surface delivery failures
  // to the UI instead of silently leaving the owner thinking the email
  // went out. pauseExempt:true bypasses the CLIENT_EMAILS_PAUSED platform
  // kill switch — invitations are operational, not marketing, and getting
  // caught by that switch was the root cause of "she invited an employee
  // and they never got the email".
  let emailDelivered = false;
  let emailError: string | null = null;
  try {
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sollos3.com";
    const { sendOrgEmailDetailed } = await import("@/lib/email");
    const { teamInviteEmail } = await import("@/lib/email-templates");

    // Fetch branding
    const { data: orgData } = await supabase
      .from("organizations")
      .select("name, brand_color")
      .eq("id", membership.organization_id)
      .maybeSingle() as unknown as {
      data: { name: string; brand_color: string | null } | null;
    };

    // If the person already has a Sollos account, send them to /login
    // so they sign in with their existing credentials and then accept.
    // New users go to /signup to create their account first.
    const acceptPath = existingUser
      ? `/login?invite=${invitation.token}`
      : `/signup?invite=${invitation.token}`;

    const template = teamInviteEmail({
      orgName: orgData?.name ?? membership.organization_name,
      inviteeName: parsed.data.name,
      role: parsed.data.role,
      signupUrl: `${siteUrl}${acceptPath}`,
      brandColor: orgData?.brand_color ?? undefined,
    });

    const result = await sendOrgEmailDetailed(membership.organization_id, {
      to: parsed.data.email,
      pauseExempt: true,
      ...template,
    });
    emailDelivered = result.ok;
    if (!result.ok) {
      emailError = result.reason;
      console.error(
        "[invite] email delivery failed:",
        parsed.data.email,
        result.reason,
      );
    }
  } catch (err) {
    emailError = err instanceof Error ? err.message : "Unknown email error.";
    console.error("[invite] email send threw:", err);
  }

  revalidatePath("/app/employees");
  revalidatePath("/app/settings/members");

  // Return the token + email delivery status so the UI can show the
  // owner whether the email went out or whether they need to copy the
  // link manually.
  return {
    values: {
      ...raw,
      _token: invitation.token,
      _emailSent: emailDelivered ? "1" : "",
      _emailError: emailError ?? "",
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Revoke (delete) a pending invitation                               */
/* ------------------------------------------------------------------ */

export async function revokeInvitationAction(formData: FormData) {
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  const { membership, supabase } = await getActionContext();

  const { data: invitation } = await supabase
    .from("invitations")
    .select("id, email, role")
    .eq("id", id)
    .maybeSingle();

  const { error } = await supabase.from("invitations").delete().eq("id", id).eq("organization_id", membership.organization_id);
  if (error) throw error;

  if (invitation) {
    await logAuditEvent({
      membership,
      action: "delete",
      entity: "membership",
      entity_id: id,
      before: { email: invitation.email, role: invitation.role, type: "invitation" },
    });
  }

  revalidatePath("/app/employees");
  revalidatePath("/app/settings/members");
}

/* ------------------------------------------------------------------ */
/*  Update membership (role, status, pay rate)                         */
/* ------------------------------------------------------------------ */

// Preprocess "" → undefined before piping into the enum. Essential for
// fields that are conditionally hidden in the form — a hidden field
// doesn't submit a value (formData.get returns null, which we coerce
// to "" at read time), and without this preprocessor the enum would
// reject "" as "not a valid value" and the whole update would silently
// fail validation.
const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema);

const UpdateMemberSchema = z.object({
  role: emptyToUndefined(
    z.enum(["owner", "admin", "manager", "employee"]).optional(),
  ),
  status: emptyToUndefined(z.enum(["active", "disabled"]).optional()),
  pay_rate: z
    .string()
    .transform((s) => {
      if (!s || s.trim() === "") return null;
      const cleaned = s.replace(/[$,\s]/g, "");
      const n = Number(cleaned);
      if (!Number.isFinite(n) || n < 0) return null;
      return Math.round(n * 100);
    })
    .optional(),
  // display_name applies to ALL employees now.
  // For shadow members it's their only name source.
  // For invited members it becomes an admin-controlled override that takes
  // precedence in memberDisplayName() — the employee's login profile name
  // is untouched so they don't notice a change from their end.
  display_name: z
    .string()
    .trim()
    .max(120, "Keep the name under 120 characters")
    .optional(),
  contact_email: z
    .string()
    .trim()
    .optional()
    .transform((s) => (s && s.length > 0 ? s.toLowerCase() : null))
    .refine(
      (s) => s === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
      "Enter a valid email address or leave blank",
    ),
  contact_phone: z
    .string()
    .trim()
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
  address: z
    .string()
    .trim()
    .max(300, "Keep the address under 300 characters")
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
  notes: z
    .string()
    .trim()
    .max(2000, "Keep notes under 2000 characters")
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
  accommodations: z
    .string()
    .trim()
    .max(2000, "Keep this under 2000 characters")
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
  // Why they were deactivated — stored in membership_admin_data (owner/admin
  // RLS), never on memberships where the whole team could read it.
  exit_reason: z
    .string()
    .trim()
    .max(500, "Keep the reason under 500 characters")
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
});

export type UpdateMemberState = {
  errors?: Partial<
    Record<
      | "role"
      | "status"
      | "pay_rate"
      | "display_name"
      | "contact_email"
      | "contact_phone"
      | "address"
      | "notes"
      | "accommodations"
      | "gst_registered"
      | "exit_reason"
      | "_form",
      string
    >
  >;
  done?: boolean;
  /** Something worth saying beyond "Saved": what a rate change reached. */
  notice?: string;
};

export async function updateMemberAction(
  memberId: string,
  _prev: UpdateMemberState,
  formData: FormData,
): Promise<UpdateMemberState> {
  const raw = {
    role: String(formData.get("role") ?? ""),
    // ABSENCE MUST SURVIVE. Three forms call this action and only the
    // employees edit dialog carries an engagement field; the Settings ›
    // Members table and the full-page edit form do not. Reading it as
    // toEngagement(null) would resolve to "employee" and silently move a
    // subcontractor back onto payroll the next time somebody changed their
    // phone number from the wrong screen. Undefined means "not being edited".
    engagement: formData.has("engagement")
      ? toEngagement(formData.get("engagement"))
      : undefined,
    status: String(formData.get("status") ?? ""),
    pay_rate: String(formData.get("pay_rate") ?? ""),
    display_name: String(formData.get("display_name") ?? ""),
    contact_email: String(formData.get("contact_email") ?? ""),
    contact_phone: String(formData.get("contact_phone") ?? ""),
    address: String(formData.get("address") ?? ""),
    notes: String(formData.get("notes") ?? ""),
    accommodations: String(formData.get("accommodations") ?? ""),
    exit_reason: String(formData.get("exit_reason") ?? ""),
  };

  const parsed = UpdateMemberSchema.safeParse(raw);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "_form");
      if (!errors[key]) errors[key] = issue.message;
    }
    return { errors };
  }

  const { membership, supabase } = await getActionContext();

  // Only owners can change other owners; admins can manage employees
  if (!["owner", "admin"].includes(membership.role)) {
    return { errors: { _form: "You don't have permission to manage members." } };
  }

  // Prevent self-demotion of the last owner
  if (parsed.data.role && parsed.data.role !== "owner") {
    const { data: target } = await supabase
      .from("memberships")
      .select("role")
      .eq("id", memberId)
      .single();

    if (target?.role === "owner") {
      const { count } = await supabase
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", membership.organization_id)
        .eq("role", "owner")
        .eq("status", "active");

      if ((count ?? 0) <= 1) {
        return { errors: { _form: "Cannot demote the last owner. Promote someone else first." } };
      }
    }
  }

  // Get previous state for audit. pay_rate_cents is RLS-locked from
  // end-user JWTs (migration 20260601040000), so we use the admin
  // client and add an explicit org filter as the ownership check.
  const adminForBefore = createSupabaseAdminClient();
  const { data: before } = await adminForBefore
    .from("memberships")
    .select("role, status, pay_rate_cents, profile_id, display_name, contact_email, contact_phone")
    .eq("id", memberId)
    .eq("organization_id", membership.organization_id)
    .single();

  if (!before) {
    return {
      errors: {
        _form: "Couldn't find this employee in your organization. Try refreshing the page.",
      },
    };
  }

  let priorGstRegistered: boolean | null = null;
  if (formData.has("gst_registered_present")) {
    const { data: taxData, error: taxDataError } = (await adminForBefore
      .from("membership_admin_data" as never)
      .select("gst_registered")
      .eq("membership_id" as never, memberId as never)
      .eq("organization_id" as never, membership.organization_id as never)
      .maybeSingle()) as unknown as {
      data: { gst_registered: boolean | null } | null;
      error: { message: string } | null;
    };
    if (taxDataError) {
      return { errors: { _form: `Couldn't read the contractor tax setting: ${taxDataError.message}` } };
    }
    priorGstRegistered = taxData?.gst_registered ?? false;
  }

  // PRIVILEGE-ESCALATION GUARD: only an OWNER may create or modify owners.
  // Without this an admin could promote themselves (or anyone) to owner, or
  // demote/edit an existing owner — the write below uses the service-role
  // client, so RLS does not backstop it. Blocks both directions: assigning the
  // owner role, and touching a member who is currently an owner.
  if (
    membership.role !== "owner" &&
    (parsed.data.role === "owner" || before.role === "owner")
  ) {
    return {
      errors: {
        _form: "Only an owner can assign or change the owner role.",
      },
    };
  }

  // DEACTIVATION GUARDS — server-side, because the write below is
  // service-role and RLS can't backstop it either. The UI hides the status
  // control for self, but hiding a control is not a permission model.
  if (parsed.data.status === "disabled") {
    if (memberId === membership.id) {
      return {
        errors: { _form: "You can't deactivate your own account." },
      };
    }
    // Mirror of the last-owner demotion guard above: it only fires on ROLE
    // changes, so without this a second owner (or a raw request) could set
    // the sole active owner to disabled and lock the org out of itself.
    if (before.role === "owner" && before.status === "active") {
      const { count } = await supabase
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", membership.organization_id)
        .eq("role", "owner")
        .eq("status", "active");
      if ((count ?? 0) <= 1) {
        return {
          errors: {
            _form:
              "Cannot deactivate the only active owner. Promote someone else to owner first.",
          },
        };
      }
    }
  }

  // The plan's cleaner limit, only when this save ADDS an active cleaner:
  // reactivating one, or moving an active office member onto the crew.
  // Editing someone already counted never trips it, so a company that is
  // over its limit can still fix a phone number or deactivate people.
  const roleAfter = parsed.data.role ?? before.role;
  const statusAfter = parsed.data.status ?? before.status;
  const wasCleaner = before.role === "employee" && before.status === "active";
  if (roleAfter === "employee" && statusAfter === "active" && !wasCleaner) {
    const seat = await checkCleanerSeat(adminForBefore, membership.organization_id);
    if (!seat.ok) return { errors: { _form: cleanerLimitMessage(seat) } };
  }

  // Build the memberships update payload (public-ish fields only).
  //
  // For shadow members, display_name is their canonical name.
  // For invited members, writing display_name here creates an admin override
  // that takes precedence in memberDisplayName() — the employee's own
  // profiles.full_name (their login identity) is left untouched.
  const updatePayload: Record<string, unknown> = {};
  if (parsed.data.role) updatePayload.role = parsed.data.role;
  // ABSENCE MUST SURVIVE, same discipline as engagement above: three forms
  // call this action and only the employees edit dialog carries capability
  // switches. Without the marker, saving a phone number from the Settings ›
  // Members table would read "no boxes ticked" and silently strip a
  // manager's access. The hidden capabilities_present field is the form
  // saying "I am the one that owns this decision".
  if (formData.has("capabilities_present")) {
    updatePayload.capabilities = capabilitiesFromForm(
      formData.getAll("capabilities").map((v) => String(v)),
    );
  }
  if (raw.engagement) updatePayload.engagement = raw.engagement;
  if (parsed.data.status) updatePayload.status = parsed.data.status;
  // Same presence test, for the same reason: every form that can set a wage
  // carries this field today, so behaviour is unchanged — but a future form
  // that doesn't must not be able to wipe someone's rate by omission.
  if (formData.has("pay_rate"))
    updatePayload.pay_rate_cents = parsed.data.pay_rate;

  // A changed rate says when it starts, and a lower one is confirmed
  // (src/lib/pay-rate-change.ts). Decided before anything is written.
  const oldRate = (before.pay_rate_cents as number | null) ?? null;
  const newRate = formData.has("pay_rate") ? (parsed.data.pay_rate ?? null) : oldRate;
  const rateChanged = newRate !== oldRate;
  let rateStart: { at: Date; backdated: boolean; scheduled: boolean } | null = null;
  if (rateChanged) {
    if (oldRate != null && newRate != null && newRate < oldRate && formData.get("pay_rate_lower_ok") !== "1") {
      return {
        errors: {
          pay_rate: `This lowers the rate from $${(oldRate / 100).toFixed(2)} to $${(newRate / 100).toFixed(2)}. Tick "Yes, lower the rate" to save it.`,
        },
      };
    }
    const tz = await getOrgTimezone(membership.organization_id);
    const now = new Date();
    const fromDate = String(formData.get("pay_rate_from") ?? "").trim();
    if (formData.get("pay_rate_from_mode") === "date" && fromDate === "") {
      return { errors: { pay_rate: "Pick the date the new rate starts from." } };
    }
    const start = effectiveFrom(
      fromDate,
      zonedYmd(now, tz),
      (ymd) => zonedMidnightUtc(ymd, tz),
      now,
    );
    if ("error" in start) return { errors: { pay_rate: start.error } };
    rateStart = start;
    // A change for a future day leaves today's rate alone: it is saved as a
    // scheduled change below and takes effect on its day.
    if (start.scheduled) delete updatePayload.pay_rate_cents;
  }
  const rateScheduled = Boolean(rateStart?.scheduled);
  if (parsed.data.display_name && parsed.data.display_name.length > 0) {
    updatePayload.display_name = parsed.data.display_name;
  }
  // ABSENCE MUST SURVIVE — the same rule as engagement, capabilities, and
  // the admin-data trio. These two were still on a `!== undefined` gate,
  // which NEVER holds: absence becomes "" at the top of this action and the
  // zod transform maps "" to null, and null !== undefined. So every save
  // from Settings › Members (a form carrying only role, pay rate, status)
  // nulled both fields. That is not just lost contact info: contact_email
  // is the key claimInvitation matches a shadow record on, so wiping it
  // turns the next invite into a duplicate person.
  if (formData.has("contact_email")) {
    updatePayload.contact_email = parsed.data.contact_email;
  }
  if (formData.has("contact_phone")) {
    updatePayload.contact_phone = parsed.data.contact_phone;
  }

  // Notes and address are stored in membership_admin_data (owner/admin-only
  // RLS) so the blanket memberships SELECT policy can't expose them to
  // employees querying the Supabase REST API directly.
  // ABSENCE MUST SURVIVE, same discipline as engagement and capabilities
  // above: the quick dialog and the Settings › Members table carry none of
  // these fields, and `String(formData.get(...) ?? "")` turns absence into
  // "" which the zod transform turns into null — so every dialog save was
  // silently WIPING notes, address, and accommodations. formData.has() is
  // the real "this form owns the field" test; the full-page form still
  // clears a field by submitting it empty.
  const adminDataPayload: Record<string, unknown> = {};
  if (formData.has("address")) adminDataPayload.address = parsed.data.address;
  if (formData.has("notes")) adminDataPayload.notes = parsed.data.notes;
  if (formData.has("accommodations"))
    adminDataPayload.accommodations = parsed.data.accommodations;
  if (formData.has("gst_registered_present")) {
    const gstRegistered = formData.get("gst_registered");
    if (gstRegistered !== null && gstRegistered !== "1") {
      return { errors: { gst_registered: "Invalid GST registration value." } };
    }
    adminDataPayload.gst_registered = gstRegistered === "1";
  }

  // The exit record. Each deactivation carries its own date and reason:
  // stamping on the active→disabled transition (an absent reason CLEARS the
  // old one — the quick dialog has no reason field, and a rehire-then-refire
  // must never resurrect last year's reason); editable while disabled; both
  // wiped the moment they're active again. The invite re-claim path clears
  // deactivated_at too (invitation-claim.ts).
  if (parsed.data.status === "disabled") {
    // !== "disabled", not === "active": an invited member deactivated
    // straight from the form deserves a dated exit record too.
    if (before.status !== "disabled") {
      updatePayload.deactivated_at = new Date().toISOString();
      adminDataPayload.exit_reason = parsed.data.exit_reason;
    } else if (formData.has("exit_reason")) {
      adminDataPayload.exit_reason = parsed.data.exit_reason;
    }
  } else if (parsed.data.status === "active" && before.status === "disabled") {
    updatePayload.deactivated_at = null;
    adminDataPayload.exit_reason = null;
  }

  if (
    Object.keys(updatePayload).length === 0 &&
    Object.keys(adminDataPayload).length === 0 &&
    // Scheduling a raise is a change even when nothing else on the form is.
    !rateScheduled
  ) {
    return { errors: { _form: "Nothing to update." } };
  }

  // Use the service-role admin client. The role check above (owner/admin) is
  // the authoritative gate; routing through admin keeps writes immune to any
  // future policy drift that could silently drop zero-row updates.
  const admin = createSupabaseAdminClient();

  if (Object.keys(updatePayload).length > 0) {
    const { data: updated, error } = await admin
      .from("memberships")
      .update(updatePayload)
      .eq("id", memberId)
      .eq("organization_id", membership.organization_id)
      .select("id, pay_rate_cents, role, status");

    if (error) {
      return { errors: { _form: error.message } };
    }

    // If zero rows were affected, the filter didn't match — surface a clear
    // error instead of a success toast with no visible change.
    if (!updated || updated.length === 0) {
      console.error(
        "[updateMember] zero rows affected",
        { memberId, organizationId: membership.organization_id, updatePayload },
      );
      return {
        errors: {
          _form:
            "Couldn't find this employee in your organization. Try refreshing the page.",
        },
      };
    }
  }

  // The rate is saved. What follows from it: unpaid shifts from the start
  // date take the new rate, and the change goes in the history.
  let rateNotice: string | null = null;
  if (rateChanged && rateStart && rateStart.scheduled) {
    try {
      await scheduleRateChange(admin, {
        organizationId: membership.organization_id,
        membershipId: memberId,
        oldRateCents: oldRate,
        newRateCents: newRate,
        from: rateStart.at,
        changedBy: membership.id,
      });
      const day = new Intl.DateTimeFormat("en-US", {
        timeZone: await getOrgTimezone(membership.organization_id),
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(rateStart.at);
      const fmt = (c: number | null) => (c == null ? "no rate" : `$${(c / 100).toFixed(2)}/hr`);
      rateNotice = `Scheduled: the rate changes from ${fmt(oldRate)} to ${fmt(newRate)} on ${day}. Shifts before then stay at ${fmt(oldRate)}.`;
    } catch (err) {
      console.error("[updateMember] scheduled rate not saved:", err);
      return {
        errors: {
          pay_rate:
            "The scheduled rate could not be saved, so the rate is unchanged. Try again; if it keeps happening, tell support.",
        },
      };
    }
  } else if (rateChanged && rateStart) {
    try {
      const plan = await applyRateChange(admin, {
        organizationId: membership.organization_id,
        membershipId: memberId,
        oldRateCents: oldRate,
        newRateCents: newRate,
        from: rateStart.at,
        backdated: rateStart.backdated,
        changedBy: membership.id,
      });
      if (newRate != null) {
        const name = memberDisplayName({
          display_name: (parsed.data.display_name || before.display_name) ?? null,
        });
        rateNotice = rateChangeNotice(plan, name, newRate);
      }
    } catch (err) {
      console.error("[updateMember] rate saved, shifts not re-priced:", err);
      return {
        errors: {
          pay_rate:
            "The new rate is saved, but some affected shifts or draft runs could not be updated. Don't finalize any affected draft period until this is resolved; retry or tell support.",
        },
      };
    }
  }

  if (Object.keys(adminDataPayload).length > 0) {
    const { error } = await (admin
      .from("membership_admin_data" as never)
      .upsert(
        {
          membership_id: memberId,
          organization_id: membership.organization_id,
          ...adminDataPayload,
          updated_at: new Date().toISOString(),
        } as never,
        { onConflict: "membership_id" },
      ) as unknown as Promise<{ error: { message: string } | null }>);
    if (error) return { errors: { _form: error.message } };
  }

  const action = parsed.data.status === "disabled" ? "deactivate" : "update";

  // Deactivation is an event, not a field edit: their future jobs need a
  // new cleaner, an open clock must stop, pending time off is moot. The
  // sweep handles all three and tells management what needs a human.
  let offboardSummary: Record<string, unknown> | null = null;
  if (parsed.data.status === "disabled" && before.status === "active") {
    const { sweepDeactivatedMember } = await import("@/lib/member-offboarding");
    const { memberDisplayName } = await import("@/lib/member-display");
    const sweep = await sweepDeactivatedMember(admin, {
      organizationId: membership.organization_id,
      membershipId: memberId,
      memberName: memberDisplayName({
        display_name:
          (parsed.data.display_name || before.display_name) ?? null,
      }),
    });
    offboardSummary = {
      unassigned_booking_ids: sweep.unassignedBookings.map((b) => b.id),
      closed_time_entry_id: sweep.closedEntryId,
      cancelled_pto_ids: sweep.cancelledPtoIds,
      pending_bonus_cents: sweep.pendingBonusCents,
      approved_future_pto: sweep.approvedFuturePtoCount,
    };
    if (sweep.closedEntryId) {
      await logAuditEvent({
        membership,
        action: "update",
        entity: "time_entry",
        entity_id: sweep.closedEntryId,
        before: { clock_out_at: null },
        after: { closed_by_offboarding: true, needs_review: true },
      });
    }
  }

  await logAuditEvent({
    membership,
    action,
    entity: "membership",
    entity_id: memberId,
    before: {
      ...before,
      ...(priorGstRegistered !== null ? { gst_registered: priorGstRegistered } : {}),
    },
    after: {
      ...updatePayload,
      ...adminDataPayload,
      ...(offboardSummary ? { offboard_sweep: offboardSummary } : {}),
    },
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/settings/members");
  revalidatePath("/app/bookings");
  revalidatePath("/app/timesheets", "page");
  revalidatePath("/app/payroll", "layout");

  return rateNotice ? { done: true, notice: rateNotice } : { done: true };
}

/* ------------------------------------------------------------------ */
/*  Permanently delete a disabled employee                             */
/*                                                                     */
/*  Guards:                                                            */
/*   - viewer must be owner (not just admin)                          */
/*   - target must be disabled (not active / invited)                 */
/*   - cannot delete yourself                                          */
/*   - employees with payroll run entries are RESTRICT-blocked by DB; */
/*     we catch that FK error and surface a friendly message.          */
/* ------------------------------------------------------------------ */

// Return state for both delete actions. useActionState propagates
// thrown errors to the error boundary, which manifests in production
// as the generic "An error occurred in the Server Components render"
// digest message — we hit that 2026-06-01 from the payroll-guard
// throw on a member with historical payroll. Returning state instead
// keeps the failure inside the form where it can be rendered nicely.
// Only `redirect()` is allowed to throw (it's control flow that Next
// expects to throw NEXT_REDIRECT).
export type DeleteEmployeeState = { error?: string } | undefined;

export async function deleteEmployeeAction(
  _prev: DeleteEmployeeState,
  formData: FormData,
): Promise<DeleteEmployeeState> {
  const targetId = String(formData.get("id") ?? "").trim();
  if (!targetId) return { error: "Missing employee id." };

  const { membership } = await getActionContext();

  if (membership.role !== "owner") {
    return { error: "Only owners can permanently delete employees." };
  }

  if (targetId === membership.id) {
    return { error: "You cannot delete your own account." };
  }

  const admin = createSupabaseAdminClient();

  // Verify the target is disabled and belongs to this org
  const { data: target } = (await admin
    .from("memberships")
    .select("id, status, display_name")
    .eq("id", targetId)
    .eq("organization_id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: { id: string; status: string; display_name: string | null } | null;
  };

  if (!target) return { error: "Employee not found." };
  if (target.status !== "disabled") {
    return {
      error: "Only disabled employees can be deleted. Deactivate them first.",
    };
  }

  // Her shifts and bonuses would be deleted with her (member-history.ts).
  try {
    const kept = workHistoryRefusal(
      target.display_name ?? "This employee",
      await readWorkHistory(admin, membership.organization_id, targetId),
    );
    if (kept) return { error: kept };
  } catch (err) {
    console.error("[employees] delete: work-history check failed:", err);
    return { error: "Couldn't check this employee's work history, so nothing was deleted. Try again." };
  }

  // 23503 (payroll rows reference her) is the one error this delete
  // expects; the action runs fail-closed, so it is let through to the
  // message below instead of rejecting.
  const { error } = await allowDbErrors(
    ["23503"],
    admin
      .from("memberships")
      .delete()
      .eq("id", targetId)
      .eq("organization_id", membership.organization_id),
  );

  if (error) {
    // payroll_run_entries has ON DELETE RESTRICT — surface a helpful message
    if (
      error.message.includes("payroll_run_entries") ||
      error.code === "23503"
    ) {
      return {
        error:
          "This employee has shifts or payroll records and cannot be permanently deleted. " +
          "Keep them deactivated to preserve that history.",
      };
    }
    return { error: error.message };
  }

  await logAuditEvent({
    membership,
    action: "delete",
    entity: "membership",
    entity_id: targetId,
    before: { id: targetId, status: "disabled" },
    after: null,
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/settings/members");
  redirect("/app/employees");
}

/* ------------------------------------------------------------------ */
/*  Create a shadow employee (no invite, no login)                     */
/*                                                                     */
/*  For family members / subs / anyone who does the work but doesn't   */
/*  need app access. The row has NULL profile_id, so no auth path      */
/*  exists — they simply appear as a selectable employee across the    */
/*  app (bookings, timesheets, payroll) with their display_name.       */
/* ------------------------------------------------------------------ */

export type ManualEmployeeFormState = {
  errors?: Partial<Record<
    "display_name" | "role" | "pay_rate" | "contact_email" | "contact_phone" | "_form",
    string
  >>;
  values?: {
    display_name?: string;
    role?: string;
    engagement?: string;
    pay_rate?: string;
    contact_email?: string;
    contact_phone?: string;
  };
  done?: boolean;
};

const ManualEmployeeSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(1, "Name is required")
    .max(120, "Keep the name under 120 characters"),
  role: z.enum(["employee", "manager", "admin"]).catch("employee"),
  pay_rate_cents: z
    .string()
    .trim()
    .optional()
    .transform((s) => {
      if (!s) return null;
      const n = Number(s.replace(/[$,\s]/g, ""));
      if (!Number.isFinite(n) || n < 0) return null;
      return Math.round(n * 100);
    }),
  contact_email: z
    .string()
    .trim()
    .optional()
    .transform((s) => (s && s.length > 0 ? s.toLowerCase() : null))
    .refine(
      (s) => s === null || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s),
      "Enter a valid email address or leave blank",
    ),
  contact_phone: z
    .string()
    .trim()
    .optional()
    .transform((s) => (s && s.length > 0 ? s : null)),
});

export async function createManualEmployeeAction(
  _prev: ManualEmployeeFormState,
  formData: FormData,
): Promise<ManualEmployeeFormState> {
  const raw = {
    display_name: String(formData.get("display_name") ?? ""),
    role: String(formData.get("role") ?? "employee"),
    engagement: toEngagement(formData.get("engagement")),
    pay_rate: String(formData.get("pay_rate") ?? ""),
    contact_email: String(formData.get("contact_email") ?? ""),
    contact_phone: String(formData.get("contact_phone") ?? ""),
  };

  const parsed = ManualEmployeeSchema.safeParse({
    display_name: raw.display_name,
    role: raw.role,
    pay_rate_cents: raw.pay_rate,
    contact_email: raw.contact_email,
    contact_phone: raw.contact_phone,
  });

  if (!parsed.success) {
    const errors: ManualEmployeeFormState["errors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as keyof NonNullable<
        ManualEmployeeFormState["errors"]
      >;
      // Normalize zod's field name back to the form field name.
      const mapped = key === ("pay_rate_cents" as never) ? "pay_rate" : key;
      if (!errors[mapped]) errors[mapped] = issue.message;
    }
    return { errors, values: raw };
  }

  const { membership } = await getActionContext();

  if (!["owner", "admin"].includes(membership.role)) {
    return {
      errors: { _form: "Only owners and admins can add employees." },
      values: raw,
    };
  }

  const admin = createSupabaseAdminClient();

  if (parsed.data.role === "employee") {
    const seat = await checkCleanerSeat(admin, membership.organization_id);
    if (!seat.ok) return { errors: { _form: cleanerLimitMessage(seat) }, values: raw };
  }

  const { data: inserted, error } = (await admin
    .from("memberships")
    .insert({
      organization_id: membership.organization_id,
      profile_id: null,
      role: parsed.data.role,
      // The dialog's employee/subcontractor picker. This was read into `raw`
      // and then dropped from the insert for months — every manually added
      // person became an employee and landed in payroll regardless of the
      // selection.
      engagement: raw.engagement,
      status: "active",
      pay_rate_cents: parsed.data.pay_rate_cents,
      display_name: parsed.data.display_name,
      contact_email: parsed.data.contact_email,
      contact_phone: parsed.data.contact_phone,
    } as never)
    .select("id")
    .single()) as unknown as {
    data: { id: string } | null;
    error: { message: string } | null;
  };

  if (error || !inserted) {
    return {
      errors: { _form: error?.message ?? "Could not add employee." },
      values: raw,
    };
  }

  await logAuditEvent({
    membership,
    action: "create",
    entity: "membership",
    entity_id: inserted.id,
    after: {
      display_name: parsed.data.display_name,
      role: parsed.data.role,
      engagement: raw.engagement,
      pay_rate_cents: parsed.data.pay_rate_cents,
      manual: true,
    },
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/timesheets");
  revalidatePath("/app/payroll");

  return { done: true };
}

/* ------------------------------------------------------------------ */
/*  Force-remove employee (hard delete, including auth account)        */
/* ------------------------------------------------------------------ */

/**
 * Owner-only nuclear delete. Bypasses the "must be disabled first"
 * guardrail and best-effort wipes the underlying auth.users row too.
 *
 * Use cases:
 *   - The auth account got wiped from the Supabase dashboard but the
 *     membership row is still hanging around (orphaned profile_id with
 *     no profile behind it). Happens when someone cleans up via SQL or
 *     the Auth dashboard without going through /app/employees first.
 *   - An invited member never accepted, their state is mangled, and you
 *     just want a clean slate to re-invite the same email.
 *
 * Differs from deleteEmployeeAction:
 *   - No status='disabled' precondition
 *   - Tries to delete the auth user too (best-effort — if the dashboard
 *     already removed it, the 404 is swallowed silently)
 *   - Same payroll-history guardrail though: if payroll_run_entries
 *     reference this membership, the delete is blocked because dropping
 *     the row would corrupt historical payroll.
 *
 * The recipe for "Mariya can't reset her password, let's nuke her account":
 *   1. Owner clicks Force remove → membership gone, audit row written
 *   2. (Optional, if auth still existed) auth.users.delete_user runs
 *   3. Owner re-invites the same email → fresh signup flow → done.
 */
export async function forceDeleteEmployeeAction(
  _prev: DeleteEmployeeState,
  formData: FormData,
): Promise<DeleteEmployeeState> {
  const targetId = String(formData.get("id") ?? "").trim();
  if (!targetId) return { error: "Missing employee id." };

  const { membership } = await getActionContext();

  if (membership.role !== "owner") {
    return { error: "Only owners can force-remove employees." };
  }

  if (targetId === membership.id) {
    return { error: "You cannot remove your own account." };
  }

  const admin = createSupabaseAdminClient();

  const { data: target } = (await admin
    .from("memberships")
    .select("id, status, display_name, profile_id, contact_email")
    .eq("id", targetId)
    .eq("organization_id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: {
      id: string;
      status: string;
      display_name: string | null;
      profile_id: string | null;
      contact_email: string | null;
    } | null;
  };

  if (!target) return { error: "Employee not found." };

  // Before anything is removed. The login is deleted first below, and that
  // delete cascades to the membership and on to her shifts, so a refusal
  // any later than this arrives after the login is already gone.
  try {
    const kept = workHistoryRefusal(
      target.display_name ?? "This employee",
      await readWorkHistory(admin, membership.organization_id, targetId),
      { stuckLogin: true },
    );
    if (kept) return { error: kept };
  } catch (err) {
    console.error("[force-delete] work-history check failed:", err);
    return { error: "Couldn't check this employee's work history, so nothing was removed. Try again." };
  }

  // Best-effort: wipe the auth.users row tied to this membership. The
  // dashboard-delete path that prompted this feature already removed
  // it, so a "user not found" response is the expected normal case.
  // Any unexpected error is logged but doesn't block the membership
  // delete — orphan cleanup is the whole point of this action.
  // ...unless the same login also belongs to ANOTHER company. Deleting it
  // cascades through profiles to every membership it has, so one company's
  // owner could remove a person from a company they have nothing to do with.
  // Then only this company's membership goes (below) and the login stays.
  // Same guard generateRecoveryLinkAction has had all along.
  let loginUsedElsewhere = false;
  if (target.profile_id) {
    const { count: elsewhere } = (await admin
      .from("memberships")
      .select("id", { count: "exact", head: true })
      .eq("profile_id", target.profile_id)
      .neq("organization_id", membership.organization_id)) as unknown as { count: number | null };
    loginUsedElsewhere = (elsewhere ?? 0) > 0;
  }
  if (target.profile_id && !loginUsedElsewhere) {
    try {
      const { error: authErr } = await admin.auth.admin.deleteUser(
        target.profile_id,
      );
      if (authErr && !/not.*found|user.*deleted/i.test(authErr.message)) {
        console.error("[force-delete] auth.users delete failed:", authErr.message);
      }
    } catch (err) {
      console.error("[force-delete] auth.users delete threw:", err);
    }
  }

  // 23503 (payroll rows reference her) is the one error this delete
  // expects; the action runs fail-closed, so it is let through to the
  // message below instead of rejecting.
  const { error } = await allowDbErrors(
    ["23503"],
    admin
      .from("memberships")
      .delete()
      .eq("id", targetId)
      .eq("organization_id", membership.organization_id),
  );

  if (error) {
    // Same payroll guard as the normal delete — protect historical
    // pay records even in the force path.
    if (
      error.message.includes("payroll_run_entries") ||
      error.code === "23503"
    ) {
      return {
        error:
          "This employee has shifts or payroll records and cannot be force-removed. " +
          "Keep them deactivated to preserve that history.",
      };
    }
    return { error: error.message };
  }

  await logAuditEvent({
    membership,
    action: "delete",
    entity: "membership",
    entity_id: targetId,
    before: {
      id: targetId,
      status: target.status,
      display_name: target.display_name,
      contact_email: target.contact_email,
      force_removed: true,
      auth_user_also_deleted: Boolean(target.profile_id),
    },
    after: null,
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/settings/members");
  redirect("/app/employees");
}

/* ------------------------------------------------------------------ */
/*  Generate password recovery link (emergency owner/admin override)   */
/* ------------------------------------------------------------------ */

export type GenerateRecoveryLinkResult =
  | { ok: true; url: string; email: string; expires_in_minutes: number }
  | { ok: false; error: string };

/**
 * Mint a single-use password recovery link for a member and return it
 * so the owner/admin can hand-deliver it (text, DM, in-person) without
 * relying on email. Bypasses Supabase's per-email/per-hour reset rate
 * limit, which is the whole reason this exists — when an employee
 * can't reset and we've already burned our hour's allotment of emails,
 * the owner can still get them in.
 *
 * Security notes:
 *   - Owner/admin only. Same gate as the edit page.
 *   - Always audited as `generate_recovery_link` — the row records
 *     who issued the link and for whom. Hijacking an account this
 *     way is *possible* but never *invisible*.
 *   - Returns a URL pointing at our own /auth/callback?token_hash=...
 *     route (not Supabase's verify URL) so the Site URL allowlist
 *     can't strip the post-verify redirect. The callback then routes
 *     to /reset-password where the member sets a new password.
 *   - The token is single-use and expires in ~1 hour (Supabase default).
 *   - Shadow employees (no profile_id, manual-add only) have no auth
 *     account to recover; we surface a clean error instead of throwing.
 */
export async function generateRecoveryLinkAction(
  memberId: string,
): Promise<GenerateRecoveryLinkResult> {
  const { membership } = await getActionContext();

  if (!["owner", "admin"].includes(membership.role)) {
    return {
      ok: false,
      error: "Only owners and admins can generate recovery links.",
    };
  }

  const admin = createSupabaseAdminClient();

  // Resolve the target membership in the caller's org. Cross-org access
  // is impossible because we filter on organization_id explicitly.
  const { data: target } = (await admin
    .from("memberships")
    .select("id, organization_id, profile_id, role, display_name, profile:profiles(full_name)")
    .eq("id", memberId)
    .eq("organization_id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: {
      id: string;
      organization_id: string;
      profile_id: string | null;
      role: string;
      display_name: string | null;
      profile: { full_name: string | null } | null;
    } | null;
  };

  if (!target) {
    return { ok: false, error: "Employee not found in your organization." };
  }
  // A recovery link is the account. Two lines the caller's role didn't
  // draw until 2026-09-13: an admin cannot mint one for an owner (that is
  // admin → owner in two clicks), and nobody mints one for a login that
  // also belongs to another workspace — the token is the auth user's, and
  // it would open that other workspace too.
  if (target.role === "owner" && membership.role !== "owner") {
    return {
      ok: false,
      error: "Only an owner can generate a recovery link for an owner.",
    };
  }
  if (target.profile_id) {
    const { count: elsewhere } = (await admin
      .from("memberships")
      .select("id", { count: "exact", head: true })
      .eq("profile_id", target.profile_id)
      .neq("organization_id", membership.organization_id)) as unknown as { count: number | null };
    if ((elsewhere ?? 0) > 0) {
      return {
        ok: false,
        error:
          "This login also belongs to another workspace, so a reset link minted here would open that one too. Ask them to use Forgot password on the sign-in page instead.",
      };
    }
  }

  if (!target.profile_id) {
    return {
      ok: false,
      error:
        "This employee was added manually and doesn't have a login account, so there's no password to reset. Send them an invitation instead.",
    };
  }

  // Look up their actual auth email — contact_email on memberships is
  // an editable display field and may not match the account email.
  const { data: authUser, error: authErr } = await admin.auth.admin.getUserById(
    target.profile_id,
  );
  if (authErr || !authUser.user?.email) {
    return {
      ok: false,
      error:
        authErr?.message ??
        "Couldn't look up this employee's login email. They may need to re-invite.",
    };
  }

  const email = authUser.user.email;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://sollos3.com";

  // generateLink with type='recovery' mints a recovery token but doesn't
  // send the email (admin API path). We grab `hashed_token` from the
  // response and build our own callback URL — Supabase's `action_link`
  // routes through /auth/v1/verify which redirects to the Site URL
  // allowlist, and any mismatch silently falls back to the bare site
  // URL (we saw exactly this 2026-06-01 when the curl-built link came
  // back with redirect_to=https://sollos3.com instead of the callback
  // path we asked for). Building our own URL sidesteps that whole class
  // of misconfig.
  const { data: linkData, error: linkErr } = (await admin.auth.admin.generateLink({
    type: "recovery",
    email,
  })) as unknown as {
    data: {
      properties: { hashed_token: string } | null;
    } | null;
    error: { message: string } | null;
  };

  if (linkErr || !linkData?.properties?.hashed_token) {
    return {
      ok: false,
      error: linkErr?.message ?? "Couldn't mint a recovery token. Try again.",
    };
  }

  const url = `${siteUrl}/auth/callback?token_hash=${linkData.properties.hashed_token}&type=recovery`;

  await logAuditEvent({
    membership,
    action: "generate_recovery_link",
    entity: "membership",
    entity_id: target.id,
    after: {
      // Hashed token NOT logged — would defeat the audit purpose of
      // showing _that_ a link was issued without making the log itself
      // an account-hijacking tool. Email + member name are enough to
      // reconstruct who got recovery access.
      email,
      member_name: target.display_name ?? target.profile?.full_name ?? null,
    },
  });

  return {
    ok: true,
    url,
    email,
    // Supabase recovery tokens default to 1 hour. Surfaced in the UI
    // so the admin knows how urgent the hand-off is.
    expires_in_minutes: 60,
  };
}

/**
 * Cancel a pay rate change that is scheduled and has not taken effect yet.
 * Owners and admins only. A change already applied is history and stays.
 */
export async function cancelScheduledRateAction(
  changeId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { membership } = await getActionContext();
  if (!["owner", "admin"].includes(membership.role)) {
    return { ok: false, error: "Only owners and admins can change pay rates." };
  }
  const admin = createSupabaseAdminClient();
  const { data, error } = (await admin
    .from("pay_rate_changes" as never)
    .delete()
    .eq("id" as never, changeId as never)
    .eq("organization_id" as never, membership.organization_id as never)
    .eq("scheduled" as never, true as never)
    .is("applied_at" as never, null as never)
    .select("id, membership_id, new_rate_cents")) as unknown as {
    data: Array<{ id: string; membership_id: string; new_rate_cents: number | null }> | null;
    error: { message: string } | null;
  };
  if (error) return { ok: false, error: error.message };
  if (!data?.length) {
    return { ok: false, error: "That change has already taken effect, or was already cancelled." };
  }
  await logAuditEvent({
    membership,
    action: "update",
    entity: "membership",
    entity_id: data[0].membership_id,
    after: { scheduled_rate_cancelled: data[0].new_rate_cents },
  });
  revalidatePath(`/app/employees/${data[0].membership_id}`);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  Last working day                                                   */
/* ------------------------------------------------------------------ */

export type LastWorkingDayResult =
  | { ok: true; lastDay: string | null; removed: Array<{ id: string; scheduled_at: string }> }
  | { ok: false; error: string };

/**
 * Set (or clear) the last date someone works. From then on the database
 * refuses them on any visit after it (migration 20261124010000), and
 * setting it takes them off every open visit after it now, each marked
 * "Needs cover" so the office sees what to re-staff.
 *
 * Svitlana, 2026-11-23: a cleaner finishing December 18 had to stay active
 * (she still works until then), so nothing stopped her being put on visits
 * in January.
 */
export async function setLastWorkingDayAction(
  memberId: string,
  lastDayInput: string | null,
): Promise<LastWorkingDayResult> {
  const { membership } = await getActionContext();
  if (membership.role !== "owner" && membership.role !== "admin") {
    return { ok: false, error: "Only owners and admins can set a last working day." };
  }
  const lastDay = (lastDayInput ?? "").trim() || null;
  if (lastDay !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay) || Number.isNaN(Date.parse(`${lastDay}T12:00:00Z`)))) {
    return { ok: false, error: "Pick a date." };
  }

  const admin = createSupabaseAdminClient();
  const { data: member, error: readErr } = (await admin
    .from("memberships")
    .select("id, status, last_working_day" as never)
    .eq("id", memberId)
    .eq("organization_id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: { id: string; status: string; last_working_day: string | null } | null;
    error: { message: string } | null;
  };
  if (readErr) return { ok: false, error: readErr.message };
  if (!member) return { ok: false, error: "Employee not found." };

  const { error: updErr } = await admin
    .from("memberships")
    .update({ last_working_day: lastDay } as never)
    .eq("id", memberId)
    .eq("organization_id", membership.organization_id);
  if (updErr) return { ok: false, error: updErr.message };

  let removed: Array<{ id: string; scheduled_at: string }> = [];
  if (lastDay) {
    const { data, error } = (await admin.rpc("take_member_off_after_last_day" as never, {
      p_organization_id: membership.organization_id,
      p_membership_id: memberId,
    } as never)) as unknown as {
      data: Array<{ booking_id: string; scheduled_at: string }> | null;
      error: { message: string } | null;
    };
    if (error) {
      return {
        ok: false,
        error: `The date is saved, but taking them off the visits after it failed: ${error.message}. Save the date again to retry.`,
      };
    }
    removed = (data ?? []).map((r) => ({ id: r.booking_id, scheduled_at: r.scheduled_at }));
  }

  await logAuditEvent({
    membership,
    action: "update",
    entity: "membership",
    entity_id: memberId,
    before: { last_working_day: member.last_working_day },
    after: { last_working_day: lastDay, visits_taken_off: removed.length },
  });

  // Their job states, and the company's and their own calendars, follow.
  if (removed.length > 0) {
    const ids = removed.map((r) => r.id);
    const { after } = await import("next/server");
    after(async () => {
      try {
        const { syncJob } = await import("@/lib/job-sync");
        for (const id of ids) await syncJob(id, "last_working_day");
        const { resyncBookingCalendarsPaced } = await import("@/lib/booking-calendar-sync");
        await resyncBookingCalendarsPaced(ids);
      } catch (err) {
        console.error("[employees] follow-up after last working day failed:", err);
      }
    });
  }

  revalidatePath(`/app/employees/${memberId}`);
  revalidatePath(`/app/employees/${memberId}/edit`);
  revalidatePath("/app/bookings");
  revalidatePath("/app/scheduling");
  return { ok: true, lastDay, removed };
}
