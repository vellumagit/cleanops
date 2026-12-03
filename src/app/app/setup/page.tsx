import { requireMembership } from "@/lib/auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { COMMON_TIMEZONES } from "@/lib/org-timezone";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import { GUIDE_STEPS, type GuideStepKey } from "./guide-steps";
import { SetupGuide, type GuideData } from "./setup-guide";
import { SetupHub, type HubStatus } from "./setup-hub";

export const metadata = { title: "Setup guide" };

/** The zone every new company is created on, until the owner picks. */
const SIGNUP_DEFAULT_TZ = "America/Toronto";

/** Tomorrow's date, YYYY-MM-DD, in the given zone. */
function tomorrowIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(
    new Date(Date.now() + 24 * 60 * 60 * 1000),
  );
}

/**
 * The setup guide.
 *
 *   /app/setup            a fresh company starts the guided steps; everyone
 *                         else gets the overview
 *   /app/setup?step=3     one guided step (7 = the finish screen)
 *   /app/setup?view=all   the overview: the guided steps and "set up the rest"
 *
 * It used to be a checklist of links that redirected to the dashboard for
 * good once setup was marked finished. It stays open now: Help links here,
 * and a company that skipped everything on day one can still be walked
 * through it in month three.
 */
export default async function SetupPage({
  searchParams,
}: {
  searchParams?: Promise<{ step?: string | string[]; view?: string | string[] }>;
}) {
  const membership = await requireMembership(["owner", "admin"]);
  const orgId = membership.organization_id;
  const sp = (await searchParams) ?? {};
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

  // Read with the service key, after the role check above, and always
  // scoped to this company.
  const admin = createSupabaseAdminClient();
  const count = (table: string, extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    const q = base(table);
    return (extra ? extra(q) : q) as unknown as Promise<{ count: number | null }>;
  };
  function base(table: string) {
    return admin
      .from(table as never)
      .select("id", { count: "exact", head: true })
      .eq("organization_id" as never, orgId);
  }

  const [
    orgRes,
    profileRes,
    servicesRes,
    clientsRes,
    clientCount,
    bookingCount,
    invoiceCount,
    membersRes,
    inviteCount,
    checklistCount,
    seriesCount,
    formCount,
    squareCount,
    bookingPageRes,
  ] = await Promise.all([
    admin
      .from("organizations")
      .select(
        "timezone, currency_code, default_tax_rate_bps, default_tax_label, onboarding_completed_at, logo_url, brand_color, default_payment_instructions, automations_enabled, automation_settings, pay_schedule, sms_enabled, stripe_account_id, stripe_charges_enabled, invoice_auto_send_enabled" as never,
      )
      .eq("id", orgId)
      .maybeSingle() as unknown as Promise<{
      data: {
        timezone: string | null;
        currency_code: string | null;
        default_tax_rate_bps: number | null;
        default_tax_label: string | null;
        onboarding_completed_at: string | null;
        logo_url: string | null;
        brand_color: string | null;
        default_payment_instructions: string | null;
        automations_enabled: boolean | null;
        automation_settings: Record<string, { enabled?: boolean }> | null;
        pay_schedule: string | null;
        sms_enabled: boolean | null;
        stripe_account_id: string | null;
        stripe_charges_enabled: boolean | null;
        invoice_auto_send_enabled: boolean | null;
      } | null;
    }>,
    admin.from("profiles").select("full_name").eq("id", membership.profile_id).maybeSingle(),
    admin
      .from("service_types" as never)
      .select("id, name, default_duration_minutes, default_price_cents")
      .eq("organization_id" as never, orgId)
      .eq("is_active" as never, true)
      .order("sort_order" as never, { ascending: true })
      .order("name" as never, { ascending: true }) as unknown as Promise<{
      data: Array<{
        id: string;
        name: string;
        default_duration_minutes: number | null;
        default_price_cents: number | null;
      }> | null;
    }>,
    admin
      .from("clients")
      .select("id, name")
      .eq("organization_id", orgId)
      .is("archived_at" as never, null)
      .order("created_at", { ascending: false })
      .limit(100) as unknown as Promise<{ data: Array<{ id: string; name: string }> | null }>,
    count("clients"),
    count("bookings"),
    count("invoices"),
    admin
      .from("memberships")
      .select("id, display_name, profile:profiles(full_name)")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("created_at", { ascending: true }) as unknown as Promise<{
      data: Array<{
        id: string;
        display_name: string | null;
        profile: { full_name: string | null } | null;
      }> | null;
    }>,
    count("invitations"),
    count("checklist_templates"),
    count("booking_series"),
    count("intake_forms"),
    count("integration_connections", (q) =>
      q.eq("provider" as never, "square").eq("status" as never, "active"),
    ),
    admin
      .from("booking_pages" as never)
      .select("status")
      .eq("organization_id" as never, orgId)
      .maybeSingle() as unknown as Promise<{ data: { status: string } | null }>,
  ]);

  const org = orgRes.data;
  const services = servicesRes.data ?? [];
  const clients = clientsRes.data ?? [];
  const members = (membersRes.data ?? []).map((m) => ({
    id: m.id,
    name: m.display_name ?? m.profile?.full_name ?? "Team member",
  }));
  const settings = org?.automation_settings ?? {};

  const timezone = org?.timezone ?? SIGNUP_DEFAULT_TZ;
  const taxBps = org?.default_tax_rate_bps ?? null;
  // There is no "the owner confirmed the basics" flag, so this reads the
  // evidence: any of the three no longer at its sign-up default.
  const companyTouched =
    timezone !== SIGNUP_DEFAULT_TZ ||
    taxBps !== null ||
    !!org?.default_tax_label ||
    (org?.currency_code ?? "CAD") !== "CAD";
  const messagesChosen =
    org?.automations_enabled === true || Object.keys(settings).length > 0;

  const done: Record<GuideStepKey, boolean> = {
    company: companyTouched,
    brand: !!(org?.logo_url || org?.brand_color),
    services: services.length > 0,
    client: (clientCount.count ?? 0) > 0,
    job: (bookingCount.count ?? 0) > 0,
    team: members.length > 1 || (inviteCount.count ?? 0) > 0,
    messages: messagesChosen,
  };
  const setupFinished = !!org?.onboarding_completed_at;
  const nothingYet = !Object.values(done).some(Boolean);

  const rawStep = Number(one(sp.step));
  const view = one(sp.view);
  let step: number | null =
    Number.isInteger(rawStep) && rawStep >= 1 && rawStep <= GUIDE_STEPS.length + 1 ? rawStep : null;
  // A brand-new company is walked in at step one rather than shown a menu.
  if (step === null && view !== "all" && nothingYet && !setupFinished) step = 1;

  if (step !== null) {
    const data: GuideData = {
      orgName: membership.organization_name,
      firstName: profileRes.data?.full_name?.trim().split(/\s+/)[0] ?? null,
      myMembershipId: membership.id,
      timezone,
      companyTouched,
      logoUrl: org?.logo_url ?? null,
      brandColor: org?.brand_color ?? null,
      currency: org?.currency_code === "USD" ? "USD" : "CAD",
      taxRate: taxBps ? String(taxBps / 100) : "",
      taxLabel: org?.default_tax_label ?? "",
      timezones: COMMON_TIMEZONES,
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        minutes: s.default_duration_minutes,
        priceCents: s.default_price_cents,
      })),
      clientCount: clientCount.count ?? 0,
      clients,
      bookingCount: bookingCount.count ?? 0,
      members,
      teamCount: members.length,
      inviteCount: inviteCount.count ?? 0,
      messagesChosen,
      // "Tomorrow" as the company sees it, not as this server does.
      tomorrow: tomorrowIn(timezone),
      done,
    };
    return (
      <PageShell
        title="Setup guide"
        description={`Getting ${membership.organization_name} up and running.`}
      >
        {/* Keyed by step so each screen starts with its own fresh state. */}
        <SetupGuide key={step} step={step} data={data} />
      </PageShell>
    );
  }

  const status: HubStatus = {
    done,
    setupFinished,
    paymentInstructions: !!org?.default_payment_instructions,
    cardPayments:
      !!(org?.stripe_account_id && org?.stripe_charges_enabled) || (squareCount.count ?? 0) > 0,
    invoicing:
      org?.invoice_auto_send_enabled === true ||
      (org?.automations_enabled === true &&
        resolveAutomationEnabled(
          settings as Record<string, { enabled: boolean }>,
          "auto_invoice_on_job_complete",
        )),
    firstInvoice: (invoiceCount.count ?? 0) > 0,
    payPeriods: !!org?.pay_schedule && org.pay_schedule !== "manual",
    texting: org?.sms_enabled === true,
    websiteForms: (formCount.count ?? 0) > 0,
    onlineBooking: bookingPageRes.data?.status === "published",
    checklists: (checklistCount.count ?? 0) > 0,
    recurring: (seriesCount.count ?? 0) > 0,
    manyClients: (clientCount.count ?? 0) >= 5,
  };

  return (
    <PageShell
      title="Setup guide"
      description={`Everything ${membership.organization_name} sets up once, and where each part stands.`}
    >
      <SetupHub status={status} orgName={membership.organization_name} />
    </PageShell>
  );
}
