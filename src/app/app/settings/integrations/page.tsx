import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CalendarDays,
  Plug,
  XCircle,
  AlertTriangle,
} from "lucide-react";
import { requireMembership } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import { StatusBadge } from "@/components/status-badge";
import {
  isStripeConnectConfigured,
  isSquareConfigured,
  isGoogleCalendarConfigured,
  isSageConfigured,
  isQuickBooksConfigured,
} from "@/lib/env";
import { formatDateTime } from "@/lib/format";
import {
  connectGoogleCalendarAction,
  disconnectGoogleCalendarAction,
} from "./google-calendar-actions";
import { connectSageAction, disconnectSageAction } from "./sage-actions";
import { SageTaxRegionForm } from "./sage-tax-region";
import { SageAccountsForm } from "./sage-accounts";
import {
  getSageConnection,
  getSageTaxRegionId,
  listSageAddressRegions,
  getSageAccountMap,
  listSageLedgerAccounts,
  listSageBankAccounts,
  type SageAccountMapKey,
  type SageAccountOption,
} from "@/lib/sage";
import {
  connectQuickBooksAction,
  disconnectQuickBooksAction,
} from "./quickbooks-actions";
import { SubmitButton } from "@/components/submit-button";
import { StripeDisconnectButton } from "./stripe-connect-actions";
import { IntegrationRequestForm } from "./integration-request-form";
import { getOrgTimezone } from "@/lib/org-timezone";

export const metadata = { title: "Integrations" };

type ProviderKey =
  "stripe" | "square" | "google_calendar" | "sage" | "quickbooks";

type ProviderCard = {
  key: ProviderKey;
  name: string;
  blurb: string;
  platformReady: boolean;
  accentClass: string;
  category: "payments" | "productivity" | "accounting";
};

/**
 * Integrations page — Phase 12 Part 1 + Google Calendar.
 *
 * Shows payment processor cards and productivity integrations.
 * Each card has three possible states:
 *
 *   1. "Coming soon" — no platform env vars
 *   2. "Not connected" — env vars exist but no active connection
 *   3. "Connected" — active row in integration_connections
 */
const PROVIDER_LABELS: Record<string, string> = {
  quickbooks: "QuickBooks",
  sage: "Sage",
  google_calendar: "Google Calendar",
  square: "Square",
  stripe: "Stripe",
};

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const membership = await requireMembership(["owner", "admin"]);
  const tz = await getOrgTimezone(membership.organization_id);

  // OAuth round-trips (Square/Sage) redirect back here with a result flag.
  // Surface it so a failed connect isn't silent (previously nothing showed,
  // so a failure looked identical to success).
  const sp = await searchParams;
  const str = (k: string) =>
    typeof sp[k] === "string" ? (sp[k] as string) : null;
  const oauthConnected = str("square_connected")
    ? "Square"
    : str("sage_connected")
      ? "Sage"
      : null;
  const oauthError = str("square_error")
    ? { provider: "Square", code: str("square_error")! }
    : str("sage_error")
      ? { provider: "Sage", code: str("sage_error")! }
      : null;

  const supabase = await createSupabaseServerClient();

  // Only fetch active connections — disconnected rows are kept for audit but
  // should not affect the displayed state. Filtering here prevents a stale
  // disconnected row from overwriting the active one in byProvider.
  const { data: rows } = await supabase
    .from("integration_connections")
    .select(
      "provider, status, external_account_id, connected_at, updated_at, last_error",
    )
    .eq("organization_id", membership.organization_id)
    .eq("status", "active")
    // The company's connections only. A person's own calendar (connected
    // from their profile) has a membership_id, and was read here too: the
    // card then showed it as the company's, "Connected", and Disconnect,
    // which rightly leaves a person's calendar alone, changed nothing on
    // screen however often it was pressed (Brian on Velluma, 2026-12-05).
    .is("membership_id" as never, null as never);

  // A connection that stopped working (a revoked grant, an expired token) is
  // flipped to "error" by the sync that hit it. The read above only sees
  // active rows, so that card went back to a plain "Not connected" with no
  // word on why, and nothing prompted anyone to reconnect: the books or the
  // calendar just quietly stopped syncing. Read the broken ones too and say
  // so at the top of the page. Company-level connections only; a cleaner's
  // own calendar is hers to see on her profile.
  const { data: brokenRows } = (await supabase
    .from("integration_connections")
    .select("provider, last_error, updated_at")
    .eq("organization_id", membership.organization_id)
    .eq("status", "error")
    .is("membership_id" as never, null as never)
    .order("updated_at", { ascending: false })) as unknown as {
    data: Array<{ provider: string; last_error: string | null; updated_at: string }> | null;
  };
  const activeProviders = new Set((rows ?? []).map((r) => r.provider as string));
  const brokenConnections = [
    ...new Map(
      (brokenRows ?? [])
        .filter((r) => !activeProviders.has(r.provider))
        .reverse()
        .map((r) => [r.provider, r] as const),
    ).values(),
  ];

  // Stripe Connect status lives on the organizations row (not
  // integration_connections) because we only store the account id + cached
  // capabilities — no OAuth tokens.
  const admin = createSupabaseAdminClient();
  const { data: orgStripe } = await admin
    .from("organizations")
    .select(
      "stripe_account_id, stripe_charges_enabled, stripe_payouts_enabled, stripe_details_submitted, stripe_connected_at",
    )
    .eq("id", membership.organization_id)
    .maybeSingle();
  const stripeInfo = orgStripe as {
    stripe_account_id: string | null;
    stripe_charges_enabled: boolean;
    stripe_payouts_enabled: boolean;
    stripe_details_submitted: boolean;
    stripe_connected_at: string | null;
  } | null;

  const byProvider = new Map<
    ProviderKey,
    {
      status: string;
      external_account_id: string | null;
      connected_at: string;
      updated_at: string;
      last_error: string | null;
    }
  >();
  for (const r of rows ?? []) {
    byProvider.set(r.provider as ProviderKey, r);
  }

  // Sage rejects any sales invoice that doesn't name a destination region, so
  // the org has to choose one. Only ask Sage for the list when nothing is set
  // yet — once it is, we render the saved value and this page costs no Sage
  // call (and no refresh-token rotation, which Sage charges for every call).
  let sageRegion: {
    current: string | null;
    regions: Array<{ id: string; label: string }>;
    loadError: string | null;
  } | null = null;
  let sageAccounts: {
    current: Record<SageAccountMapKey, string | null>;
    ledger: SageAccountOption[];
    bank: SageAccountOption[];
    loadError: string | null;
  } | null = null;

  if (byProvider.has("sage")) {
    const sageConn = await getSageConnection(membership.organization_id);
    const current = sageConn ? getSageTaxRegionId(sageConn) : null;
    let regions: Array<{ id: string; label: string }> = [];
    let loadError: string | null = null;

    if (!current) {
      try {
        const list = await listSageAddressRegions(membership.organization_id);
        regions = list.map((r) => ({
          id: r.id,
          label: r.displayed_as ?? r.id,
        }));
      } catch (err) {
        loadError =
          err instanceof Error ? err.message.slice(0, 160) : "unknown error";
        console.error("[sage] address_regions lookup failed:", err);
      }
    }

    sageRegion = { current, regions, loadError };

    // The account mapping: what Sollos picked, with the chart to change it.
    // Two Sage calls, only on this page, only for a connected org.
    if (sageConn) {
      let ledger: SageAccountOption[] = [];
      let bank: SageAccountOption[] = [];
      let acctError: string | null = null;
      try {
        [ledger, bank] = await Promise.all([
          listSageLedgerAccounts(membership.organization_id),
          listSageBankAccounts(membership.organization_id),
        ]);
      } catch (err) {
        acctError =
          err instanceof Error ? err.message.slice(0, 160) : "unknown error";
        console.error("[sage] chart lookup failed:", err);
      }
      sageAccounts = {
        current: getSageAccountMap(sageConn),
        ledger,
        bank,
        loadError: acctError,
      };
    }
  }

  const paymentCards: ProviderCard[] = [
    {
      key: "stripe",
      name: "Stripe",
      blurb:
        "Accept cards, Apple Pay, Google Pay, ACH. Funds land in your bank in 2 business days.",
      platformReady: isStripeConnectConfigured(),
      accentClass: "from-violet-500/10 to-indigo-500/10",
      category: "payments",
    },
    {
      key: "square",
      name: "Square",
      blurb:
        "Accept cards with next-day deposits. Best if you already use Square in-person.",
      platformReady: isSquareConfigured(),
      accentClass: "from-teal-500/10 to-emerald-500/10",
      category: "payments",
    },
  ];

  const accountingCards: ProviderCard[] = [
    {
      key: "quickbooks",
      name: "QuickBooks Online",
      blurb:
        "Sync invoices + customers into QuickBooks so your bookkeeper isn't doing double entry.",
      platformReady: isQuickBooksConfigured(),
      accentClass: "from-green-500/10 to-emerald-500/10",
      category: "accounting",
    },
    {
      key: "sage",
      name: "Sage Accounting",
      blurb:
        "Sync invoices + contacts into Sage Business Cloud so your books stay up to date automatically.",
      platformReady: isSageConfigured(),
      accentClass: "from-emerald-500/10 to-teal-500/10",
      category: "accounting",
    },
  ];

  const productivityCards: ProviderCard[] = [
    {
      key: "google_calendar",
      name: "Google Calendar",
      blurb:
        "Automatically sync bookings to Google Calendar. Create, update, and delete events as you manage jobs.",
      platformReady: isGoogleCalendarConfigured(),
      accentClass: "from-blue-500/10 to-sky-500/10",
      category: "productivity",
    },
  ];

  function renderCard(card: ProviderCard) {
    const isStripe = card.key === "stripe";
    const isSquare = card.key === "square";
    const isGcal = card.key === "google_calendar";
    const isSage = card.key === "sage";
    const isQuickBooks = card.key === "quickbooks";
    const hasLiveOAuth =
      isGcal || isSage || isQuickBooks || isStripe || isSquare;

    // Server-action pair for the generic OAuth providers (gcal / sage / qbo).
    const connectAction = isGcal
      ? connectGoogleCalendarAction
      : isQuickBooks
        ? connectQuickBooksAction
        : connectSageAction;
    const disconnectAction = isGcal
      ? disconnectGoogleCalendarAction
      : isQuickBooks
        ? disconnectQuickBooksAction
        : disconnectSageAction;

    // Stripe state lives on organizations, not integration_connections
    const stripeConnected = Boolean(stripeInfo?.stripe_account_id);
    const stripeFullyEnabled =
      stripeConnected &&
      stripeInfo?.stripe_charges_enabled &&
      stripeInfo?.stripe_payouts_enabled;
    const stripeNeedsAction = stripeConnected && !stripeFullyEnabled;

    const conn = byProvider.get(card.key);
    const isConnected = isStripe ? stripeConnected : conn?.status === "active";

    return (
      <li
        key={card.key}
        className="flex flex-col overflow-hidden rounded-lg border border-border bg-card"
      >
        {/* Colored header zone — a real block that hugs the title row, so the
            colour ends exactly where the header does and nothing straddles the
            colour/white boundary. */}
        <div className={`bg-gradient-to-br ${card.accentClass} px-5 pb-4 pt-5`}>
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-base font-semibold tracking-tight">
              {isGcal && (
                <CalendarDays className="mr-1.5 -mt-0.5 inline-block h-4 w-4 text-blue-500" />
              )}
              {card.name}
            </h3>
            {isConnected ? (
              <StatusBadge tone="green">
                <CheckCircle2 className="mr-1 h-3 w-3" />
                Connected
              </StatusBadge>
            ) : card.platformReady ? (
              <StatusBadge tone="neutral">Not connected</StatusBadge>
            ) : (
              <StatusBadge tone="amber">Coming soon</StatusBadge>
            )}
          </div>
        </div>

        {/* White body — blurb + actions. flex-1 + mt-auto pins the action row to
            the bottom so cards with different content still line up. */}
        <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
          <p className="min-h-[3.5rem] text-xs text-muted-foreground">
            {card.blurb}
          </p>

          <div className="mt-auto border-t border-border pt-4">
            {isConnected ? (
              <>
                <dl className="space-y-1 text-[11px]">
                  {isStripe ? (
                    <>
                      {stripeInfo?.stripe_account_id && (
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">Account</dt>
                          <dd className="font-mono text-foreground">
                            {stripeInfo.stripe_account_id.length > 24
                              ? stripeInfo.stripe_account_id.slice(0, 24) + "…"
                              : stripeInfo.stripe_account_id}
                          </dd>
                        </div>
                      )}
                      {stripeInfo?.stripe_connected_at && (
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">Since</dt>
                          <dd className="text-foreground">
                            {formatDateTime(stripeInfo.stripe_connected_at, tz)}
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Charges</dt>
                        <dd
                          className={
                            stripeInfo?.stripe_charges_enabled
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          }
                        >
                          {stripeInfo?.stripe_charges_enabled
                            ? "Enabled"
                            : "Pending"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Payouts</dt>
                        <dd
                          className={
                            stripeInfo?.stripe_payouts_enabled
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          }
                        >
                          {stripeInfo?.stripe_payouts_enabled
                            ? "Enabled"
                            : "Pending"}
                        </dd>
                      </div>
                    </>
                  ) : (
                    <>
                      {conn?.external_account_id && (
                        <div className="flex justify-between gap-2 min-w-0">
                          <dt
                            className="text-muted-foreground shrink-0 cursor-help border-b border-dashed border-muted-foreground/40"
                            title={
                              isGcal
                                ? "The Google account used for calendar sync. This is the Gmail/Workspace account you authorised — it's separate from your Sollos login."
                                : isQuickBooks
                                  ? "Your QuickBooks company ID (realm ID) — the company this connection writes to. Quote it if you contact Intuit support."
                                  : isSage
                                    ? "The Sage account this connection is authorised against."
                                    : "The external account this connection is authorised against."
                            }
                          >
                            {isGcal
                              ? "Google account"
                              : isQuickBooks
                                ? "QuickBooks company"
                                : isSage
                                  ? "Sage account"
                                  : "Account"}
                          </dt>
                          <dd
                            className="font-mono text-foreground truncate text-right"
                            title={conn.external_account_id}
                          >
                            {conn.external_account_id}
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-2">
                        <dt className="text-muted-foreground">Since</dt>
                        <dd className="text-foreground">
                          {formatDateTime(conn!.connected_at, tz)}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
                {conn?.last_error && (
                  <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-200">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3 w-3 flex-shrink-0 mt-0.5" />
                      <span>
                        <span className="font-medium">Last sync failed:</span>{" "}
                        {conn.last_error}
                      </span>
                    </div>
                  </div>
                )}
                {isSage && sageRegion && (
                  <SageTaxRegionForm
                    regions={sageRegion.regions}
                    current={sageRegion.current}
                    loadError={sageRegion.loadError}
                  />
                )}
                {isSage && sageAccounts && (
                  <SageAccountsForm
                    current={sageAccounts.current}
                    ledger={sageAccounts.ledger}
                    bank={sageAccounts.bank}
                    loadError={sageAccounts.loadError}
                  />
                )}
                {isStripe && stripeNeedsAction && (
                  <div className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-200">
                    <div className="flex items-start gap-1.5">
                      <AlertTriangle className="h-3 w-3 flex-shrink-0 mt-0.5" />
                      <span>
                        {!stripeInfo?.stripe_details_submitted
                          ? "Finish onboarding in Stripe to start accepting payments."
                          : "Stripe is still verifying your account. This can take a few minutes to a few days."}
                      </span>
                    </div>
                  </div>
                )}
                {isStripe ? (
                  <>
                    {stripeNeedsAction && (
                      <Link
                        href="/api/integrations/stripe/connect"
                        prefetch={false}
                        className="mt-3 inline-flex w-full items-center justify-center rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background hover:bg-foreground/90 transition-colors"
                      >
                        Continue onboarding
                      </Link>
                    )}
                    <StripeDisconnectButton />
                  </>
                ) : isSquare ? (
                  <form
                    action="/api/integrations/square/disconnect"
                    method="post"
                  >
                    <button
                      type="submit"
                      className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    >
                      <XCircle className="h-3 w-3" />
                      Disconnect
                    </button>
                  </form>
                ) : hasLiveOAuth ? (
                  <div className="mt-3 flex flex-col gap-2">
                    {isGcal && (
                      <form action={connectGoogleCalendarAction}>
                        <button
                          type="submit"
                          className="inline-flex w-full items-center justify-center gap-1 rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background hover:bg-foreground/90 transition-colors"
                        >
                          Switch account
                        </button>
                      </form>
                    )}
                    {/* Says it is working: taking the company's events off
                        Google can take several seconds, and a button that
                        showed nothing was pressed again and again. */}
                    <form action={disconnectAction}>
                      <SubmitButton
                        variant="outline"
                        size="sm"
                        pendingLabel="Disconnecting…"
                        className="w-full text-xs text-muted-foreground"
                      >
                        <XCircle className="h-3 w-3" />
                        Disconnect
                      </SubmitButton>
                    </form>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded-md border border-border bg-background px-3 py-2 text-xs font-medium text-muted-foreground"
                  >
                    <XCircle className="h-3 w-3" />
                    Disconnect
                  </button>
                )}
              </>
            ) : card.platformReady ? (
              isStripe ? (
                <Link
                  href="/api/integrations/stripe/connect"
                  prefetch={false}
                  className="inline-flex w-full items-center justify-center rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background hover:bg-foreground/90 transition-colors"
                >
                  Connect {card.name}
                </Link>
              ) : isSquare ? (
                <Link
                  href="/api/integrations/square/connect"
                  prefetch={false}
                  className="inline-flex w-full items-center justify-center rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background hover:bg-foreground/90 transition-colors"
                >
                  Connect {card.name}
                </Link>
              ) : hasLiveOAuth ? (
                <form action={connectAction}>
                  <button
                    type="submit"
                    className="inline-flex w-full items-center justify-center rounded-md bg-foreground px-3 py-2 text-xs font-medium text-background hover:bg-foreground/90 transition-colors"
                  >
                    Connect {card.name}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  disabled
                  className="inline-flex w-full items-center justify-center rounded-md border border-dashed border-border bg-background/60 px-3 py-2 text-xs font-medium text-muted-foreground"
                  title="OAuth handoff wiring in progress"
                >
                  Connect {card.name} — wiring up
                </button>
              )
            ) : (
              <p className="text-[11px] italic text-muted-foreground">
                We&apos;re finishing the {card.name} app registration. This will
                light up automatically once it&apos;s approved.
              </p>
            )}
          </div>
        </div>
      </li>
    );
  }

  return (
    <PageShell
      title="Integrations"
      description="Connect external services to streamline your workflow."
      actions={
        <Link
          href="/app/settings"
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ArrowLeft className="h-4 w-4" />
          Back
        </Link>
      }
    >
      <div className="space-y-8">
        {oauthConnected && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-200">
            {oauthConnected} connected successfully.
          </div>
        )}
        {oauthError && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-200">
            Couldn&apos;t connect {oauthError.provider}:{" "}
            <span className="font-mono">{oauthError.code}</span>. Please try
            again — if it keeps failing, this code tells us why.
          </div>
        )}
        {brokenConnections.map((b) => (
          <div
            key={b.provider}
            className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200"
          >
            <span className="font-medium">
              {PROVIDER_LABELS[b.provider] ?? b.provider} stopped syncing
            </span>{" "}
            on {formatDateTime(b.updated_at, tz)}
            {b.last_error ? <>: <span className="font-mono text-xs">{b.last_error}</span></> : "."}{" "}
            Connect it again below to pick up where it left off.
          </div>
        ))}
        {/* Payment processors */}
        <div>
          <div className="mb-3 flex items-center gap-2">
            <Plug className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Payment Processors</h2>
          </div>
          <div className="rounded-lg border border-border bg-muted/20 p-4 text-sm text-muted-foreground mb-4">
            <p>
              <span className="font-medium text-foreground">
                Sollos never holds your money.
              </span>{" "}
              When a client pays an invoice, the money moves directly from them
              to the processor account you connect here.
            </p>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">
            {paymentCards.map(renderCard)}
          </ul>
        </div>

        {/* Accounting */}
        <div>
          <div className="mb-3 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Accounting</h2>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">
            {accountingCards.map(renderCard)}
          </ul>
        </div>

        {/* Productivity */}
        <div>
          <div className="mb-3 flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-muted-foreground" />
            <h2 className="text-sm font-semibold">Productivity</h2>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">
            {productivityCards.map(renderCard)}
          </ul>
        </div>

        <IntegrationRequestForm />
      </div>
    </PageShell>
  );
}
