import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { getOrgCurrency } from "@/lib/org-currency";
import { getOrgTaxDefaults, taxRateBpsToPercentString } from "@/lib/org-tax";
import { regionOptions } from "@/lib/holidays";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { CurrencyForm } from "./currency-form";
import { TaxForm } from "./tax-form";
import { HolidaysForm } from "./holidays-form";
import { TimezoneForm } from "../timezone/form";
import { getOrgTimezone, COMMON_TIMEZONES } from "@/lib/org-timezone";

export const metadata = { title: "Time, money & holidays" };

/**
 * Settings → Time, money & holidays: the timezone everything is read in,
 * the currency, the default tax and the holiday calendar. Timezone had a page
 * of its own until 2026-12-02 (/app/settings/timezone now forwards here).
 */

export default async function CurrencySettingsPage() {
  const membership = await requireMembership(["owner", "admin"]);
  const [current, taxDefaults, currentTz] = await Promise.all([
    getOrgCurrency(membership.organization_id),
    getOrgTaxDefaults(membership.organization_id),
    getOrgTimezone(membership.organization_id),
  ]);
  // What "now" looks like in the saved zone, so a wrong choice shows at once.
  const nowInTz = new Date().toLocaleString("en-US", {
    timeZone: currentTz,
    weekday: "long",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

  const admin = createSupabaseAdminClient();
  const { data: org } = (await admin
    .from("organizations")
    .select("holiday_region" as never)
    .eq("id", membership.organization_id)
    .maybeSingle()) as unknown as {
    data: { holiday_region: string | null } | null;
  };

  return (
    <PageShell
      title="Time, money & holidays"
      description="The timezone bookings are read in, how amounts display, the default tax on new invoices, and which region's statutory holidays mark the scheduler."
      actions={
        <Link
          href="/app/settings"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          Settings
        </Link>
      }
    >
      <div className="space-y-10">
        <section>
          <h2 className="text-sm font-semibold">Timezone</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted-foreground">
            Times your team enters (booking start times, recurring schedules) are read in this zone. Changing it
            doesn&apos;t move any existing booking. Right now there:{" "}
            <strong className="text-foreground">{nowInTz}</strong>.
          </p>
          <TimezoneForm currentTz={currentTz} options={COMMON_TIMEZONES} />
        </section>

        <section className="border-t border-border pt-8">
          <h2 className="text-sm font-semibold">Currency</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted-foreground">
            What currency your invoices, estimates, and dashboard metrics
            display in.
          </p>
          <CurrencyForm current={current} />
        </section>

        <section className="border-t border-border pt-8">
          <h2 className="text-sm font-semibold">Default tax</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted-foreground">
            Pre-fill this on new client invoices and apply it to new contractor
            statements for people manually marked GST-registered. Existing
            invoices and statements keep their saved tax amounts.
          </p>
          <TaxForm
            currentRatePercent={taxRateBpsToPercentString(taxDefaults.rateBps)}
            currentLabel={taxDefaults.label ?? ""}
          />
        </section>

        <section className="border-t border-border pt-8">
          <h2 className="text-sm font-semibold">Holidays</h2>
          <p className="mb-4 mt-0.5 text-xs text-muted-foreground">
            Statutory holidays for this region show on the scheduler — a
            label on the day, nothing blocked. Computed locally; no
            calendar account needed.
          </p>
          <HolidaysForm
            current={org?.holiday_region ?? null}
            options={regionOptions()}
          />
        </section>
      </div>
    </PageShell>
  );
}
