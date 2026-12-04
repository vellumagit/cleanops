import Link from "next/link";
import { notFound } from "next/navigation";
import { Camera, ChevronLeft, Clock, MapPin, User, FileText } from "lucide-react";
import { requireClient } from "@/lib/client-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getOrgTimezone } from "@/lib/org-timezone";
import { formatDate, formatDateTime, formatDurationMinutes, humanizeEnum } from "@/lib/format";
import { StatusBadge, bookingStatusTone } from "@/components/status-badge";
import { clientBookingActions, clientSaid } from "@/lib/client-job-requests";
import { ClientJobActions } from "./job-actions";
import { SaidList, type SaidItem } from "./said-list";
import { visitMoveState } from "@/lib/visit-move";
import { visitLinkFor } from "@/lib/visit-link";
import { fetchClientVisitPhotos, type ClientVisitPhoto } from "@/lib/job-photos";

export const metadata = { title: "Your visit" };

/**
 * One visit, from the client's side.
 *
 * The portal had a jobs LIST and nothing behind it, so a client could see that
 * a clean was coming and had no way to say anything about it — every "can you
 * skip the bathroom" was a phone call to the owner. This is the screen that
 * takes those calls.
 */
export default async function ClientJobPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const client = await requireClient();
  const supabase = await createSupabaseServerClient();
  const tz = await getOrgTimezone(client.organization_id);

  // RLS (clients_read_own_bookings) already fences this to the signed-in
  // client; the client_id filter makes the intent explicit rather than
  // relying on a policy elsewhere staying correct.
  const { data: booking } = (await supabase
    .from("bookings")
    .select(
      "id, scheduled_at, duration_minutes, status, service_type, service_type_label, address, notes, assigned_to, archived_at",
    )
    .eq("id", id)
    .eq("client_id", client.id)
    .maybeSingle()) as unknown as {
    data: {
      id: string;
      scheduled_at: string;
      duration_minutes: number;
      status:
        | "pending"
        | "confirmed"
        | "en_route"
        | "in_progress"
        | "completed"
        | "cancelled";
      service_type: string;
      service_type_label: string | null;
      address: string | null;
      notes: string | null;
      assigned_to: string | null;
      archived_at: string | null;
    } | null;
  };

  if (!booking) notFound();

  const admin = createSupabaseAdminClient();

  // Who is coming. Read past RLS because a client has no read on memberships,
  // and only the person's NAME is used — never contact details. The profile
  // join matters: display_name is the office-typed label for shadow members,
  // and NULL for anyone who signed up themselves — which was every real
  // cleaner, so "who's coming" silently vanished from the one page a client
  // checks before letting someone into their house.
  const { data: crew } = (await admin
    .from("booking_assignees")
    .select(
      "membership:memberships ( id, display_name, profile:profiles ( full_name ) )",
    )
    .eq("booking_id", booking.id)) as unknown as {
    data: Array<{
      membership: {
        id: string;
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    }> | null;
  };
  const { memberDisplayName } = await import("@/lib/member-display");
  let crewNames = Array.from(
    new Set(
      (crew ?? [])
        .map((r) => (r.membership ? memberDisplayName(r.membership) : null))
        .filter((n): n is string => Boolean(n) && n !== "Unknown"),
    ),
  );
  // Assigned but no crew rows (legacy bookings predate the invariant that a
  // primary assignee always has one) — resolve the primary directly.
  if (crewNames.length === 0 && booking.assigned_to) {
    const { data: primary } = (await admin
      .from("memberships")
      .select("display_name, profile:profiles ( full_name )")
      .eq("id", booking.assigned_to)
      .maybeSingle()) as unknown as {
      data: {
        display_name: string | null;
        profile: { full_name: string | null } | null;
      } | null;
    };
    const name = primary ? memberDisplayName(primary) : null;
    if (name && name !== "Unknown") crewNames = [name];
  }

  // What this client has already said about this visit, so the page can show
  // "you asked us to…" rather than letting them wonder if it went through.
  const { data: saidRaw } = (await admin
    .from("client_job_requests" as never)
    .select("id, kind, body, status, auto_applied, resolved_by, created_at")
    .eq("booking_id", booking.id)
    .eq("client_id", client.id)
    .order("created_at", { ascending: false })) as unknown as {
    data: Array<{
      id: string;
      kind: string;
      body: string | null;
      status: string;
      auto_applied: boolean;
      resolved_by: string | null;
      created_at: string;
    }> | null;
  };
  const said = saidRaw ?? [];

  // Whether they can pick a new time themselves, and the company's notice
  // period, which also decides whether a skip happens at once.
  const move = await visitMoveState({ ...booking, organization_id: client.organization_id, client_id: client.id, series_id: null });
  const state = clientBookingActions(booking, Date.now(), move.rules.noticeHours);
  // The picker lives on the visit's own private page.
  const moveLink = move.allowed ? await visitLinkFor(booking.id) : null;
  const service = booking.service_type_label ?? humanizeEnum(booking.service_type);

  // The crew's photos of this visit, when the company shows them to clients.
  const photos = await fetchClientVisitPhotos({
    bookingId: booking.id,
    clientId: client.id,
    organizationId: client.organization_id,
  });
  const photoGroups = (
    [
      ["before", "Before"],
      ["after", "After"],
      ["other", "Other"],
    ] as const
  )
    .map(([kind, title]) => ({ title, photos: photos.filter((p) => p.kind === kind) }))
    .filter((g) => g.photos.length > 0);

  // In the client's own words: what they wrote, not how the office's record
  // of it reads.
  const saidItems: SaidItem[] = said.map((r) => {
    const it = clientSaid(r);
    const waiting = { text: "Waiting on the office", tone: "waiting" as const };
    return {
      id: r.id,
      date: formatDate(r.created_at, tz),
      words: it.words,
      label: { note: "Note", "asked-to-move": "You asked to move it", moved: "You moved it", skip: "Skip request" }[it.what],
      badge:
        it.what === "skip"
          ? r.status === "resolved"
            ? { text: r.auto_applied ? "Cancelled" : "Sorted", tone: "done" }
            : waiting
          : it.what === "asked-to-move"
            ? r.status === "resolved"
              ? { text: "Sorted", tone: "done" }
              : waiting
            : null,
      // The office's note of a phone call is the office's to change.
      canChange: it.what === "note" && !r.resolved_by && state.canNote,
    };
  });

  // Google Calendar template link — UTC basic timestamps; Google localizes
  // on display, so the client sees their own wall-clock time.
  const gcalStamp = (d: Date) =>
    d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const gcalStart = new Date(booking.scheduled_at);
  const gcalEnd = new Date(
    gcalStart.getTime() + (booking.duration_minutes ?? 120) * 60_000,
  );
  const googleCalendarUrl =
    "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    `&text=${encodeURIComponent(`${service} — ${client.organization_name}`)}` +
    `&dates=${gcalStamp(gcalStart)}/${gcalStamp(gcalEnd)}` +
    (booking.address
      ? `&location=${encodeURIComponent(booking.address)}`
      : "");

  return (
    <div className="space-y-5">
      <Link
        href="/client/jobs"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground transition-colors hover:text-foreground active:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" /> All visits
      </Link>

      <div className="rounded-xl border border-border bg-card p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-xl font-bold">{service}</h1>
          </div>
          <StatusBadge tone={bookingStatusTone(booking.status)}>
            {humanizeEnum(booking.status)}
          </StatusBadge>
        </div>

        <dl className="mt-4 space-y-3.5 text-[15px]">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div>
              <div className="font-semibold">
                {formatDateTime(booking.scheduled_at, tz)}
              </div>
              <div className="text-sm text-muted-foreground">
                About {formatDurationMinutes(booking.duration_minutes)}
              </div>
              {/* "I forgot the cleaner is coming" — the visit can live in the
                  client's own calendar. Google gets a template link; the .ics
                  covers Apple and Outlook natively. Only for visits that are
                  still happening. */}
              {booking.status !== "cancelled" && (
                <div className="mt-2 flex flex-wrap gap-3 text-sm">
                  <a
                    href={googleCalendarUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    Add to Google Calendar
                  </a>
                  <a
                    href={`/api/client-calendar/${booking.id}`}
                    className="font-medium text-primary underline underline-offset-2"
                  >
                    Apple / Outlook (.ics)
                  </a>
                </div>
              )}
            </div>
          </div>

          {booking.address && (
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 font-semibold">{booking.address}</div>
            </div>
          )}

          {crewNames.length > 0 && (
            <div className="flex items-start gap-3">
              <User className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="font-semibold">{crewNames.join(", ")}</div>
                <div className="text-sm text-muted-foreground">
                  {crewNames.length === 1 ? "Your cleaner" : "Your cleaners"}
                </div>
              </div>
            </div>
          )}
        </dl>
      </div>

      <ClientJobActions
        bookingId={booking.id}
        canNote={state.canNote}
        canSkip={state.canSkip}
        skipAutoApplies={state.skipAutoApplies}
        reason={state.reason}
        moveHref={moveLink ? `${new URL(moveLink).pathname}/move` : null}
      />

      {photoGroups.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5" data-visit-photos>
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Camera className="h-4 w-4 text-muted-foreground" />
            Photos from this visit
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Taken by {crewNames.length === 1 ? "your cleaner" : "your cleaners"}. Tap one to see it full size.
          </p>
          <div className="mt-4 space-y-5">
            {photoGroups.map((g) => (
              <div key={g.title}>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {g.title}
                </h3>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {g.photos.map((p) => (
                    <VisitPhoto key={p.id} photo={p} title={g.title} tz={tz} />
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {saidItems.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="h-4 w-4 text-muted-foreground" />
            What you&rsquo;ve told us
          </h2>
          <SaidList bookingId={booking.id} items={saidItems} />
        </div>
      )}
    </div>
  );
}

/** One photo, with when it was added: the record a client keeps of the day. */
function VisitPhoto({ photo, title, tz }: { photo: ClientVisitPhoto; title: string; tz: string }) {
  const when = formatDateTime(photo.created_at, tz);
  return (
    <li>
      <a
        href={photo.signed_url}
        target="_blank"
        rel="noopener noreferrer"
        className="block aspect-square overflow-hidden rounded-lg border border-border bg-muted"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={photo.signed_url}
          alt={`${title} photo, added ${when}`}
          loading="lazy"
          className="h-full w-full object-cover"
        />
      </a>
      <p className="mt-1.5 text-xs text-muted-foreground">{when}</p>
    </li>
  );
}
