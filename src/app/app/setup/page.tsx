import { requireMembership } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { SetupChecklist } from "./setup-checklist";

export const metadata = { title: "Get started" };

export default async function SetupPage() {
  const membership = await requireMembership(["owner", "admin"]);
  const supabase = await createSupabaseServerClient();

  // If onboarding is already done, redirect to dashboard
  const { data: org } = await supabase
    .from("organizations")
    .select("onboarding_completed_at")
    .eq("id", membership.organization_id)
    .maybeSingle() as unknown as { data: { onboarding_completed_at: string | null } | null };

  if (org?.onboarding_completed_at) {
    redirect("/app");
  }

  // Pull the user's first name so we can greet them personally.
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name")
    .eq("id", membership.profile_id)
    .maybeSingle();
  const firstName = profile?.full_name?.trim().split(/\s+/)[0] ?? null;

  // Check completion state for each step
  const [services, clients, bookings, members, orgSettings, invoices] =
    await Promise.all([
      // A new company starts with no services, on purpose: each owner names
      // what they sell. The booking form can't save without one, so this
      // step comes before "Schedule a cleaning job".
      supabase
        .from("service_types" as never)
        .select("id", { count: "exact", head: true })
        .eq("organization_id" as never, membership.organization_id)
        .eq("is_active" as never, true),
      supabase
        .from("clients")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("bookings")
        .select("id", { count: "exact", head: true }),
      supabase
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", membership.organization_id),
      supabase
        .from("organizations")
        .select(
          "default_payment_instructions, logo_url, brand_color, automations_enabled, automation_settings",
        )
        .eq("id", membership.organization_id)
        .maybeSingle() as unknown as {
        data: {
          default_payment_instructions: string | null;
          logo_url: string | null;
          brand_color: string | null;
          automations_enabled: boolean | null;
          automation_settings: Record<string, { enabled?: boolean }> | null;
        } | null;
      },
      supabase
        .from("invoices")
        .select("id", { count: "exact", head: true }),
    ]);

  // Also check pending invitations
  const { count: inviteCount } = await supabase
    .from("invitations")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", membership.organization_id);

  // Automations are opt-in, so this step is "done" once the owner has made a
  // deliberate choice — either flipping the master switch on, or touching any
  // individual toggle. An owner who genuinely wants everything off still
  // completes the step by turning the master on and leaving items off.
  const automationSettings = orgSettings.data?.automation_settings ?? {};
  const hasAutomations =
    orgSettings.data?.automations_enabled === true ||
    Object.keys(automationSettings).length > 0;

  const steps = {
    hasService: (services.count ?? 0) > 0,
    hasClient: (clients.count ?? 0) > 0,
    hasBooking: (bookings.count ?? 0) > 0,
    hasTeam: (members.count ?? 0) > 1 || (inviteCount ?? 0) > 0,
    hasAutomations,
    hasBranding: !!(orgSettings.data?.logo_url || orgSettings.data?.brand_color),
    hasPaymentInstructions: !!orgSettings.data?.default_payment_instructions,
    hasInvoice: (invoices.count ?? 0) > 0,
  };

  return (
    <PageShell
      title="Get started"
      description={`Set up ${membership.organization_name} in a few quick steps.`}
    >
      <SetupChecklist
        steps={steps}
        orgName={membership.organization_name}
        firstName={firstName}
      />
    </PageShell>
  );
}
