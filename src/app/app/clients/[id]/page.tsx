import { cn } from "@/lib/utils";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  Mail,
  Phone,
  MapPin,
  Star,
  Calendar,
  FileText,
  ChevronLeft,
  Pencil,
  Receipt,
  ClipboardList,
  RotateCw,
  UserCheck,
} from "lucide-react";
import { requireMembership, can } from "@/lib/auth";
import { getUnbilledCompletedBookings } from "@/lib/billed-bookings";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import {
  StatusBadge,
  bookingStatusTone,
  invoiceStatusTone,
  estimateStatusTone,
} from "@/components/status-badge";
import {
  formatDateTime,
  formatCurrencyCents,
  humanizeEnum,
  formatDurationMinutes,
} from "@/lib/format";
import { priceRangeLabel } from "@/lib/estimate-lines";
import { getOrgCurrency } from "@/lib/org-currency";
import { PortalInviteButton } from "./portal-invite-button";
import { ClientNotificationsCard } from "./notifications-card";
import { fetchOrgNotificationContext } from "../org-contact-default";
import { SmsOptInButton } from "./sms-opt-in-button";
import { ClientPropertiesCard, type PropertyRow } from "./properties-card";
import { ClientDocumentsCard, type ClientDocument } from "./documents-card";
import { ClientMediaCard } from "@/components/client-media-card";
import { fetchClientMedia } from "@/lib/client-media";
import { EmailClientDialog } from "./email-client-dialog";
import { SentEmailsCard, type SentEmail } from "./sent-emails-card";
import { memberDisplayName } from "@/lib/member-display";
import { getOrgSender } from "@/lib/email";
import { ArchiveClientCard } from "./archive-card";
import { archiveCancelWindowStartIso } from "@/lib/client-offboarding";
import { getOrgTimezone } from "@/lib/org-timezone";
import {
  markGbpReviewedAction,
  optOutGbpAction,
  resetGbpAction,
  forceResendGbpAction,
} from "../actions";

export const metadata = { title: "Client" };

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const membership = await requireMembership();
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const admin = createSupabaseAdminClient();
  const adminDb = admin;
  const seesMoney = can(membership, "invoicing");

  // Every read below that needs only the client id starts here, beside the
  // client itself. This page used to ask them one after another — the
  // client, then the referrer, properties, the archive counts, unbilled
  // work, the review link, the contact defaults, documents, home media,
  // emails, the sender — thirteen database round trips end to end on the
  // test stack (2026-11-21), each waiting on the last for no reason but
  // the order they were written in. The client row is still checked first
  // (notFound) before anything is shown; reads for a client in another org
  // come back empty under RLS or the explicit org filters, as before.
  //
  // Properties + how many jobs each has, so archiving can say what it
  // affects. Admin client because client_properties.access_notes holds door
  // codes and this page is the one place they are meant to be edited; the
  // read is org-scoped immediately below.
  const propertiesPromise = Promise.all([
    admin
      .from("client_properties" as never)
      .select("id, label, address, access_notes, notes")
      .eq("client_id" as never, id as never)
      .eq("organization_id" as never, membership.organization_id as never)
      .is("archived_at" as never, null as never)
      .order("label" as never) as unknown as Promise<{
      data: Array<Omit<PropertyRow, "bookingCount">> | null;
    }>,
    // ALL of this client's property-linked bookings, one column — the
    // archive confirm quotes these counts, and tallying them from the
    // recent-10 list above told an owner a 200-job property had "0 jobs".
    admin
      .from("bookings")
      .select("property_id")
      .eq("client_id", id)
      .not("property_id", "is", null) as unknown as Promise<{
      data: Array<{ property_id: string | null }> | null;
    }>,
  ]);
  // What the Archive button would sweep — counted here so the confirm can
  // state consequences instead of asking for blind trust. Head counts only.
  // Asked for every client, archived or not: an archived client's page
  // ignores the answer (below), and waiting to learn which cost a trip.
  const archiveSweepPromise = Promise.all([
    // Same window the sweep uses, read from the same helper so the two
    // can't drift. Slight overcount is possible — the sweep also spares
    // billed jobs — and that's the safe direction for a confirm to err.
    supabase
      .from("bookings")
      .select("id", { count: "exact", head: true })
      .eq("client_id", id)
      .gte("scheduled_at", archiveCancelWindowStartIso())
      .in("status", ["pending", "confirmed"]),
    supabase
      .from("booking_series")
      .select("id", { count: "exact", head: true })
      .eq("client_id", id)
      .eq("active" as never, true as never),
  ]);
  // How much of this client's finished work is still unbilled. Cheap enough to
  // compute here, and it's what turns "New invoice" from a blank form into an
  // answer — the count rides on the button so she knows what's outstanding
  // BEFORE clicking, rather than having to hold it in her head.
  const unbilledPromise = seesMoney
    ? getUnbilledCompletedBookings(supabase, id).then((rows) => rows.length)
    : Promise.resolve(0);
  // Preconditions for Reset / Force-resend on the GBP review panel.
  // The cron requires the client to have an email AND the org to
  // have google_review_url set. If either is missing the cron
  // silently skips and the owner is confused why no email goes out.
  // We disable the buttons in the panel + show a hint so the cause
  // is discoverable from the UI. The server action also refuses.
  const orgGbpPromise = Promise.resolve(
    supabase
      .from("organizations")
      .select("google_review_url")
      .eq("id", membership.organization_id)
      .maybeSingle(),
  ) as unknown as Promise<{
    data: { google_review_url: string | null } | null;
  }>;
  const notificationContextPromise = fetchOrgNotificationContext(membership.organization_id);
  // Documents attached to this client's record (signed invoices etc.).
  // Admin client + explicit org filter: the client row above already
  // proved this client is in the caller's org, and the org filter keeps
  // a multi-org account from ever crossing streams.
  const docsPromise = (Promise.resolve(
    adminDb
      .from("client_documents" as never)
      .select("id, category, label, file_name, size_bytes, file_path, created_at")
      .eq("client_id" as never, id)
      .eq("organization_id" as never, membership.organization_id as never)
      .order(
        "created_at" as never,
        { ascending: false } as never,
      ),
  ) as unknown as Promise<{
    data: Array<{
      id: string;
      category: string;
      label: string;
      file_name: string;
      size_bytes: number | null;
      file_path: string;
      created_at: string;
    }> | null;
  }>).then(async ({ data: rawDocs }) =>
    // Sign each file so the card can offer a (short-lived) download link.
    Promise.all(
      (rawDocs ?? []).map(async (d): Promise<ClientDocument> => {
        const { data } = await adminDb.storage
          .from("client-documents")
          .createSignedUrl(d.file_path, 3600);
        return {
          id: d.id,
          category: d.category,
          label: d.label,
          file_name: d.file_name,
          size_bytes: d.size_bytes,
          created_at: d.created_at,
          url: data?.signedUrl ?? null,
        };
      }),
    ),
  );
  const homeMediaPromise = fetchClientMedia(id);
  // The sent folder: hand-written emails to this client. Same admin
  // client + org filter as documents, newest first, capped so a chatty
  // account doesn't make the profile scroll forever.
  const emailsPromise = Promise.resolve(
    adminDb
      .from("client_emails" as never)
      .select(
        "id, subject, to_email, status, error, created_at, attachments, sender:memberships!client_emails_sent_by_fkey(display_name, profile:profiles(full_name))",
      )
      .eq("client_id" as never, id)
      .eq("organization_id" as never, membership.organization_id as never)
      .order("created_at" as never, { ascending: false } as never)
      .limit(20),
  ) as unknown as Promise<{
    data: Array<{
      id: string;
      subject: string;
      to_email: string;
      status: "sent" | "failed";
      error: string | null;
      created_at: string;
      attachments: Array<{ name: string }> | null;
      sender: {
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  }>;
  const canEdit =
    membership.role === "owner" ||
    membership.role === "admin" ||
    membership.role === "manager";
  // Where a reply to a hand-written email would land — shown in the
  // compose dialog so nobody assumes an inbox that isn't wired. Asked
  // whenever this person could compose; used only when the client has an
  // email and isn't archived (canCompose, below).
  const orgSenderPromise =
    canEdit && can(membership, "clients")
      ? getOrgSender(membership.organization_id)
      : Promise.resolve(null);
  // None of these may surface as an unhandled rejection if the page stops
  // early (notFound, or a failed client read): each is awaited below.
  for (const p of [
    propertiesPromise,
    archiveSweepPromise,
    unbilledPromise,
    orgGbpPromise,
    notificationContextPromise,
    docsPromise,
    homeMediaPromise,
    emailsPromise,
    orgSenderPromise,
  ] as Promise<unknown>[]) {
    p.catch(() => {});
  }
  const [tz, currency] = await Promise.all([
    getOrgTimezone(membership.organization_id),
    getOrgCurrency(membership.organization_id),
  ]);

  const [
    clientResult,
    bookingsResult,
    invoicesResult,
    estimatesResult,
    reviewsResult,
  ] = await Promise.all([
    supabase
      .from("clients")
      .select(
        "id, name, email, phone, address, notes, preferred_contact, contact_preference, contact_overrides, balance_cents, created_at, archived_at, profile_id, portal_invited_at, portal_accepted_at, portal_invite_expires_at, referred_by_client_id, gbp_review_state, gbp_first_asked_at, gbp_last_asked_at, gbp_clicked_at, gbp_reminders_sent, gbp_unsubscribed_at, sms_opted_in, sms_opt_in_requested_at",
      )
      .eq("id", id)
      .maybeSingle() as unknown as Promise<{
      data: {
        id: string;
        name: string;
        email: string | null;
        phone: string | null;
        address: string | null;
        notes: string | null;
        preferred_contact: string;
        balance_cents: number;
        created_at: string;
        archived_at: string | null;
        profile_id: string | null;
        portal_invited_at: string | null;
        portal_accepted_at: string | null;
        portal_invite_expires_at: string | null;
        referred_by_client_id: string | null;
        gbp_review_state: string;
        gbp_first_asked_at: string | null;
        gbp_last_asked_at: string | null;
        gbp_clicked_at: string | null;
        gbp_reminders_sent: number;
        gbp_unsubscribed_at: string | null;
        sms_opted_in: boolean;
        contact_preference: string | null;
        contact_overrides: Record<string, string> | null;
        sms_opt_in_requested_at: string | null;
      } | null;
      error: { message: string } | null;
    }>,

    // Each of these four asks for `count: "exact"` alongside a .limit(10).
    // PostgREST counts the WHOLE matching set and still returns only the
    // capped rows, in one round trip — so the stat tiles can be honest while
    // the lists stay short.
    //
    // They used to count the capped array itself, so every tile silently
    // stopped at 10. On Svit that made seven clients' invoice counts wrong
    // (Khual Tai Thul reads 10, has 20) and nearly every recurring client's
    // booking count wrong, while "Recent invoices" showed 10 of 20 with
    // nothing saying so — an owner working a client's invoices from this page
    // was working off a truncated list and had no way to know.
    supabase
      .from("bookings")
      .select(
        "id, scheduled_at, duration_minutes, status, service_type, address, property_id",
        { count: "exact" },
      )
      .eq("client_id", id)
      .order("scheduled_at", { ascending: false })
      .limit(10),

    supabase
      .from("invoices")
      .select("id, number, status, amount_cents, due_date, sent_at", {
        count: "exact",
      })
      .eq("client_id", id)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .limit(10) as unknown as Promise<{
      data: Array<{
        id: string;
        number: number;
        status: string;
        amount_cents: number;
        due_date: string | null;
        sent_at: string | null;
      }> | null;
      count: number | null;
      error: unknown;
    }>,

    supabase
      .from("estimates")
      .select("id, status, total_cents, total_high_cents, service_description, created_at", {
        count: "exact",
      })
      .eq("client_id", id)
      .order("created_at", { ascending: false })
      .limit(10) as unknown as Promise<{
      data: Array<{
        id: string;
        status: string;
        total_cents: number;
        total_high_cents: number | null;
        service_description: string | null;
        created_at: string;
      }> | null;
      count: number | null;
      error: unknown;
    }>,

    supabase
      .from("reviews")
      .select("id, rating, comment, created_at", { count: "exact" })
      .eq("client_id", id)
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const { data: client, error } = clientResult;
  if (error) throw error;
  if (!client) notFound();

  // Fetch referrer name if this client was referred by someone. The one
  // read that needs the client row; everything else was started above.
  const [
    { data: referrer },
    [{ data: propertyData }, { data: propertyJobRows }],
    sweepCounts,
    unbilledCount,
    { data: orgGbp },
    { orgDefault: orgContactDefault, smsEnabled: orgSmsEnabled },
    clientDocuments,
    homeMedia,
    { data: rawEmails },
    orgSenderIfAny,
  ] = await Promise.all([
    client.referred_by_client_id
      ? (supabase
          .from("clients")
          .select("id, name")
          .eq("id", client.referred_by_client_id)
          .maybeSingle() as unknown as Promise<{
          data: { id: string; name: string } | null;
        }>)
      : Promise.resolve({ data: null as { id: string; name: string } | null }),
    propertiesPromise,
    archiveSweepPromise,
    unbilledPromise,
    orgGbpPromise,
    notificationContextPromise,
    docsPromise,
    homeMediaPromise,
    emailsPromise,
    orgSenderPromise,
  ]);
  const referrerName: string | null = referrer?.name ?? null;
  const referrerId: string | null = referrer?.id ?? null;

  // Cast: property_id postdates the generated types (migration
  // 20260810010000), and one unknown column turns the whole row type into
  // SelectQueryError. Drop once the types are regenerated.
  const bookings = (bookingsResult.data ?? []) as unknown as Array<{
    id: string;
    scheduled_at: string;
    duration_minutes: number | null;
    status: string;
    service_type: string;
    address: string | null;
    property_id: string | null;
  }>;
  // A manager whose "Invoices & estimates" access is off can read the client,
  // not the money: no balance, no invoice list, no invoice or estimate counts.
  const invoices = seesMoney ? invoicesResult.data ?? [] : [];
  const estimates = estimatesResult.data ?? [];
  const reviews = reviewsResult.data ?? [];

  // Totals for the whole set, not just the ten rows above. Falls back to the
  // array length if a count ever comes back null, which is never worse than
  // what this page did before.
  const bookingsTotal = bookingsResult.count ?? bookings.length;
  const invoicesTotal = invoicesResult.count ?? invoices.length;
  const estimatesTotal = estimatesResult.count ?? estimates.length;
  const reviewsTotal = reviewsResult.count ?? reviews.length;

  const jobsPerProperty = new Map<string, number>();
  for (const b of propertyJobRows ?? []) {
    if (b.property_id) {
      jobsPerProperty.set(
        b.property_id,
        (jobsPerProperty.get(b.property_id) ?? 0) + 1,
      );
    }
  }
  const propertyRows: PropertyRow[] = (propertyData ?? []).map((p) => ({
    ...p,
    bookingCount: jobsPerProperty.get(p.id) ?? 0,
  }));

  const canArchive =
    membership.role === "owner" || membership.role === "admin";
  const isArchived = Boolean(client.archived_at);

  const [futureBk, activeSeries] = isArchived
    ? [{ count: 0 }, { count: 0 }]
    : sweepCounts;
  const gbpPreconditionsMet = !!client.email && !!orgGbp?.google_review_url;

  const sentEmails: SentEmail[] = (rawEmails ?? []).map((e) => ({
    id: e.id,
    subject: e.subject,
    to_email: e.to_email,
    status: e.status,
    error: e.error,
    created_at: e.created_at,
    attachments: Array.isArray(e.attachments) ? e.attachments : [],
    sender_name: e.sender ? memberDisplayName(e.sender) : null,
  }));
  // Where a reply to a hand-written email would land — shown in the
  // compose dialog so nobody assumes an inbox that isn't wired.
  const canCompose = Boolean(canEdit && can(membership, "clients") && client.email && !isArchived);
  const orgSender = canCompose ? orgSenderIfAny : null;
  const replyTo = orgSender?.replyTo ?? (orgSender && orgSender.from !== "noreply@sollos3.com" ? orgSender.from : null);

  return (
    <PageShell
      title={client.name}
      description="Client overview"
      actions={
        <div className="flex items-center gap-2">
          <Link
            href="/app/clients"
            className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            Clients
          </Link>
          <Link
            href={`/app/clients/${id}/statement`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <FileText className="h-3.5 w-3.5" />
            Statement
          </Link>
          {(membership.role === "owner" || membership.role === "admin") && (
            <PortalInviteButton
              clientId={client.id}
              clientEmail={client.email}
              hasPortalAccess={Boolean(client.profile_id)}
              portalInvitedAt={client.portal_invited_at}
              portalInviteExpiresAt={client.portal_invite_expires_at}
            />
          )}
          {canCompose && client.email && (
            <EmailClientDialog
              clientId={id}
              clientName={client.name}
              clientEmail={client.email}
              replyTo={replyTo}
              documents={clientDocuments.map((d) => ({
                id: d.id,
                label: d.label,
                file_name: d.file_name,
                size_bytes: d.size_bytes,
                category: d.category,
              }))}
            />
          )}
          {canEdit && !isArchived && can(membership, "invoicing") && (
            <Link
              href={`/app/invoices/new?client_id=${id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
              title={
                unbilledCount > 0
                  ? `${unbilledCount} completed job${unbilledCount === 1 ? "" : "s"} with no invoice linked to them`
                  : "Every completed job is linked to an invoice"
              }
            >
              <Receipt className="h-3.5 w-3.5" />
              New invoice
              {/* The count is the point. Landing on a blank invoice form and
                  having to remember what's outstanding is how July 24 and 31
                  got missed off the Qual invoice. */}
              {unbilledCount > 0 && (
                <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                  {unbilledCount}
                </span>
              )}
            </Link>
          )}
          {canEdit && !isArchived && (
            <Link
              href={`/app/estimates/new?client_id=${id}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <FileText className="h-3.5 w-3.5" />
              New estimate
            </Link>
          )}
          {canEdit && !isArchived && (
            <Link
              href={`/app/bookings/new?client_id=${id}`}
              className={buttonVariants({ variant: "default", size: "sm" })}
            >
              <Calendar className="h-3.5 w-3.5" />
              New booking
            </Link>
          )}
          {canEdit && (
            <Link
              href={`/app/clients/${id}/edit`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit
            </Link>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {/* ── Archived banner ── */}
        {isArchived && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/60 bg-amber-50 px-4 py-3 dark:border-amber-900/40 dark:bg-amber-950/20">
            <div className="text-sm text-amber-900 dark:text-amber-200">
              <p className="font-semibold">
                Archived{" "}
                {client.archived_at &&
                  formatDateTime(client.archived_at, tz).split(" · ")[0]}
              </p>
              <p className="mt-0.5 text-xs opacity-90">
                Hidden from lists, pickers, and billing runs; portal sign-in
                locked. History and any unpaid invoices stay live below.
              </p>
            </div>
            {canArchive && (
              <ArchiveClientCard
                clientId={client.id}
                clientName={client.name}
                archived
                futureBookings={0}
                activeSeries={0}
                hasPortalAccess={Boolean(client.profile_id)}
              />
            )}
          </div>
        )}

        {/* ── Client info card ── */}
        <div className="rounded-lg border border-border bg-card p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="text-lg font-bold">{client.name}</h2>
              {client.email && (
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <a
                    href={`mailto:${client.email}`}
                    className="hover:text-foreground hover:underline underline-offset-2"
                  >
                    {client.email}
                  </a>
                </p>
              )}
              {client.phone && (
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Phone className="h-3.5 w-3.5 shrink-0" />
                  <a
                    href={`tel:${client.phone}`}
                    className="hover:text-foreground hover:underline underline-offset-2"
                  >
                    {client.phone}
                  </a>
                </p>
              )}
              <div className="pt-0.5">
                <SmsOptInButton
                  clientId={client.id}
                  hasPhone={Boolean(client.phone)}
                  optedIn={client.sms_opted_in}
                  requestedAt={client.sms_opt_in_requested_at}
                />
              </div>
              {client.address && (
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  {client.address}
                </p>
              )}
            </div>

            <div className="flex shrink-0 flex-col items-end gap-2 text-right">
              {seesMoney && (
              <div>
                <p className="text-xs text-muted-foreground">Balance owing</p>
                <p
                  className={`text-lg font-bold tabular-nums ${
                    client.balance_cents > 0
                      ? "text-rose-600"
                      : "text-foreground"
                  }`}
                >
                  {formatCurrencyCents(client.balance_cents, currency)}
                </p>
              </div>
              )}
              <StatusBadge tone="neutral">
                Prefers {humanizeEnum(client.preferred_contact)}
              </StatusBadge>
            </div>
          </div>

          {client.notes && (
            <div className="mt-4 rounded-md bg-muted/40 px-3 py-2">
              <p className="text-xs font-semibold text-muted-foreground">
                Notes
              </p>
              <p className="mt-0.5 text-sm">{client.notes}</p>
            </div>
          )}

          {referrerName && (
            <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
              <UserCheck className="h-3.5 w-3.5 shrink-0" />
              Referred by{" "}
              <Link
                href={`/app/clients/${referrerId}`}
                className="font-medium text-foreground hover:underline underline-offset-2"
              >
                {referrerName}
              </Link>
            </p>
          )}

          <p className="mt-3 text-[11px] text-muted-foreground">
            Client since{" "}
            {new Date(client.created_at).toLocaleDateString("en-US", {
              month: "long",
              year: "numeric",
              timeZone: tz,
            })}
          </p>
        </div>

        <ClientPropertiesCard
          clientId={client.id}
          properties={propertyRows}
          canEdit={canEdit}
        />

        {/* ── Stats row ── */}
        <ClientNotificationsCard
          clientId={client.id}
          canEdit={canEdit}
          orgDefault={orgContactDefault}
          smsEnabled={orgSmsEnabled}
          contactPreference={client.contact_preference}
          contactOverrides={
            client.contact_overrides as
              import("@/lib/notification-preferences").ContactOverrides | null
          }
          hasEmail={Boolean(client.email)}
          smsOptedIn={client.sms_opted_in}
        />

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            {
              label: "Bookings",
              value: bookingsTotal,
              icon: Calendar,
              href: `/app/bookings?client=${id}`,
            },
            {
              label: "Invoices",
              value: invoicesTotal,
              icon: Receipt,
              href: `/app/invoices?client=${id}`,
            },
            {
              label: "Estimates",
              value: estimatesTotal,
              icon: ClipboardList,
              href: `/app/estimates?client=${id}`,
            },
            {
              label: "Reviews",
              value: reviewsTotal,
              icon: Star,
              href: undefined,
            },
          ]
            .filter((t) => seesMoney || (t.label !== "Invoices" && t.label !== "Estimates"))
            .map(({ label, value, icon: Icon, href }) => {
            const inner = (
              <>
                <Icon className="h-4 w-4 text-muted-foreground" />
                <span className="text-2xl font-bold tabular-nums">{value}</span>
                <span className="text-xs text-muted-foreground">{label}</span>
              </>
            );
            return href ? (
              <Link
                key={label}
                href={href}
                className="flex flex-col items-center gap-1 rounded-lg border border-border bg-card p-4 text-center transition-colors hover:bg-muted/50"
              >
                {inner}
              </Link>
            ) : (
              <div
                key={label}
                className="flex flex-col items-center gap-1 rounded-lg border border-border bg-card p-4 text-center"
              >
                {inner}
              </div>
            );
          })}
        </div>

        {/* ── Google review status ──
            One-row panel showing where this client sits in the Google-
            review request flow. Owners can override the cron from here:
            mark-as-reviewed (silences future asks), opt-out (customer
            asked us to stop), reset (start the cycle over), or
            force-resend (queue for tomorrow's cron). */}
        <GbpReviewPanel
          clientId={client.id}
          state={client.gbp_review_state}
          firstAskedAt={client.gbp_first_asked_at}
          lastAskedAt={client.gbp_last_asked_at}
          clickedAt={client.gbp_clicked_at}
          remindersSent={client.gbp_reminders_sent}
          unsubscribedAt={client.gbp_unsubscribed_at}
          canEdit={["owner", "admin", "manager"].includes(membership.role)}
          preconditionsMet={gbpPreconditionsMet}
          missingEmail={!client.email}
          missingOrgUrl={!orgGbp?.google_review_url}
        />

        <div className="grid gap-6 lg:grid-cols-2">
          {/* ── Bookings ── */}
          <Section
            title="Recent bookings"
            emptyText="No bookings yet."
            viewAllHref={`/app/bookings?client=${id}`}
            total={bookingsTotal}
          >
            {bookings.map((b) => (
              <div
                key={b.id}
                className="flex items-start justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/50"
              >
                <Link href={`/app/bookings/${b.id}`} className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {humanizeEnum(b.service_type)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatDateTime(b.scheduled_at, tz)}
                    {b.duration_minutes
                      ? ` · ${formatDurationMinutes(b.duration_minutes)}`
                      : ""}
                  </p>
                </Link>
                <span className="flex shrink-0 items-center gap-1.5">
                  {/* Repeating last month's job shouldn't require opening
                      it first — same Book again the booking page offers:
                      the new-booking form, filled in from this job. */}
                  {b.status === "completed" && canEdit && (
                    <Link
                      href={`/app/bookings/new?from_booking=${b.id}`}
                      title="Book again — same job, you pick the date"
                      className="rounded-md border border-border p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <RotateCw className="h-3.5 w-3.5" />
                    </Link>
                  )}
                  <StatusBadge
                    tone={bookingStatusTone(
                      b.status as
                        | "pending"
                        | "confirmed"
                        | "en_route"
                        | "in_progress"
                        | "completed"
                        | "cancelled",
                    )}
                  >
                    {humanizeEnum(b.status)}
                  </StatusBadge>
                </span>
              </div>
            ))}
          </Section>

          {/* ── Invoices ── */}
          {seesMoney && (
          <Section
            title="Recent invoices"
            emptyText="No invoices yet."
            // Scoped to THIS client, like the bookings section above it.
            // "View all" from inside a client meant every invoice in the
            // business, so following it lost the person you were reading
            // about and left you filtering your way back.
            viewAllHref={`/app/invoices?client=${id}`}
            total={invoicesTotal}
          >
            {invoices.map((inv) => (
              <Link
                key={inv.id}
                // Carry the origin so Back returns to this client rather than
                // the whole ledger.
                href={`/app/invoices/${inv.id}?_return=${encodeURIComponent(
                  `/app/clients/${id}`,
                )}`}
                className="flex items-start justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/50"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">
                    INV-{String(inv.number).padStart(3, "0")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatCurrencyCents(inv.amount_cents, currency)}
                    {inv.due_date
                      ? ` · Due ${new Date(inv.due_date).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`
                      : ""}
                  </p>
                </div>
                <StatusBadge
                  tone={invoiceStatusTone(
                    inv.status as
                      | "draft"
                      | "sent"
                      | "partially_paid"
                      | "paid"
                      | "overdue"
                      | "void",
                  )}
                >
                  {humanizeEnum(inv.status)}
                </StatusBadge>
              </Link>
            ))}
          </Section>
          )}

          {/* ── Home photos & videos ── */}
          <ClientMediaCard clientId={id} items={homeMedia} canManage={canEdit} />

          {/* ── Documents ── */}
          <ClientDocumentsCard
            clientId={id}
            documents={clientDocuments}
            canEdit={canEdit}
            tz={tz}
          />

          {/* ── Sent emails ── */}
          <SentEmailsCard
            emails={sentEmails}
            timeZone={tz}
            canCompose={canCompose}
          />

          {/* ── Estimates ── */}
          <Section
            title="Recent estimates"
            emptyText="No estimates yet."
            viewAllHref={`/app/estimates`}
            total={estimatesTotal}
          >
            {estimates.map((est) => (
              <Link
                key={est.id}
                href={`/app/estimates/${est.id}/edit`}
                className="flex items-start justify-between gap-3 rounded-md px-2 py-2 transition-colors hover:bg-muted/50"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {est.service_description ?? "Estimate"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {priceRangeLabel(est.total_cents, est.total_high_cents, currency)} ·{" "}
                    {new Date(est.created_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: tz,
                    })}
                  </p>
                </div>
                <StatusBadge
                  tone={estimateStatusTone(
                    est.status as
                      "draft" | "sent" | "approved" | "declined" | "expired",
                  )}
                >
                  {humanizeEnum(est.status)}
                </StatusBadge>
              </Link>
            ))}
          </Section>

          {/* ── Reviews ── */}
          <Section title="Reviews" emptyText="No reviews yet.">
            {reviews.map((rev) => (
              <div key={rev.id} className="rounded-md px-2 py-2">
                <div className="flex items-center gap-1">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`h-3.5 w-3.5 ${
                        s <= (rev.rating ?? 0)
                          ? "fill-amber-400 text-amber-400"
                          : "fill-muted text-muted"
                      }`}
                    />
                  ))}
                  <span className="ml-1 text-xs text-muted-foreground">
                    {new Date(rev.created_at).toLocaleDateString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      timeZone: tz,
                    })}
                  </span>
                </div>
                {rev.comment && (
                  <p className="mt-1 text-sm text-muted-foreground line-clamp-3">
                    {rev.comment}
                  </p>
                )}
              </div>
            ))}
          </Section>
        </div>

        {/* ── Archive — the "done with this client" move, with its
            consequences stated before the click. Owner/admin only. ── */}
        {canArchive && !isArchived && (
          <ArchiveClientCard
            clientId={client.id}
            clientName={client.name}
            archived={false}
            futureBookings={futureBk.count ?? 0}
            activeSeries={activeSeries.count ?? 0}
            hasPortalAccess={Boolean(client.profile_id)}
          />
        )}
      </div>
    </PageShell>
  );
}

function Section({
  title,
  emptyText,
  viewAllHref,
  total,
  children,
}: {
  title: string;
  emptyText: string;
  viewAllHref?: string;
  /** Size of the WHOLE set. These lists cap at 10, and saying so is the
   *  point: a client with 20 invoices showed 10 with nothing to indicate
   *  it, so anyone working a client's invoices from this page was reading a
   *  truncated list and had no way to tell. */
  total?: number;
  children: React.ReactNode;
}) {
  const shown = Array.isArray(children) ? children.filter(Boolean).length : 0;
  const hasItems = Array.isArray(children)
    ? children.filter(Boolean).length > 0
    : Boolean(children);
  const truncated = total != null && total > shown && shown > 0;

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="flex items-baseline gap-2 text-sm font-semibold">
          {title}
          {truncated && (
            <span className="text-xs font-normal text-muted-foreground">
              Showing {shown} of {total}
            </span>
          )}
        </h3>
        {viewAllHref && (
          <Link
            href={viewAllHref}
            className={cn(
              "shrink-0 text-xs hover:text-foreground",
              // When the list is cut off, this link is the only way to the
              // rest — stop it reading as decoration.
              truncated
                ? "font-medium text-foreground underline underline-offset-2"
                : "text-muted-foreground",
            )}
          >
            {truncated ? `View all ${total} →` : "View all →"}
          </Link>
        )}
      </div>
      {hasItems ? (
        <div className="divide-y divide-border/50">{children}</div>
      ) : (
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      )}
    </div>
  );
}

/**
 * Per-client Google review-request state + manual overrides.
 *
 * The state machine lives in the DB; this just visualizes it and
 * exposes the override actions. Buttons render based on which
 * transitions are sensible from the current state:
 *
 *   never_asked  →  no actions yet (cron will pick them up on first job)
 *   pending      →  Mark reviewed | Stop asking | Force resend
 *   clicked      →  (terminal — cron won't ask again) | Reset
 *   reviewed     →  Reset
 *   opted_out    →  Reset
 *   lapsed       →  Reset
 */
function GbpReviewPanel({
  clientId,
  state,
  firstAskedAt,
  lastAskedAt,
  clickedAt,
  remindersSent,
  unsubscribedAt,
  canEdit,
  preconditionsMet,
  missingEmail,
  missingOrgUrl,
}: {
  clientId: string;
  state: string;
  firstAskedAt: string | null;
  lastAskedAt: string | null;
  clickedAt: string | null;
  remindersSent: number;
  unsubscribedAt: string | null;
  canEdit: boolean;
  /** True when the client has an email AND the org has
   *  google_review_url set — both required for the cron to actually
   *  send mail. When false, Reset / Force-resend would silently
   *  result in no email; we disable those buttons and surface why. */
  preconditionsMet: boolean;
  missingEmail: boolean;
  missingOrgUrl: boolean;
}) {
  const statusCopy = (() => {
    switch (state) {
      case "never_asked":
        return {
          label: "Not asked yet",
          tone: "neutral" as const,
          detail:
            "Will be asked 48 hours after their first completed booking. No action needed.",
        };
      case "pending":
        return {
          label: "Asking",
          tone: "amber" as const,
          detail: `Asked ${formatRelative(firstAskedAt)}${
            remindersSent > 0
              ? `, ${remindersSent} reminder${remindersSent === 1 ? "" : "s"} sent`
              : ""
          }. Reminders continue until they click the link or hit the cap.`,
        };
      case "clicked":
        return {
          label: "Clicked ✓",
          tone: "green" as const,
          detail: `Clicked ${formatRelative(clickedAt)}. No more emails — we treat a click as done.`,
        };
      case "reviewed":
        return {
          label: "Reviewed ✓",
          tone: "green" as const,
          detail: "Marked as reviewed. No more emails.",
        };
      case "opted_out":
        return {
          label: "Opted out",
          tone: "neutral" as const,
          detail: `Customer unsubscribed${unsubscribedAt ? ` ${formatRelative(unsubscribedAt)}` : ""}. They still get other emails.`,
        };
      case "lapsed":
        return {
          label: "Stopped (no response)",
          tone: "neutral" as const,
          detail: `Hit the reminder cap after ${remindersSent} reminder${remindersSent === 1 ? "" : "s"} without a click. Click Reset to start over.`,
        };
      default:
        return {
          label: state,
          tone: "neutral" as const,
          detail: "Unknown state.",
        };
    }
  })();

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Star className="h-4 w-4 text-muted-foreground" />
            <h3 className="text-sm font-semibold">Google review status</h3>
            <StatusBadge tone={statusCopy.tone}>{statusCopy.label}</StatusBadge>
          </div>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {statusCopy.detail}
          </p>
          {state === "pending" && lastAskedAt && (
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              Last email sent {formatRelative(lastAskedAt)}.
            </p>
          )}
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            {(state === "pending" || state === "never_asked") && (
              <>
                <form action={markGbpReviewedAction}>
                  <input type="hidden" name="id" value={clientId} />
                  <button
                    type="submit"
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted"
                  >
                    Mark reviewed
                  </button>
                </form>
                <form action={optOutGbpAction}>
                  <input type="hidden" name="id" value={clientId} />
                  <button
                    type="submit"
                    className="rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted"
                  >
                    Stop asking
                  </button>
                </form>
                {state === "pending" && (
                  <form action={forceResendGbpAction}>
                    <input type="hidden" name="id" value={clientId} />
                    <button
                      type="submit"
                      disabled={!preconditionsMet}
                      className="rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-background"
                    >
                      Resend now
                    </button>
                  </form>
                )}
              </>
            )}
            {["clicked", "reviewed", "opted_out", "lapsed"].includes(state) && (
              <form action={resetGbpAction}>
                <input type="hidden" name="id" value={clientId} />
                <button
                  type="submit"
                  disabled={!preconditionsMet}
                  className="rounded-md border border-border bg-background px-2.5 py-1 text-xs hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-background"
                >
                  Reset
                </button>
              </form>
            )}
          </div>
        )}
      </div>
      {/* Precondition hint — only when one of the asking-related actions
          is disabled. Tells the owner exactly what's missing so they
          don't sit there confused after clicking. */}
      {canEdit && !preconditionsMet && (
        <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-[11px] text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <strong>Reset and Resend are disabled</strong> because{" "}
          {missingEmail && missingOrgUrl
            ? "this client has no email AND your Google review URL isn't configured"
            : missingEmail
              ? "this client has no email on file"
              : "your Google review URL isn't configured"}
          . {missingOrgUrl && "Add it under Google review request in Settings → Automations → Messages to clients. "}
          {missingEmail && "Add an email to this client to unblock."}
        </p>
      )}
    </div>
  );
}

function formatRelative(iso: string | null): string {
  if (!iso) return "—";
  const diffMs = Date.now() - new Date(iso).getTime();
  const days = Math.floor(diffMs / (24 * 60 * 60 * 1000));
  if (days === 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
  if (days < 365) return `${Math.floor(days / 30)} months ago`;
  return `${Math.floor(days / 365)} year${Math.floor(days / 365) === 1 ? "" : "s"} ago`;
}
