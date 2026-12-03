"use server";

import { revalidatePath } from "next/cache";
import { requireActionMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { updateOrgTimezoneAction } from "@/app/app/settings/timezone/actions";
import {
  saveCurrencyAction,
  saveTaxDefaultsAction,
} from "@/app/app/settings/currency/actions";
import { createServiceTypeAction } from "@/app/app/settings/services/actions";
import { createClientAction } from "@/app/app/clients/actions";
import { createBookingAction } from "@/app/app/bookings/actions";
import { sendInvitationAction } from "@/app/app/employees/actions";
import { applyAutomationPresetAction } from "@/app/app/settings/automations/actions";

/**
 * The setup guide's saves.
 *
 * Every one of these is a thin wrapper round the action the full page
 * already uses: the guide's small forms must not become a second place
 * where a time zone, a service, a client, a booking or an invitation is
 * written, with its own slightly different rules. So these build the same
 * FormData the big forms post and hand it to the same functions; the
 * permission checks, validation, audit entries and gates all happen there.
 */

export type GuideResult = { ok: true } | { ok: false; error: string };

const fail = (error: string): GuideResult => ({ ok: false, error });

function fd(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

function firstError(errors: Record<string, string | undefined> | undefined): string | null {
  if (!errors) return null;
  return errors._form ?? Object.values(errors).find(Boolean) ?? null;
}

/**
 * The actions behind the full pages finish with redirect(), which throws.
 * Inside the guide a redirect means "saved", and the guide decides where to
 * go next.
 */
function isRedirect(err: unknown): boolean {
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) return true;
  // The test stand-in for next/navigation throws a plain Error.
  return err instanceof Error && err.message.startsWith("redirected to ");
}

// ── Step 1: your company ────────────────────────────────────────────────

export async function saveCompanyBasicsAction(input: {
  timezone: string;
  currency: string;
  taxRate: string;
  taxLabel: string;
}): Promise<GuideResult> {
  const tz = await updateOrgTimezoneAction({}, fd({ timezone: input.timezone }));
  if (tz.error) return fail(tz.error);

  const cur = await saveCurrencyAction({}, fd({ currency_code: input.currency }));
  const curErr = firstError(cur.errors);
  if (curErr) return fail(curErr);

  const tax = await saveTaxDefaultsAction(
    {},
    fd({ tax_rate: input.taxRate, tax_label: input.taxLabel }),
  );
  const taxErr = firstError(tax.errors);
  if (taxErr) return fail(taxErr);

  revalidatePath("/app/setup");
  return { ok: true };
}

// ── Step 2: your services ───────────────────────────────────────────────

export type GuideServiceRow = {
  name: string;
  category: string;
  minutes: string;
  price: string;
};

export async function saveServicesAction(
  rows: GuideServiceRow[],
): Promise<GuideResult & { saved?: number }> {
  const wanted = rows.filter((r) => r.name.trim() !== "").slice(0, 20);
  let saved = 0;
  for (const [i, r] of wanted.entries()) {
    const res = await createServiceTypeAction(
      {},
      fd({
        category: r.category || "other",
        name: r.name.trim(),
        description: "",
        default_duration_minutes: r.minutes,
        default_price_cents: r.price.trim(),
        color: "",
        sort_order: String(10 * (i + 1)),
        is_active: "on",
      }),
    );
    const err = firstError(res.errors);
    if (err) {
      revalidatePath("/app/setup");
      return {
        ok: false,
        // Rows before this one are saved; say which one stopped it.
        error: `${r.name.trim()}: ${err}`,
        saved,
      };
    }
    saved++;
  }
  revalidatePath("/app/setup");
  return { ok: true, saved };
}

// ── Step 3: your first client ───────────────────────────────────────────

export async function saveFirstClientAction(input: {
  name: string;
  phone: string;
  email: string;
  address: string;
}): Promise<GuideResult> {
  try {
    const res = await createClientAction(
      {},
      fd({
        name: input.name,
        phone: input.phone,
        email: input.email,
        address: input.address,
      }),
    );
    const err = firstError(res.errors as Record<string, string | undefined> | undefined);
    return fail(err ?? "That client couldn't be saved. Try again.");
  } catch (err) {
    // createClientAction redirects when it has saved.
    if (!isRedirect(err)) throw err;
    revalidatePath("/app/setup");
    return { ok: true };
  }
}

// ── Step 4: your first job ──────────────────────────────────────────────

export async function saveFirstBookingAction(input: {
  clientId: string;
  serviceId: string;
  /** datetime-local value, read in the company's time zone. */
  when: string;
  minutes: string;
  price: string;
  free: boolean;
  assignedTo: string;
}): Promise<GuideResult> {
  const membership = await requireActionMembership(["owner", "admin"]);
  const admin = createSupabaseAdminClient();

  // Said here in the guide's own words: the booking form's rule is the same
  // (a confirmed job has a price or is marked free), but a blank box reaches
  // it as "Enter a valid dollar amount", which doesn't say what to do.
  if (!input.free && input.price.trim() === "") {
    return fail('Set a price, or tick "This one is free".');
  }

  // The service's category and name, and the client's address, are looked up
  // here rather than trusted from the browser: the booking row keeps a copy
  // of each.
  const [{ data: service }, { data: client }] = await Promise.all([
    admin
      .from("service_types" as never)
      .select("id, name, category")
      .eq("id" as never, input.serviceId)
      .eq("organization_id" as never, membership.organization_id)
      .maybeSingle() as unknown as Promise<{
      data: { id: string; name: string; category: string } | null;
    }>,
    admin
      .from("clients")
      .select("id, address")
      .eq("id", input.clientId)
      .eq("organization_id", membership.organization_id)
      .maybeSingle() as unknown as Promise<{
      data: { id: string; address: string | null } | null;
    }>,
  ]);
  if (!service) return fail("Pick one of your services.");
  if (!client) return fail("Pick one of your clients.");

  const form = fd({
    client_id: client.id,
    assigned_to: input.assignedTo,
    scheduled_at: input.when,
    duration_minutes: input.minutes,
    service_type: service.category,
    service_type_id: service.id,
    service_type_label: service.name,
    status: "confirmed",
    total_cents: input.free ? "0" : input.price.trim(),
    address: client.address ?? "",
    notes: "",
    // Answers with a result instead of redirecting, as the calendar's side
    // panel does.
    _source: "calendar",
  });
  if (input.free) form.set("is_free", "on");

  try {
    const res = await createBookingAction({}, form);
    if ((res.values as Record<string, string> | undefined)?._done === "1") {
      revalidatePath("/app/setup");
      return { ok: true };
    }
    const err = firstError(res.errors as Record<string, string | undefined> | undefined);
    return fail(err ?? "That job couldn't be saved. Try again.");
  } catch (err) {
    if (!isRedirect(err)) throw err;
    revalidatePath("/app/setup");
    return { ok: true };
  }
}

// ── Step 5: your team ───────────────────────────────────────────────────

export type GuideInviteRow = { name: string; email: string; role: string };

export async function sendInvitesAction(rows: GuideInviteRow[]): Promise<
  GuideResult & { sent?: number; emailProblem?: boolean }
> {
  const wanted = rows.filter((r) => r.email.trim() !== "" || r.name.trim() !== "").slice(0, 10);
  let sent = 0;
  let emailProblem = false;
  for (const r of wanted) {
    const res = await sendInvitationAction(
      {},
      fd({ name: r.name, email: r.email, role: r.role || "employee", pay_rate: "" }),
    );
    const err = firstError(res.errors as Record<string, string | undefined> | undefined);
    if (err) {
      revalidatePath("/app/setup");
      return { ok: false, error: `${r.name.trim() || r.email.trim()}: ${err}`, sent };
    }
    if ((res.values as Record<string, string> | undefined)?._emailSent !== "1") emailProblem = true;
    sent++;
  }
  revalidatePath("/app/setup");
  return { ok: true, sent, emailProblem };
}

// ── Step 6: what clients hear ───────────────────────────────────────────

export async function chooseClientMessagesAction(
  choice: "essentials" | "custom",
): Promise<GuideResult> {
  await requireActionMembership(["owner", "admin"]);
  await applyAutomationPresetAction(fd({ preset: choice }));
  revalidatePath("/app/setup");
  return { ok: true };
}
