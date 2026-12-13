import Link from "next/link";
import { notFound } from "next/navigation";
import {
  CalendarPlus,
  CheckCircle2,
  Copy,
  Pencil,
  Receipt,
  Send,
} from "lucide-react";
import { clientSaid as saidWhat } from "@/lib/client-job-requests";
import { requireMembership, can } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageShell } from "@/components/page-shell";
import { buttonVariants } from "@/components/ui/button";
import {
  StatusBadge,
  bookingStatusTone,
  formatBookingStatus,
  type StatusTone,
} from "@/components/status-badge";
import {
  formatCurrencyCents,
  formatDateTime,
  formatDurationMinutes,
  humanizeEnum,
} from "@/lib/format";
import { fetchJobPhotos, orgStampsJobPhotos } from "@/lib/job-photos";
import { memberDisplayName } from "@/lib/member-display";
import { jobStillOpen } from "@/lib/crew-eligibility";
import { InactiveCrewWarning } from "@/components/inactive-crew-warning";
import { getOrgTimezone } from "@/lib/org-timezone";
import { loadCoverNeeded } from "@/lib/cover-needed";
import { coverReason, leftOffSentence } from "@/lib/cover-needed-text";
import { clashesOnVisit } from "@/lib/crew-clashes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { alsoBookedSentence } from "@/lib/crew-clash-text";
import { PutOnAnywayButton } from "../put-on-anyway-button";
import { getFlaggedCrewIds } from "@/lib/crew-accommodations";
import { resolveFreelancerCoverageNames } from "@/lib/booking-coverage";
import { GenerateInvoiceButton } from "./generate-invoice-button";
import { PrepaymentCard, type PrepaymentRow } from "./prepayment-card";
import { zonedYmd } from "@/lib/wall-clock";
import { MakeRecurringButton } from "./make-recurring-button";
import { JobTimeline } from "./job-timeline";
import { loadJobState, loadJobTimeline } from "@/lib/job-sync";
import { describeRecurrence } from "@/lib/recurrence";
import { JobPhotos } from "@/app/field/jobs/[id]/job-photos";
import { ClientMediaCard } from "@/components/client-media-card";
import { fetchClientMedia } from "@/lib/client-media";
import {
  BookingChecklist,
  type BookingChecklistItem,
} from "@/app/app/checklists/booking-checklist";
import { AttachTemplateButton } from "@/app/app/checklists/attach-template-button";
import { AssignCrewButton } from "@/app/app/bookings/assign-crew-button";
import { SubmitButton } from "@/components/submit-button";
import { relayVisitNoteAction } from "../actions";
import { markBookingCompleteAction } from "@/app/app/bookings/actions";

export const metadata = { title: "Booking" };

type BookingStatus =
  | "pending"
  | "confirmed"
  | "en_route"
  | "in_progress"
  | "completed"
  | "cancelled";

type OfferStatus = "open" | "filled" | "cancelled" | "expired";

function offerTone(status: OfferStatus): StatusTone {
  switch (status) {
    case "open":
      return "blue";
    case "filled":
      return "green";
    case "cancelled":
      return "red";
    case "expired":
      return "amber";
  }
}

export default async function BookingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ _return?: string; note_error?: string; close_error?: string }>;
}) {
  const membership = await requireMembership();
  const canEdit = membership.role === "owner" || membership.role === "admin";
  const { id } = await params;
  // This page is itself reachable from the scheduler, so forward whatever
  // origin brought us here. Otherwise scheduler -> details -> edit -> save
  // would lose the board on the last hop.
  const { _return: returnTo, note_error: noteError, close_error: closeError } = await searchParams;
  const editHref = returnTo
    ? `/app/bookings/${id}/edit?_return=${encodeURIComponent(returnTo)}`
    : `/app/bookings/${id}/edit`;
  const supabase = await createSupabaseServerClient();
  const tz = await getOrgTimezone(membership.organization_id);
  // Left off by a series' crew save (another job at that time)? Read on its
  // own so the page never depends on it.
  // Kept with "Book anyway" (or from before the overlap guard): who on the
  // crew is on another job at the same time. Read beside the cover mark, on
  // its own, so the page never depends on it.
  let needsCover: string | null = null;
  // Left off for another job (not a last working day): the names the
  // office may put on anyway. Managers too, though the buttons along the top
  // of this page are for owners and admins: Book anyway is theirs everywhere.
  let coverPutOn: string[] = [];
  let doubleBooked: string | null = null;
  await Promise.all([
    loadCoverNeeded(membership.organization_id, { bookingIds: [id] })
      .then(([marked]) => {
        if (marked) {
          needsCover = coverReason(marked, tz);
          coverPutOn = marked.people.filter((p) => p.finishedOn == null).map((p) => p.name);
        }
      })
      .catch((err) => console.error("[booking] could not read whether this visit needs cover:", err)),
    clashesOnVisit(createSupabaseAdminClient(), membership.organization_id, id)
      .then((clashes) => {
        doubleBooked = alsoBookedSentence(clashes, tz);
      })
      .catch((err) => console.error("[booking] could not read this visit's clashes:", err)),
  ]);

  /*
   * What the CLIENT has said about this visit from their portal — a note for
   * the crew, or a skip. Shown here so the office can see it without the
   * client having phoned, which is the entire point of the portal.
   *
   * A skip still sitting at status='open' is the only kind that needs anyone
   * to do anything; auto-applied ones are inserted already resolved.
   */
  const { data: clientSaidRaw } = (await supabase
    .from("client_job_requests" as never)
    .select("id, kind, body, status, auto_applied, created_at")
    .eq("booking_id", id)
    .order("created_at", { ascending: false })) as unknown as {
    data: Array<{
      id: string;
      kind: string;
      body: string | null;
      status: string;
      auto_applied: boolean;
      created_at: string;
    }> | null;
  };
  const clientSaid = clientSaidRaw ?? [];

  const { data: booking, error } = (await supabase
    .from("bookings")
    .select(
      `
        id, scheduled_at, duration_minutes, service_type, service_type_label, status,
        total_cents, hourly_rate_cents, is_free, address, notes, created_at,
        estimate_id, series_id,
        client:clients ( id, name, phone, email, address, notes ),
        assigned:memberships!bookings_assigned_to_fkey (
          id, display_name, status, profile:profiles ( full_name )
        )
      `,
    )
    .eq("id", id)
    .maybeSingle()) as unknown as {
    data: {
      id: string;
      scheduled_at: string;
      duration_minutes: number;
      service_type: string;
      service_type_label: string | null;
      status: string;
      total_cents: number;
      hourly_rate_cents: number | null;
      address: string | null;
      notes: string | null;
      created_at: string;
      estimate_id: string | null;
      client: {
        id: string;
        name: string;
        phone: string | null;
        email: string | null;
        address: string | null;
        /** Standing profile note, read live — not the per-job `notes` above. */
        notes: string | null;
      } | null;
      assigned: {
        id: string;
        display_name: string | null;
        profile: { full_name: string } | null;
      } | null;
    } | null;
    error: { message: string } | null;
  };

  if (error) throw error;
  if (!booking) notFound();

  // Booked by a visitor on the company's booking page? Its own small read,
  // so this page still opens on a database without the column yet.
  const { data: onlineRow } = (await supabase
    .from("bookings")
    .select("booked_online_at" as never)
    .eq("id", id)
    .maybeSingle()) as unknown as { data: { booked_online_at: string | null } | null };
  const bookedOnline = Boolean(onlineRow?.booked_online_at);

  // Offer history for this booking — only visible to admins, RLS will
  // silently return zero rows for employees (and they shouldn't reach here
  // anyway).
  const { data: offers } = canEdit
    ? await supabase
        .from("job_offers")
        .select(
          `
            id, status, pay_cents, created_at, filled_at, filled_contact_id,
            dispatches:job_offer_dispatches ( id )
          `,
        )
        .eq("booking_id", id)
        .order("created_at", { ascending: false })
    : { data: null };

  // Resolve names for filled offers so the booking shows WHO is covering it
  // (freelancers aren't members, so they can't fill the assigned-crew slot).
  const filledContactIds = (
    (offers ?? []) as Array<{ filled_contact_id?: string | null }>
  )
    .map((o) => o.filled_contact_id)
    .filter((v): v is string => Boolean(v));
  const filledNames = new Map<string, string>();
  if (filledContactIds.length > 0) {
    const { data: fc } = (await supabase
      .from("freelancer_contacts")
      .select("id, full_name")
      .in("id", filledContactIds)) as unknown as {
      data: Array<{ id: string; full_name: string | null }> | null;
    };
    for (const c of fc ?? []) {
      if (c.full_name) filledNames.set(c.id, c.full_name);
    }
  }

  // Names of freelancers covering this booking — read from the claims table
  // (via the coverage resolver), not from offer status: a 1-of-N claim leaves
  // the offer 'open', and a later claim overwrites the single filled_* pointer,
  // so both cases showed "Unassigned" while a real person was turning up. Not
  // gated on canEdit — managers running the day need to see who's coming.
  const coveringFreelancerNames =
    (await resolveFreelancerCoverageNames([booking.id])).get(booking.id) ?? [];

  const bookingStatus = booking.status as BookingStatus;

  // What rule does this booking's series actually claim? The page showed
  // nothing at all, so telling every-4-weeks from monthly-on-a-Saturday meant
  // opening the edit form. Note this describes the SERIES ROW, which is not
  // guaranteed to match the dates that exist — on Amanda DeGroot the row says
  // every 4 weeks while her bookings run 2nd-Saturday monthly. Showing the
  // rule is precisely how you catch that.
  const bookingSeriesId =
    (booking as { series_id?: string | null }).series_id ?? null;
  let seriesLabel: string | null = null;
  if (bookingSeriesId) {
    const { data: seriesRow } = (await supabase
      .from("booking_series" as never)
      .select("pattern, custom_days, start_time, monthly_nth, monthly_dow")
      .eq("id" as never, bookingSeriesId as never)
      .maybeSingle()) as unknown as {
      data: {
        pattern: string;
        custom_days: number[] | null;
        start_time: string;
        monthly_nth: number | null;
        monthly_dow: number | null;
      } | null;
    };
    if (seriesRow) {
      seriesLabel = describeRecurrence(
        seriesRow.pattern as Parameters<typeof describeRecurrence>[0],
        seriesRow.custom_days,
        seriesRow.start_time,
        seriesRow.monthly_nth,
        seriesRow.monthly_dow,
      );
    }
  }

  // Does this completed booking already have an invoice? If not AND
  // the status is completed, surface a "Generate invoice" escape
  // hatch so the owner doesn't have to pick through Vercel logs when
  // the auto-run didn't fire (migration not applied, automation
  // toggle off, etc.).
  // Voided invoices don't count — that work is billable again, and the
  // generator's own dedupe already ignores them. Without the filter here, a
  // voided invoice hid this button forever while the action would have
  // happily re-invoiced.
  const { data: existingInvoice } = (canEdit
    ? await supabase
        .from("invoices")
        .select("id, number, status, amount_cents")
        .eq("booking_id", id)
        .is("voided_at", null)
        .limit(1)
        .maybeSingle()
    : { data: null }) as {
    data: {
      id: string;
      number: string | null;
      status: string;
      amount_cents: number;
    } | null;
  };
  // Bookings stay open to every manager — the job list is context anyone
  // running a day needs. But two buttons on this page reach INTO capabilities
  // gated elsewhere: one drafts an invoice, the other spends money texting
  // subcontractors. A manager with those switched off gets no door here
  // either, or /app/invoices bouncing them would be theatre.
  const showGenerateInvoice =
    canEdit &&
    bookingStatus === "completed" &&
    !existingInvoice &&
    can(membership, "invoicing");
  const showOfferShift = can(membership, "subcontractors");

  // Money the client paid before this job was invoiced (owner/admin only,
  // like every other payment). See lib/booking-prepayments.ts.
  const { data: prepaymentData } = (canEdit
    ? await supabase
        .from("booking_prepayments" as never)
        .select(
          "id, amount_cents, method, reference, received_at, applied_at, applied_payment_id, applied_invoice:invoices!booking_prepayments_applied_invoice_id_fkey ( id, number )",
        )
        .eq("booking_id" as never, id as never)
        .order("received_at" as never)
    : { data: null }) as unknown as {
    data: Array<{
      id: string;
      amount_cents: number;
      method: PrepaymentRow["method"];
      reference: string | null;
      received_at: string;
      applied_at: string | null;
      applied_payment_id: string | null;
      applied_invoice: { id: string; number: string | null } | null;
    }> | null;
  };
  const prepayments: PrepaymentRow[] = (prepaymentData ?? []).map((p) => ({
    id: p.id,
    amount_cents: p.amount_cents,
    method: p.method,
    reference: p.reference,
    received_label: new Date(p.received_at).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: tz,
    }),
    // "On an invoice" means its payment is there. A row that was moved and
    // then lost its payment (the payment or the invoice was deleted) is on
    // nothing, and must not be shown as waiting either: it never moves again.
    applied_invoice: p.applied_payment_id ? p.applied_invoice : null,
    stranded: Boolean(p.applied_at) && !p.applied_payment_id,
  }));

  // Photos are read-visible to any org member (RLS enforces that). Upload
  // + delete UI only shows for owner/admin/manager on the admin side.
  const [photos, stampPhotos] = await Promise.all([
    fetchJobPhotos(booking.id, tz),
    orgStampsJobPhotos(membership.organization_id),
  ]);
  const homeMedia = booking.client?.id
    ? await fetchClientMedia(booking.client.id, { bookingId: booking.id })
    : [];
  // The computed state (one line) and how it got there. Both come from the
  // shifts and the roster, not from the status column — while that column
  // is still written by hand, this is what will replace it.
  const [jobState, timeline] = await Promise.all([
    loadJobState(booking.id),
    loadJobTimeline(booking.id, membership.organization_id),
  ]);
  const canManagePhotos = ["owner", "admin", "manager"].includes(
    membership.role,
  );

  // Additional crew (non-primary) on this booking. Only surface when
  // there's more than one assignee so solo jobs look unchanged.
  const { data: extraAssignees } = (await supabase
    .from("booking_assignees" as never)
    .select(
      "membership_id, membership:memberships ( id, display_name, profile:profiles ( full_name ) )",
    )
    .eq("booking_id" as never, booking.id as never)
    .eq("is_primary" as never, false as never)) as unknown as {
    data: Array<{
      membership_id: string;
      membership: {
        id: string;
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  };
  const additionalCrewNames = (extraAssignees ?? [])
    .map(
      (r) =>
        r.membership?.display_name?.trim() ||
        r.membership?.profile?.full_name?.trim() ||
        null,
    )
    .filter((n): n is string => !!n);
  const additionalAssigneeIds = (extraAssignees ?? []).map(
    (r) => r.membership_id,
  );

  // Crew acceptance — who has confirmed vs is still pending. A cleaner who
  // declines is removed from booking_assignees entirely (and the managers get
  // a decline email), so the list only ever shows accepted/pending.
  const { data: crewRows } = (await supabase
    .from("booking_assignees" as never)
    .select(
      "membership_id, is_primary, acceptance_status, responded_at, membership:memberships ( display_name, status, profile:profiles ( full_name ) )",
    )
    .eq("booking_id" as never, booking.id as never)
    .order(
      "is_primary" as never,
      { ascending: false } as never,
    )) as unknown as {
    data: Array<{
      is_primary: boolean;
      acceptance_status: string | null;
      responded_at: string | null;
      membership: {
        display_name: string | null;
        status?: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  };
  // Anyone on this job who has been deactivated, while the job is still to
  // be done: the warning sign beside "Assigned" (see inactive-crew-warning).
  const inactiveCrewNames = jobStillOpen(booking.status)
    ? [
        ...new Set(
          [
            (booking.assigned as { status?: string | null } | null)?.status &&
            (booking.assigned as { status?: string | null }).status !== "active"
              ? memberDisplayName(booking.assigned as Parameters<typeof memberDisplayName>[0])
              : null,
            ...(crewRows ?? [])
              .filter((r) => r.membership?.status && r.membership.status !== "active")
              .map((r) => memberDisplayName(r.membership ?? {})),
          ].filter((n): n is string => !!n),
        ),
      ]
    : [];
  const crew = (crewRows ?? []).map((r, i) => ({
    key: `${i}`,
    name:
      r.membership?.display_name?.trim() ||
      r.membership?.profile?.full_name?.trim() ||
      "Crew member",
    isPrimary: r.is_primary,
    status: r.acceptance_status ?? "pending",
    respondedAt: r.responded_at,
  }));

  // Active employees in the org — feeds the Assign-crew popup so the
  // owner can change the primary or add more crew without leaving this
  // page. RLS scopes memberships to the current org.
  const { data: employeesData } = canEdit
    ? ((await supabase
        .from("memberships")
        .select("id, display_name, profile:profiles ( full_name )")
        .eq("status", "active")
        .in("role", ["employee", "admin", "owner", "manager"])
        .order("display_name", {
          ascending: true,
        })) as unknown as {
        data: Array<{
          id: string;
          display_name: string | null;
          profile: { full_name: string | null } | null;
        }> | null;
      })
    : { data: null };
  const flaggedCrew = await getFlaggedCrewIds(
    (employeesData ?? []).map((m) => m.id),
  );
  const assignableEmployees = (employeesData ?? []).map((m) => ({
    id: m.id,
    label: memberDisplayName(m) ?? "Unnamed",
    hasAccommodations: flaggedCrew.has(m.id),
  }));

  // Checklist items attached to this booking + available templates for
  // the attach dropdown.
  const [{ data: checklistItems }, { data: templates }] = await Promise.all([
    supabase
      .from("booking_checklist_items" as never)
      .select("id, ordinal, title, phase, is_required, checked_at, kind")
      .eq("booking_id" as never, booking.id as never)
      .order(
        "ordinal" as never,
        {
          ascending: true,
        } as never,
      ) as unknown as Promise<{
      data: BookingChecklistItem[] | null;
    }>,
    supabase
      .from("checklist_templates" as never)
      .select("id, name")
      .eq("is_active" as never, true as never)
      .order(
        "name" as never,
        {
          ascending: true,
        } as never,
      ) as unknown as Promise<{
      data: Array<{ id: string; name: string }> | null;
    }>,
  ]);

  return (
    <PageShell
      title={booking.service_type_label ?? humanizeEnum(booking.service_type)}
      description={formatDateTime(booking.scheduled_at, tz)}
      actions={
        canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            {showGenerateInvoice && (
              <GenerateInvoiceButton
                bookingId={booking.id}
                totalCents={booking.total_cents ?? 0}
              />
            )}
            {/* The door must never just vanish. Once an invoice exists the
                generate button hides — and before this link, the page showed
                NOTHING in its place. Svitlana generated a draft from a
                zero-priced job, came back, found no button and no trace, and
                reasonably concluded she "couldn't create an invoice". The
                amount is shown because a $0 draft IS the problem worth
                seeing. */}
            {bookingStatus === "completed" &&
              existingInvoice &&
              can(membership, "invoicing") && (
                <Link
                  // Back from the invoice returns to this booking, not to
                  // the whole ledger. This is the route Svitlana takes from
                  // scheduling: open the job, open its draft, come back.
                  href={`/app/invoices/${existingInvoice.id}?_return=${encodeURIComponent(
                    `/app/bookings/${booking.id}`,
                  )}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-3 py-1.5 text-xs font-medium hover:bg-muted"
                >
                  <Receipt className="h-3.5 w-3.5" />
                  {existingInvoice.number ?? "Invoice"} ·{" "}
                  {formatCurrencyCents(existingInvoice.amount_cents)} ·{" "}
                  {existingInvoice.status}
                  <span className="text-muted-foreground">— open</span>
                </Link>
              )}
            {/* Pending excluded alongside the terminal statuses: completing
                also drafts an invoice, and billing a client for a job nobody
                confirmed is the wrong end of that mistake to discover. Confirm
                it first — the status dropdown on the list does that in a
                click. */}
            {/* Why "Mark complete" did nothing, when it refused: a visit that
                has not started yet, say. It used to redirect back in silence. */}
            {closeError && (
              <p role="alert" className="basis-full text-xs font-medium text-amber-700 dark:text-amber-400">
                {closeError}
              </p>
            )}
            {doubleBooked && (
              <p
                role="status"
                data-testid="double-booked"
                className="basis-full rounded-md border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <span className="font-semibold">Double-booked.</span> {doubleBooked} Move one of the jobs, or
                change the crew on one; this note goes once they no longer overlap.
              </p>
            )}
            {needsCover && (
              <p
                role="status"
                data-testid="needs-cover"
                className="basis-full rounded-md border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
              >
                <span className="font-semibold">Needs cover.</span> {leftOffSentence(needsCover)} Use{" "}
                {booking.assigned ? "Change crew" : "Assign crew"} to
                pick someone else; this note goes once the crew is saved.
                {(canEdit || membership.role === "manager") && coverPutOn.length > 0 && (
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    <PutOnAnywayButton
                      bookingIds={[booking.id]}
                      label={`Put ${coverPutOn.length === 1 ? coverPutOn[0] : "them"} on anyway`}
                    />
                    <span>Double-booked until you move one of the jobs.</span>
                  </span>
                )}
              </p>
            )}
            {bookingStatus !== "completed" &&
              bookingStatus !== "cancelled" &&
              bookingStatus !== "pending" && (
                <form action={markBookingCompleteAction.bind(null, booking.id)}>
                  <button
                    type="submit"
                    className={buttonVariants({ variant: "outline" })}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Mark complete
                  </button>
                </form>
              )}
            {/* Both are shortcuts into the new-booking form with this job's
                details filled in; nothing is created until the owner presses
                Create. Book again leaves the date empty (a finished job's
                date is the one thing certainly wrong); Duplicate keeps it. */}
            {bookingStatus === "completed" && (
              <Link
                href={`/app/bookings/new?from_booking=${booking.id}`}
                className={buttonVariants()}
              >
                <CalendarPlus className="h-4 w-4" />
                Book again
              </Link>
            )}
            <Link
              href={`/app/bookings/new?from_booking=${booking.id}&keep_date=1`}
              className={buttonVariants({ variant: "outline" })}
            >
              <Copy className="h-4 w-4" />
              Duplicate
            </Link>
            {!(booking as { series_id?: string | null }).series_id &&
              bookingStatus !== "cancelled" && (
                <MakeRecurringButton bookingId={booking.id} />
              )}
            {assignableEmployees.length > 0 && (
              <AssignCrewButton
                bookingId={booking.id}
                employees={assignableEmployees}
                initialPrimaryId={booking.assigned?.id ?? null}
                initialAdditionalIds={additionalAssigneeIds}
                seriesId={(booking as { series_id?: string | null }).series_id}
                seriesScheduledAt={booking.scheduled_at}
                variant="outline"
                label={booking.assigned ? "Change crew" : "Assign crew"}
              />
            )}
            {showOfferShift && (
              <Link
                href={`/app/bookings/${booking.id}/offer`}
                className={buttonVariants({ variant: "outline" })}
              >
                <Send className="h-4 w-4" />
                Offer shift
              </Link>
            )}
            <Link
              href={editHref}
              className={buttonVariants({ variant: "default" })}
            >
              <Pencil className="h-4 w-4" />
              Edit
            </Link>
          </div>
        ) : null
      }
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-6">
          {/* Header card */}
          <div className="rounded-lg border border-border bg-card p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="sollos-label">Client</p>
                <h2 className="mt-1 text-lg font-semibold">
                  {booking.client?.name ?? "—"}
                </h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {booking.address ?? booking.client?.address ?? "No address"}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {bookedOnline && (
                  <span data-testid="booked-online">
                    <StatusBadge tone="violet">Booked online</StatusBadge>
                  </span>
                )}
                <StatusBadge tone={bookingStatusTone(bookingStatus)}>
                  {formatBookingStatus(bookingStatus)}
                </StatusBadge>
              </div>
            </div>
            {bookedOnline && bookingStatus === "pending" && (
              <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                Picked on your booking page. The time is held and the client has been told it isn&rsquo;t confirmed
                yet. Set the status to Confirmed to confirm it (they get the usual confirmation), or to Cancelled to
                decline it.
              </p>
            )}
            {jobState && (
              <p
                className={`mt-2 text-sm font-medium ${
                  jobState.state.needs.length > 0
                    ? "text-amber-700 dark:text-amber-400"
                    : "text-muted-foreground"
                }`}
              >
                {jobState.summary}
              </p>
            )}

            <dl className="mt-5 grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              {seriesLabel && (
                <div>
                  <dt className="text-xs text-muted-foreground">Repeats</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {seriesLabel}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-muted-foreground">Scheduled</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {formatDateTime(booking.scheduled_at, tz)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Duration</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {formatDurationMinutes(booking.duration_minutes)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Total</dt>
                <dd className="mt-0.5 font-semibold tabular-nums text-foreground">
                  {booking.total_cents ? (
                    formatCurrencyCents(booking.total_cents)
                  ) : (booking as { is_free?: boolean | null }).is_free ? (
                    // Marked free on purpose — $0 is the price, not a gap.
                    <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                      Free
                    </span>
                  ) : (booking.hourly_rate_cents ?? 0) > 0 ? (
                    <span className="font-medium">
                      {formatCurrencyCents(booking.hourly_rate_cents ?? 0)}/hr
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
                      No price — set it in Edit
                    </span>
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Assigned</dt>
                <dd className="mt-0.5 font-medium text-foreground">
                  {inactiveCrewNames.length > 0 && (
                    <span className="mr-1.5">
                      <InactiveCrewWarning
                        names={inactiveCrewNames}
                        isSeries={Boolean((booking as { series_id?: string | null }).series_id)}
                      />
                    </span>
                  )}
                  {booking.assigned ? (
                    memberDisplayName(booking.assigned)
                  ) : coveringFreelancerNames.length > 0 ? (
                    <span>
                      {coveringFreelancerNames.join(", ")}{" "}
                      <span className="font-normal text-muted-foreground">
                        (subcontractor)
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">Unassigned</span>
                  )}
                  {additionalCrewNames.length > 0 && (
                    <span className="font-normal text-muted-foreground">
                      {" + "}
                      {additionalCrewNames.join(", ")}
                    </span>
                  )}
                  {/* A member lead plus a bench claimer is a real crew shape —
                      the freelancer must not vanish behind the assignee. */}
                  {booking.assigned && coveringFreelancerNames.length > 0 && (
                    <span className="font-normal text-muted-foreground">
                      {" + "}
                      {coveringFreelancerNames.join(", ")} (subcontractor)
                    </span>
                  )}
                </dd>
              </div>
            </dl>

            {crew.length > 0 && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="text-xs font-medium text-muted-foreground">
                  Crew response
                </p>
                <ul className="mt-2 space-y-1.5">
                  {crew.map((c) => {
                    const accepted = c.status === "accepted";
                    return (
                      <li
                        key={c.key}
                        className="flex items-center justify-between gap-3 text-sm"
                      >
                        <span className="font-medium text-foreground">
                          {c.name}
                          {c.isPrimary && (
                            <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                              lead
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                              accepted
                                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                                : "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                            }`}
                          >
                            {accepted ? "Accepted" : "Awaiting response"}
                          </span>
                          {accepted && c.respondedAt && (
                            <span className="text-[10px] text-muted-foreground">
                              {formatDateTime(c.respondedAt, tz)}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <JobTimeline events={timeline} tz={tz} />


            {clientSaid.length > 0 && (
              <div className="mt-5 space-y-2">
                {clientSaid.map((r) => (
                  <div
                    key={r.id}
                    className={
                      r.status === "open"
                        ? "rounded-md border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"
                        : "rounded-md border border-border bg-primary/5 p-3 text-xs"
                    }
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <p className="sollos-label">
                        {r.kind === "job_note"
                          ? { note: "Client note for this visit", "asked-to-move": "Client asked to move this visit", moved: "Client moved this visit", skip: "" }[saidWhat(r).what]
                          : r.status === "open"
                            ? "Client asked to skip — needs your call"
                            : r.auto_applied
                              ? "Client skipped this visit"
                              : "Skip request — handled"}
                      </p>
                      <span className="shrink-0 text-muted-foreground">
                        {formatDateTime(r.created_at, tz)}
                      </span>
                    </div>
                    {r.body && (
                      <span className="whitespace-pre-wrap">{r.body}</span>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* The phone is a portal too. A client who calls instead of
                tapping gets their words into the SAME per-visit channel,
                shown to the crew in the same highlighted card. */}
            {["owner", "admin", "manager"].includes(membership.role) && (
              <form
                action={relayVisitNoteAction}
                className="mt-3 rounded-md border border-border bg-muted/20 p-3"
              >
                <input type="hidden" name="booking_id" value={booking.id} />
                {returnTo && (
                  <input type="hidden" name="_return" value={returnTo} />
                )}
                <p className="sollos-label mb-1">
                  Client note for this visit
                </p>
                {noteError && (
                  <p className="mb-2 text-xs font-medium text-amber-700 dark:text-amber-400">
                    {noteError}
                  </p>
                )}
                <textarea
                  name="body"
                  rows={2}
                  maxLength={1000}
                  placeholder="Client phoned something in? Type it here — the crew sees it exactly like a note left in the app."
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-xs"
                />
                <div className="mt-2 flex justify-end">
                  <SubmitButton size="sm" pendingLabel="Adding…">
                    Add note
                  </SubmitButton>
                </div>
              </form>
            )}

            {booking.notes && (
              <div className="mt-3 rounded-md border border-border bg-muted/20 p-3 text-xs text-muted-foreground">
                <p className="sollos-label mb-1">This job</p>
                <span className="whitespace-pre-wrap">{booking.notes}</span>
              </div>
            )}

            {/*
             * The client's standing note, read live off the profile — the
             * same block the cleaner and the claiming subcontractor see, so
             * the office knows what got sent out. Editable on the profile,
             * not here, which is why it links rather than offering a field.
             */}
            {booking.client?.notes && (
              <div className="mt-3 rounded-md border border-amber-300 bg-amber-50/60 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/20 dark:text-amber-200">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="sollos-label">Client notes</p>
                  <Link
                    href={`/app/clients/${booking.client.id}/edit`}
                    className="shrink-0 font-semibold underline underline-offset-2"
                  >
                    Edit
                  </Link>
                </div>
                <span className="whitespace-pre-wrap">
                  {booking.client.notes}
                </span>
              </div>
            )}
          </div>

          {/* Job photos */}
          <JobPhotos
            bookingId={booking.id}
            photos={photos}
            canManage={canManagePhotos}
            stamp={stampPhotos}
          />

          {/* The home itself: what the client sent, where the key is. */}
          {booking.client?.id && (
            <ClientMediaCard
              clientId={booking.client.id}
              bookingId={booking.id}
              items={homeMedia}
              canManage={canManagePhotos}
            />
          )}

          {/* Checklist */}
          <div className="rounded-lg border border-border bg-card p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Checklist</h2>
            </div>
            {canEdit && (
              <div className="mb-4">
                <AttachTemplateButton
                  bookingId={booking.id}
                  templates={templates ?? []}
                />
              </div>
            )}
            {checklistItems && checklistItems.length > 0 ? (
              <BookingChecklist
                bookingId={booking.id}
                items={checklistItems}
                canRemove={canEdit}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                No checklist attached yet.
                {canEdit ? " Pick a template above to apply one." : ""}
              </p>
            )}
          </div>

          {/* Offer history */}
          {canEdit && showOfferShift && (
            <div className="rounded-lg border border-border bg-card">
              <div className="flex items-center justify-between border-b border-border px-6 py-3">
                <p className="sollos-label">Subcontractor offers</p>
                <Link
                  href={`/app/bookings/${booking.id}/offer`}
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                >
                  New offer
                </Link>
              </div>
              {!offers || offers.length === 0 ? (
                <div className="px-6 py-10 text-center text-xs text-muted-foreground">
                  No offers yet. Use{" "}
                  <span className="font-medium text-foreground">
                    Offer shift
                  </span>{" "}
                  above to broadcast this shift.
                </div>
              ) : (
                <ul className="divide-y divide-border">
                  {offers.map((o) => (
                    <li
                      key={o.id}
                      className="flex items-center justify-between gap-3 px-6 py-3 text-sm"
                    >
                      <div>
                        <Link
                          href={`/app/freelancers/offers/${o.id}`}
                          className="font-medium hover:text-primary"
                        >
                          {formatCurrencyCents(o.pay_cents)} ·{" "}
                          {o.dispatches?.length ?? 0} dispatches
                        </Link>
                        <p className="text-xs text-muted-foreground">
                          {formatDateTime(o.created_at, tz)}
                        </p>
                        {o.status === "filled" &&
                          (o as { filled_contact_id?: string | null })
                            .filled_contact_id &&
                          filledNames.get(
                            (o as { filled_contact_id: string })
                              .filled_contact_id,
                          ) && (
                            <p className="mt-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                              Covered by{" "}
                              {filledNames.get(
                                (o as { filled_contact_id: string })
                                  .filled_contact_id,
                              )}
                            </p>
                          )}
                      </div>
                      <StatusBadge tone={offerTone(o.status as OfferStatus)}>
                        {humanizeEnum(o.status)}
                      </StatusBadge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Right column */}
        <aside className="space-y-4">
          {/* Shown on a cancelled job only when money is already on it — a
              cancellation must never hide a payment that needs refunding or
              moving to the client's next job. */}
          {canEdit && (bookingStatus !== "cancelled" || prepayments.length > 0) && (
            <PrepaymentCard
              bookingId={booking.id}
              canRecord={bookingStatus !== "cancelled" && existingInvoice?.status !== "paid"}
              cancelled={bookingStatus === "cancelled"}
              defaultCents={booking.total_cents ?? 0}
              todayYmd={zonedYmd(new Date(), tz)}
              rows={prepayments}
            />
          )}
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="sollos-label">Client contact</p>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Phone</dt>
                <dd className="font-medium text-foreground">
                  {booking.client?.phone ?? "—"}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Email</dt>
                <dd className="truncate font-medium text-foreground">
                  {booking.client?.email ?? "—"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-border bg-card p-4">
            <p className="sollos-label">Meta</p>
            <dl className="mt-3 space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Created</dt>
                <dd className="font-medium text-foreground">
                  {formatDateTime(booking.created_at, tz)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Hourly rate</dt>
                <dd className="font-medium tabular-nums text-foreground">
                  {formatCurrencyCents(booking.hourly_rate_cents)}
                </dd>
              </div>
              {booking.estimate_id && (
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">From estimate</dt>
                  <dd>
                    <Link
                      href={`/app/estimates/${booking.estimate_id}/edit`}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >
                      View estimate
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </aside>
      </div>
    </PageShell>
  );
}
