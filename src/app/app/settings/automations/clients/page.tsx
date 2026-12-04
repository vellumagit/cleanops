import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { setOrgContactDefaultAction, toggleAutomationAction } from "../actions";
import { CLIENT_FEATURES } from "../automation-pages";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import { SubmitButton } from "@/components/submit-button";
import { ClientAutomationMatrix, type MatrixClientRow } from "../client-matrix";
import { AudiencePage, type AutomationOrg } from "../audience-page";

export const metadata = { title: "Messages to clients" };

/**
 * Settings → Automations → Messages to clients: every message Sollos sends a
 * client by itself, then who receives them (the house default and the
 * per-client manager). Until 2026-12-02 this was /app/settings/automations,
 * titled "Client messages", which also carried the master switch, quiet mode
 * and the presets; those are now on the Automations overview.
 */
export default function ClientMessagesPage() {
  return <AudiencePage id="clients">{(org, organizationId) => <WhoReceives org={org} organizationId={organizationId} />}</AudiencePage>;
}

async function WhoReceives({ org, organizationId }: { org: AutomationOrg | null; organizationId: string }) {
  // The per-client manager — active clients only.
  const { data: clientRows } = (await createSupabaseAdminClient()
    .from("clients")
    .select("id, name, email, phone, sms_opted_in, contact_preference, contact_overrides")
    .eq("organization_id", organizationId)
    .is("archived_at", null)
    .order("name", { ascending: true })
    .limit(500)) as unknown as { data: MatrixClientRow[] | null };

  const masterOn = org?.automations_enabled === true;
  const contactDefault = org?.default_contact_preference ?? "email";
  const houseDefault = (
    ["email", "sms", "both", "none"].includes(contactDefault) ? contactDefault : "email"
  ) as "email" | "sms" | "both" | "none";

  return (
    <>
    {/* Not a message: what a signed-in client can see. Works whether or not
        automations are on, so it sits outside the switches above. */}
    <section className="mt-10" aria-labelledby="clients-can-see">
      <h2 id="clients-can-see" className="text-sm font-semibold">
        What clients can see
      </h2>
      <p className="mt-1 text-xs text-muted-foreground">
        In their own sign-in. Nothing here sends a message, and it works whether or not automations are on.
      </p>
      <ul className="mt-3 max-w-3xl space-y-2">
        {CLIENT_FEATURES.map((f) => {
          const on = resolveAutomationEnabled(org?.automation_settings ?? null, f.key);
          return (
            <li key={f.key} data-automation={f.key} className="rounded-lg border border-border bg-card p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{f.title}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{f.description}</p>
                </div>
                <form action={toggleAutomationAction} className="shrink-0">
                  <input type="hidden" name="key" value={f.key} />
                  <input type="hidden" name="enabled" value={on ? "false" : "true"} />
                  <SubmitButton variant={on ? "default" : "outline"} size="sm" pendingLabel={on ? "Disabling…" : "Enabling…"}>
                    {on ? "Enabled" : "Disabled"}
                  </SubmitButton>
                </form>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
    <section className="mt-10" aria-labelledby="who-receives">
      <h2 id="who-receives" className="text-sm font-semibold">
        Who receives them
      </h2>
      {/* HOW IT WORKS — the decision chain, permanently visible. */}
      <div className="mb-4 mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-[11px] text-muted-foreground">
        <span className="mr-1">How a client message decides to send:</span>
        <span className="rounded-md border border-border bg-background px-2 py-1 font-medium text-foreground">
          1 · Message turned on above
        </span>
        <span aria-hidden>→</span>
        <span className="rounded-md border border-border bg-background px-2 py-1 font-medium text-foreground">
          2 · That client&apos;s settings
        </span>
        <span aria-hidden>→</span>
        <span className="rounded-md border border-border bg-background px-2 py-1 font-medium text-foreground">
          3 · Texts need the client&apos;s opt-in
        </span>
        <span className="basis-full text-[11px]">
          Delivery is decided by the house default plus each client&apos;s own settings — in the per-client manager
          below or on{" "}
          <Link href="/app/clients" className="underline underline-offset-2">
            their client page
          </Link>
          .
        </span>
      </div>

      {/* WHO RECEIVES THEM — the delivery dial for client messages. */}
      <div className="rounded-lg border border-border bg-card p-4">
        <p className="text-sm font-medium">Default client notifications</p>
        <p className="mt-1 text-xs text-muted-foreground">
          What a client gets unless their own setting says otherwise. Pick &ldquo;No notifications&rdquo; to keep new
          clients silent until you configure them one by one in the manager below.
        </p>
        <form action={setOrgContactDefaultAction} className="mt-3 flex flex-wrap items-center gap-2">
          {[
            { value: "email", label: "Email only" },
            { value: "sms", label: "Text only" },
            { value: "both", label: "Email + text" },
            { value: "none", label: "No notifications" },
          ].map((opt) => {
            const active = contactDefault === opt.value;
            return (
              <button
                key={opt.value}
                type="submit"
                name="default_contact_preference"
                value={opt.value}
                className={`rounded-md border px-3 py-1.5 text-xs transition-colors ${
                  active
                    ? "border-foreground bg-muted font-medium text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/50"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </form>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Texts only reach clients who have opted in to SMS, regardless of this setting. Booking and billing messages
          can go by text; review &amp; rebooking messages are email-only.
        </p>
        {contactDefault === "sms" && (
          <p className="mt-2 flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300">
            <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
            <span>
              With &ldquo;Text only&rdquo; as the default, review asks and rebooking nudges never send to clients on the
              default — those are email-only. Booking and billing texts only reach clients who have opted in to SMS.
              Clients with their own email setting are unaffected.
            </span>
          </p>
        )}
      </div>

      <div className={`mt-4 ${masterOn ? "" : "pointer-events-none opacity-50"}`}>
        <ClientAutomationMatrix rows={clientRows ?? []} smsEnabled={org?.sms_enabled === true} orgDefault={houseDefault} />
      </div>
    </section>
    </>
  );
}
