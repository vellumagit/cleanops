import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getOrgCurrency } from "@/lib/org-currency";
import { netPaidCents, outstandingBalanceCents } from "@/lib/invoice-balance";
import { formatCurrencyCents, formatDate, FALLBACK_TZ } from "@/lib/format";
import { humanizePaymentMethod } from "@/lib/validators/invoice-payment";
import { checkIpRateLimit } from "@/lib/rate-limit-helpers";
import { maybeDecryptField } from "@/lib/field-encryption";
import { RateLimitedPage } from "@/components/rate-limited-page";
import { getOrgTimezone } from "@/lib/org-timezone";
import {
  startSquareCheckoutAction,
  startStripeCheckoutAction,
} from "./pay-actions";
import {
  clientBillingName,
  clientBillingAttn,
} from "@/lib/client-billing-name";
import { parseTippingSettings, tipPresetAmounts } from "@/lib/tip-split";
import { resolveInvoiceTipRecipients } from "@/lib/invoice-tip-recipients";
import { TipPicker } from "./tip-picker";
import { EmailMeIn } from "@/components/email-me-in";
import { getClientAuthState } from "@/lib/client-auth";
import { invoiceEmailMeInAction } from "./sign-in-actions";

export const metadata: Metadata = {
  title: "Invoice",
  description: "View and pay your invoice.",
  robots: { index: false, follow: false },
};

/**
 * Public, no-login invoice view.
 *
 * Reads with the SERVICE-ROLE client because the caller is the end client
 * (the cleaning company's customer), who has no Sollos account. The
 * capability is the 16-char `public_token` in the URL.
 *
 * Payment is live: if the org has Stripe Connect or Square connected,
 * a "Pay with card" button fires the appropriate checkout flow. Orgs
 * without a processor see their manual payment instructions (Zelle,
 * check, wire, etc.) as the fallback.
 */
export default async function PublicInvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ pdf?: string }>;
}) {
  const { token } = await params;
  // Rendered headless to a PDF — drop interactive payment buttons so the
  // saved/attached copy doesn't show a dead "Pay with card" button.
  const isPdf = (await searchParams)?.pdf === "1";
  if (!token || token.length < 8) notFound();

  // Rate limit by IP to slow token brute-force. 30 req/min per IP is
  // generous for legitimate use (a client refreshing the page, checking on
  // their phone and laptop) but makes enumeration impractical.
  const rl = await checkIpRateLimit("inv-token", 30, 60_000);
  if (!rl.allowed) {
    return <RateLimitedPage retryAfterSeconds={rl.retryAfterSeconds} />;
  }

  const admin = createSupabaseAdminClient();

  const { data: invoice } = await admin
    .from("invoices")
    .select(
      `
        id, number, status, amount_cents, due_date, sent_at, paid_at,
        voided_at, payment_instructions, created_at,
        organization:organizations ( id, name, default_payment_instructions ),
        client:clients ( name, company_name, email ),
        line_items:invoice_line_items (
          id, label, quantity, unit_price_cents, sort_order
        ),
        payments:invoice_payments (
          id, amount_cents, refunded_cents, method, received_at, provider
        )
      `,
    )
    .eq("public_token", token)
    .maybeSingle();

  if (!invoice) notFound();
  const viewer = await getClientAuthState();

  // Fetch columns not yet in the generated Supabase types separately.
  const { data: taxData } = (await admin
    .from("invoices")
    .select(
      "tax_rate_bps, tax_amount_cents, tax_label, public_token_expires_at",
    )
    .eq("id", invoice.id)
    .maybeSingle()) as unknown as {
    data: {
      tax_rate_bps: number | null;
      tax_amount_cents: number | null;
      tax_label: string | null;
      public_token_expires_at: string | null;
    } | null;
  };
  const taxRateBps = taxData?.tax_rate_bps ?? null;

  // If the org set an expiry on this token and it has elapsed, show a clear
  // message rather than notFound() so the client knows to request a new link.
  const expiresAt = taxData?.public_token_expires_at ?? null;
  if (expiresAt && new Date(expiresAt) < new Date()) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6">
        <div className="max-w-md rounded-xl border border-border bg-card p-8 text-center">
          <p className="text-lg font-semibold">This invoice link has expired</p>
          <p className="mt-2 text-sm text-muted-foreground">
            Please contact the business to request an updated link.
          </p>
        </div>
      </div>
    );
  }
  const taxAmountCents = taxData?.tax_amount_cents ?? null;
  const taxLabel = taxData?.tax_label ?? null;

  // Fetch branding + contact info (columns not yet in generated types,
  // so they're fetched separately with an `as unknown as` cast rather
  // than embedded in the invoice select above).
  const orgId = invoice.organization?.id;
  let orgBranding: { logo_url: string | null; brand_color: string | null } = {
    logo_url: null,
    brand_color: null,
  };
  let orgContact: {
    contact_email: string | null;
    contact_phone: string | null;
  } = {
    contact_email: null,
    contact_phone: null,
  };
  if (orgId) {
    const { data } = (await admin
      .from("organizations")
      .select("logo_url, brand_color, contact_email, contact_phone")
      .eq("id", orgId)
      .maybeSingle()) as unknown as {
      data: {
        logo_url: string | null;
        brand_color: string | null;
        contact_email: string | null;
        contact_phone: string | null;
      } | null;
    };
    if (data) {
      orgBranding = { logo_url: data.logo_url, brand_color: data.brand_color };
      orgContact = {
        contact_email: data.contact_email,
        contact_phone: data.contact_phone,
      };
    }
  }

  const currency = orgId ? await getOrgCurrency(orgId) : "CAD";
  const tz = orgId ? await getOrgTimezone(orgId) : FALLBACK_TZ;

  const lineItems = [...(invoice.line_items ?? [])].sort(
    (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
  );
  const payments = [...(invoice.payments ?? [])].sort(
    (a, b) =>
      new Date(b.received_at).getTime() - new Date(a.received_at).getTime(),
  );
  // Net of refunds — a refunded payment raises the balance back up, so a
  // refunded invoice shows the correct amount still owed (and matches the pay
  // link, which reopens for the same balance).
  const paidCents = netPaidCents(payments);
  const balanceCents = outstandingBalanceCents(invoice.amount_cents, payments);
  const isVoid = !!invoice.voided_at;
  const isPaid = invoice.status === "paid" || balanceCents === 0;
  // A FULL refund re-raises the balance, so without this flag the client who
  // was just deliberately given their money back would see "amount due" and a
  // live Pay button. The net-of-refunds comment below describes the OTHER
  // case — partial refunds reopening for the remainder — and the status
  // column is what tells them apart: the trigger only writes REFUNDED when
  // the whole payment came back.
  const isRefunded = invoice.status === "refunded";
  // Transparently decrypt the org's default payment_instructions
  // before rendering. Legacy plaintext rows pass through unchanged.
  //
  // publicFallback: true — this page is shown to the customer
  // receiving the invoice. On a decrypt failure (e.g. botched key
  // rotation) we DON'T want to leak the raw "v1:abc..." ciphertext to
  // the customer; render the instructions as missing instead. The
  // admin-facing payment-methods edit page keeps the default behavior
  // so the owner can SEE that a row is broken and re-enter it.
  const paymentInstructions =
    invoice.payment_instructions ??
    maybeDecryptField(
      invoice.organization?.default_payment_instructions ?? null,
      { publicFallback: true },
    ) ??
    null;

  // Which card processors does this org have set up? We check BOTH
  // Square (integration_connections table) and Stripe (dedicated
  // columns on organizations) so "Pay with card" lights up if either
  // is connected — previously only Square was checked, which meant
  // Stripe-connected orgs saw no pay button on their public invoices.
  //
  // If both are connected we prefer Square (it's the older integration
  // and has been the default for the public page — not changing it
  // would surprise existing Square users). Orgs that have Stripe only
  // get the Stripe action. Orgs with neither get no button.
  const [squareConnResult, stripeOrgResult] = orgId
    ? await Promise.all([
        admin
          .from("integration_connections" as never)
          .select("id")
          .eq("organization_id" as never, orgId as never)
          .eq("provider" as never, "square" as never)
          .eq("status" as never, "active" as never)
          .maybeSingle() as unknown as Promise<{
          data: { id: string } | null;
        }>,
        admin
          .from("organizations")
          .select("stripe_account_id, stripe_charges_enabled")
          .eq("id", orgId)
          .maybeSingle() as unknown as Promise<{
          data: {
            stripe_account_id: string | null;
            stripe_charges_enabled: boolean | null;
          } | null;
        }>,
      ])
    : [{ data: null }, { data: null }];
  const squareAvailable = Boolean(squareConnResult.data);
  const stripeAvailable = Boolean(
    stripeOrgResult.data?.stripe_account_id &&
    stripeOrgResult.data?.stripe_charges_enabled,
  );
  const cardPayAvailable = squareAvailable || stripeAvailable;
  // Square wins the tie so existing users don't get a provider swap.
  const activeProcessor: "square" | "stripe" | null = squareAvailable
    ? "square"
    : stripeAvailable
      ? "stripe"
      : null;

  // ── Tipping ────────────────────────────────────────────────────────────
  // Off unless the owner turned it on, and Stripe-only: the tip rides as a
  // second line item on the Checkout Session and is unwound in the Connect
  // webhook. Square has no equivalent path here (and is disconnected on every
  // org), so offering a tip on that button would take money nothing records.
  const tipping =
    orgId &&
    activeProcessor === "stripe" &&
    !isPdf &&
    !isRefunded &&
    balanceCents > 0
      ? await (async () => {
          // Every read here is inside the try: this page's job is letting a
          // client PAY, and a tip prompt is decoration on top of that. If the
          // tipping column is missing, the schema cache is cold, or attribution
          // falls over, the payer must still get a working Pay button. (The
          // repo's query-guard THROWS on schema errors outside production, so
          // this is not hypothetical — without the catch, a missing column
          // takes the whole payment page down.)
          try {
            const { data: orgTip } = (await admin
              .from("organizations")
              .select("tipping_settings")
              .eq("id", orgId)
              .maybeSingle()) as unknown as {
              data: { tipping_settings: unknown } | null;
            };
            const settings = parseTippingSettings(orgTip?.tipping_settings);
            if (!settings.enabled) return null;

            const presets = tipPresetAmounts(balanceCents, settings.presets);
            if (presets.length === 0) return null;

            const { soleRecipient } = await resolveInvoiceTipRecipients(
              invoice.id,
            );
            return {
              presets,
              recipientName: soleRecipient?.name ?? null,
              // Money formatting stays on the server so the picker never has
              // to know about currency codes or locales.
              currencyFormat: Object.fromEntries(
                presets.map((p) => [
                  p.cents,
                  formatCurrencyCents(p.cents, currency),
                ]),
              ) as Record<number, string>,
            };
          } catch (err) {
            console.error("[tips] public invoice tip prompt suppressed:", err);
            return null;
          }
        })()
      : null;

  // Read separately from the card tip picker above, which is gated on Stripe
  // being the processor and on there being a balance. This note is for people
  // NOT using the card button, so it must survive both of those being false.
  const tipNote =
    orgId && !isPdf && !isPaid && !isVoid && !isRefunded
      ? await (async () => {
          try {
            const { data } = (await admin
              .from("organizations")
              .select("tipping_settings")
              .eq("id", orgId)
              .maybeSingle()) as unknown as {
              data: { tipping_settings: unknown } | null;
            };
            const s = parseTippingSettings(data?.tipping_settings);
            return s.enabled ? s.instructions : null;
          } catch (err) {
            console.error("[tips] tipping note suppressed:", err);
            return null;
          }
        })()
      : null;

  const brandCss = orgBranding.brand_color
    ? {
        "--brand": `#${orgBranding.brand_color}`,
        "--brand-rgb": (() => {
          const h = orgBranding.brand_color;
          return `${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)}`;
        })(),
        "--brand-light": (() => {
          const h = orgBranding.brand_color;
          return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},0.10)`;
        })(),
      }
    : {};

  return (
    <main
      className="sollos-wash relative flex flex-1 justify-center px-4 py-10"
      style={brandCss as React.CSSProperties}
    >
      <div className="sollos-dots absolute inset-0" aria-hidden />
      <div className="relative z-10 w-full max-w-2xl">
        {/* Brand header */}
        <div className="mx-auto mb-6 flex w-max items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={orgBranding.logo_url || "/sollos-logo.png"}
            alt={invoice.organization?.name ?? "Sollos 3"}
            className="h-10 w-10 shrink-0 rounded-lg object-contain"
          />
          <span className="text-lg font-semibold tracking-tight">
            {invoice.organization?.name ?? "Sollos 3"}
          </span>
        </div>

        <div className="sollos-card overflow-hidden shadow-lg sm:p-0">
          {/* Brand accent bar */}
          <div
            className="h-1.5 w-full"
            style={{
              backgroundColor: `var(--brand, #6366f1)`,
            }}
          />
          <div className="p-6 sm:p-8">
            {/* Header */}
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
              <div>
                <p className="sollos-label">Invoice</p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight">
                  {invoice.number ?? "—"}
                </h1>
                <p className="mt-1 text-sm text-muted-foreground">
                  For {clientBillingName(invoice.client)}
                  {clientBillingAttn(invoice.client) ? (
                    <span className="block">
                      Attn: {clientBillingAttn(invoice.client)}
                    </span>
                  ) : null}
                </p>
              </div>
              <div className="text-right">
                <p className="sollos-label">Amount due</p>
                <p
                  className={`mt-1 text-3xl font-bold tabular-nums ${
                    isVoid
                      ? "text-muted-foreground line-through"
                      : isPaid
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-foreground"
                  }`}
                >
                  {formatCurrencyCents(balanceCents, currency)}
                </p>
                {invoice.due_date && !isVoid && !isPaid && !isRefunded && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Due {formatDate(invoice.due_date, tz)}
                  </p>
                )}
              </div>
            </div>

            {/* State banner */}
            {isVoid ? (
              <Banner tone="neutral">
                This invoice has been voided. No payment is required.
              </Banner>
            ) : isRefunded ? (
              <Banner tone="neutral">
                This invoice was refunded. No payment is required — the money
                is on its way back to your card and typically arrives within
                5&ndash;10 business days.
              </Banner>
            ) : isPaid ? (
              <Banner tone="green">
                Paid in full. Thanks! Keep this page for your records.
              </Banner>
            ) : (
              <Banner tone="amber">
                Please submit payment by{" "}
                {invoice.due_date
                  ? formatDate(invoice.due_date, tz)
                  : "the due date"}
                .
              </Banner>
            )}

            {/* Line items */}
            <div className="mt-6">
              <p className="sollos-label mb-3">Details</p>
              {lineItems.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No line items on this invoice.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {lineItems.map((li) => {
                    const subtotal = Math.round(
                      (li.quantity ?? 1) * li.unit_price_cents,
                    );
                    return (
                      <li
                        key={li.id}
                        className="flex items-baseline justify-between gap-3 px-4 py-3 text-sm"
                      >
                        <div className="flex-1">
                          <p className="font-medium">{li.label}</p>
                          <p className="text-xs text-muted-foreground">
                            {Number(li.quantity).toFixed(2)} ×{" "}
                            {formatCurrencyCents(li.unit_price_cents, currency)}
                          </p>
                        </div>
                        <span className="font-mono tabular-nums">
                          {formatCurrencyCents(subtotal, currency)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}

              <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
                {/* When tax is set, show the breakdown Subtotal → Tax →
                  Total so the client sees exactly what they're paying
                  tax on. When not set, just Total (and Paid / Balance). */}
                {taxAmountCents !== null && taxAmountCents > 0 && (
                  <>
                    <SummaryRow
                      label="Subtotal"
                      value={formatCurrencyCents(
                        invoice.amount_cents - taxAmountCents,
                        currency,
                      )}
                    />
                    <SummaryRow
                      label={`${taxLabel || "Tax"}${
                        taxRateBps
                          ? ` (${(taxRateBps / 100)
                              .toFixed(2)
                              .replace(/\.?0+$/, "")}%)`
                          : ""
                      }`}
                      value={formatCurrencyCents(taxAmountCents, currency)}
                    />
                  </>
                )}
                <SummaryRow
                  label="Total"
                  value={formatCurrencyCents(invoice.amount_cents, currency)}
                />
                {paidCents > 0 && (
                  <SummaryRow
                    label="Paid to date"
                    value={`− ${formatCurrencyCents(paidCents, currency)}`}
                    tone="green"
                  />
                )}
                <SummaryRow
                  label="Balance"
                  value={formatCurrencyCents(balanceCents, currency)}
                  bold
                />
              </dl>
            </div>

            {/* Payment CTA — only render the block when there's actually something
              to show: an enabled pay button, written instructions, or both.
              If the org hasn't set up card payments AND hasn't entered
              instructions, the block is suppressed entirely rather than
              taunting the client with a disabled "not enabled" button. */}
            {!isVoid &&
              !isPaid &&
              !isRefunded &&
              (cardPayAvailable || paymentInstructions) && (
                <div className="mt-6 rounded-lg border border-border bg-muted/20 p-5">
                  <p className="sollos-label">How to pay</p>

                  {!isPdf && activeProcessor && (
                    <form
                      action={
                        activeProcessor === "square"
                          ? startSquareCheckoutAction
                          : startStripeCheckoutAction
                      }
                    >
                      <input type="hidden" name="token" value={token} />
                      {tipping && (
                        <TipPicker
                          presets={tipping.presets}
                          recipientName={tipping.recipientName}
                          currencyFormat={tipping.currencyFormat}
                        />
                      )}
                      <button
                        type="submit"
                        className="mt-3 inline-flex w-full items-center justify-center rounded-md px-4 py-3 text-sm font-semibold text-white transition-opacity hover:opacity-90"
                        style={{
                          backgroundColor: `var(--brand, #6366f1)`,
                        }}
                      >
                        Pay with card
                      </button>
                      <p className="mt-2 text-center text-[11px] text-muted-foreground">
                        {activeProcessor === "square"
                          ? "You'll be sent to Square's secure checkout."
                          : "You'll be sent to Stripe's secure checkout."}
                      </p>
                    </form>
                  )}

                  {paymentInstructions && (
                    <div className={cardPayAvailable ? "mt-4" : "mt-3"}>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Payment instructions
                      </p>
                      <div className="mt-2 whitespace-pre-wrap rounded-md border border-border bg-card p-3 text-sm text-foreground">
                        {paymentInstructions}
                      </div>
                    </div>
                  )}

                  {/* Tipping, for the client who isn't paying by card.
                      There's no checkout to attach buttons to on a bank
                      transfer, so this is the only prompt that channel gets —
                      and it's the channel nearly every payment arrives
                      through. Shown even when the card button is present:
                      someone reading the instructions has already decided not
                      to use it. */}
                  {tipNote && (
                    <div className={cardPayAvailable ? "mt-4" : "mt-3"}>
                      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Tipping
                      </p>
                      <p className="mt-2 whitespace-pre-wrap rounded-md border border-dashed border-border bg-card p-3 text-sm text-foreground">
                        {tipNote}
                      </p>
                    </div>
                  )}
                </div>
              )}

            {/* Payment history (if any) */}
            {payments.length > 0 && (
              <div className="mt-6">
                <p className="sollos-label mb-3">Payments received</p>
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {payments.map((p) => (
                    <li
                      key={p.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div>
                        <p className="font-medium tabular-nums">
                          {formatCurrencyCents(p.amount_cents, currency)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDate(p.received_at, tz)} ·{" "}
                          {humanizePaymentMethod(p.method)}
                          {p.provider ? ` · via ${p.provider}` : ""}
                        </p>
                      </div>
                      <span className="text-xs text-emerald-600 dark:text-emerald-400">
                        Received
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Contact block — uses org contact_email / contact_phone when
              set. Previously the footer told clients to "reply to the
              email this invoice came from", but that's a noreply@ black
              hole. Now we print a real email + phone if the owner set
              them in Settings → Email & contact info. */}
            {(orgContact.contact_email || orgContact.contact_phone) && (
              <div className="mt-6 rounded-lg border border-border bg-muted/20 p-5">
                <p className="sollos-label">Questions?</p>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  Get in touch with {invoice.organization?.name ?? "the sender"}
                  :
                </p>
                <dl className="mt-3 space-y-1.5 text-sm">
                  {orgContact.contact_email && (
                    <div className="flex items-baseline gap-3">
                      <dt className="w-14 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Email
                      </dt>
                      <dd>
                        <a
                          href={`mailto:${orgContact.contact_email}`}
                          className="font-medium text-foreground underline-offset-2 hover:underline"
                        >
                          {orgContact.contact_email}
                        </a>
                      </dd>
                    </div>
                  )}
                  {orgContact.contact_phone && (
                    <div className="flex items-baseline gap-3">
                      <dt className="w-14 shrink-0 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Phone
                      </dt>
                      <dd>
                        <a
                          href={`tel:${orgContact.contact_phone.replace(/[^\d+]/g, "")}`}
                          className="font-medium text-foreground underline-offset-2 hover:underline"
                        >
                          {orgContact.contact_phone}
                        </a>
                      </dd>
                    </div>
                  )}
                </dl>
              </div>
            )}
          </div>
          {/* close p-6 sm:p-8 inner wrapper */}
        </div>
        {/* close sollos-card */}

        {/* Their way to everything else, from the message they already have.
            Not for the office: pressing it emails the client a way in they
            never asked for. */}
        {invoice.status !== "draft" && invoice.client?.email && viewer.status !== "not-a-client" && (
          <EmailMeIn
            action={invoiceEmailMeInAction}
            token={token}
            signedIn={viewer.status === "ok"}
            className="mt-6 print:hidden"
          />
        )}

        <p className="mt-6 text-center text-[11px] text-muted-foreground">
          {orgContact.contact_email || orgContact.contact_phone
            ? `Sent on behalf of ${invoice.organization?.name ?? "the sender"} via Sollos.`
            : `Questions? Reply to the email this invoice came from and ${invoice.organization?.name ?? "the sender"} will get back to you.`}
        </p>
      </div>
    </main>
  );
}

function Banner({
  tone,
  children,
}: {
  tone: "green" | "amber" | "neutral";
  children: React.ReactNode;
}) {
  const cls =
    tone === "green"
      ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-200"
      : tone === "amber"
        ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-200"
        : "border-border bg-muted/30 text-muted-foreground";
  return (
    <div className={`mt-5 rounded-md border px-4 py-3 text-sm ${cls}`}>
      {children}
    </div>
  );
}

function SummaryRow({
  label,
  value,
  tone = "neutral",
  bold = false,
}: {
  label: string;
  value: string;
  tone?: "neutral" | "green";
  bold?: boolean;
}) {
  const color =
    tone === "green"
      ? "text-emerald-600 dark:text-emerald-400"
      : "text-foreground";
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd
        className={`font-mono tabular-nums ${color} ${
          bold ? "text-base font-bold" : ""
        }`}
      >
        {value}
      </dd>
    </div>
  );
}
