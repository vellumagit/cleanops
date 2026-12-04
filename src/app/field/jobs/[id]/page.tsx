import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ChevronLeft,
  MapPin,
  KeyRound,
  Clock as ClockIcon,
  FileText,
  Phone,
  Users,
  StickyNote,
  MessageSquare,
} from "lucide-react";
import { clientSaid } from "@/lib/client-job-requests";
import { jobAddress, propertyLabel } from "@/lib/client-properties";
import { requireMembership } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { StatusBadge, bookingStatusTone } from "@/components/status-badge";
import {
  formatDateTime,
  formatDurationMinutes,
  humanizeEnum,
} from "@/lib/format";
import { memberDisplayName } from "@/lib/member-display";
import {
  SplitShiftTimeline,
  type SplitTimelineSegment,
} from "@/app/app/scheduling/split-shift-timeline";
import { toneForEmployee } from "@/app/app/scheduling/color";
import { JobActionButtons } from "./job-actions";
import { JobCardElapsed } from "../job-card-elapsed";
import { loadJobState } from "@/lib/job-sync";
import { jobFactsForMember } from "@/lib/job-facts";
import { futureStatusError } from "@/lib/booking-status";
import { dayLabel } from "@/lib/day-label";
import { JobPhotos } from "./job-photos";
import { ClientMediaCard } from "@/components/client-media-card";
import { fetchClientMedia } from "@/lib/client-media";
import { ShiftAcceptance } from "./shift-acceptance";
import { ManageShift } from "./manage-shift";
import { OpenInMaps } from "@/components/open-in-maps";
import { fetchJobPhotos } from "@/lib/job-photos";
import { getOrgTimezone } from "@/lib/org-timezone";
import { zonedYmd } from "@/lib/wall-clock";
import { resolveAutomationEnabled } from "@/lib/automation-defaults";
import {
  BookingChecklist,
  type BookingChecklistItem,
} from "@/app/app/checklists/booking-checklist";

export const metadata = { title: "Job detail" };

/** First letters of the first two words — avatar fallback. "You" → "Y". */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export default async function FieldJobDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const membership = await requireMembership();
  const { id } = await params;
  const supabase = await createSupabaseServerClient();
  const tz = await getOrgTimezone(membership.organization_id);

  // Does THIS cleaner have an open punch on THIS job? Drives the start
  // button: the second cleaner on a crew must be able to clock in after the
  // lead already has.
  const supabaseEarly = await createSupabaseServerClient();
  const { data: myOpenEntryHere } = await supabaseEarly
    .from("time_entries")
    // clock_in_at drives the running clock at the top of the page.
    .select("id, clock_in_at")
    .eq("employee_id", membership.id)
    .eq("booking_id", id)
    .is("clock_out_at", null)
    .limit(1)
    .maybeSingle();
  // Any punch at all on this job, open or closed. On a team job Complete is
  // only offered once you have one — the server refuses it otherwise.
  const { count: myEntriesHere } = await supabaseEarly
    .from("time_entries")
    .select("id", { count: "exact", head: true })
    .eq("employee_id", membership.id)
    .eq("booking_id", id);

  // What's true about this job right now, from everyone's shifts: who's
  // here, who's finished, who hasn't arrived. Computed, not stored.
  const jobStatePromise = loadJobState(id);

  const { data: bookingRow, error } = await supabase
    .from("bookings")
    .select(
      `
        id,
        scheduled_at,
        duration_minutes,
        status,
        closed_at,
        service_type,
        address,
        notes,
        assigned_to,
        series_id,
        property_id,
        client_id,
        property:client_properties ( id, label, address, access_notes ),
        client:clients ( name, phone, address, notes )
      `,
    )
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  if (!bookingRow) notFound();

  // Cast: property_id / client_properties postdate the generated types
  // (migration 20260810010000), and one unknown column collapses the whole
  // row type into SelectQueryError. Drop once the types are regenerated.
  const booking = bookingRow as unknown as {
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
    closed_at: string | null;
    service_type: string;
    address: string | null;
    notes: string | null;
    assigned_to: string | null;
    series_id: string | null;
    property_id: string | null;
    client_id: string | null;
    property: {
      id: string;
      label: string;
      address: string | null;
      access_notes: string | null;
    } | null;
    client: {
      name: string | null;
      phone: string | null;
      address: string | null;
      notes: string | null;
    } | null;
  };

  // Cancelled bookings shouldn't be openable via a bookmarked URL —
  // otherwise a cleaner could still tap "I'm done" / "On my way" on
  // a job that's been called off.
  if (booking.status === "cancelled") {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-base text-muted-foreground">
        This job was cancelled.
        <div className="mt-4">
          <Link
            href="/field/jobs"
            className="text-primary underline underline-offset-2"
          >
            Back to my jobs
          </Link>
        </div>
      </div>
    );
  }

  // Is this member an additional crew assignee (via booking_assignees)?
  // Combined with the primary assigned_to check below, this lets the
  // whole crew on a multi-person job see the detail page.
  // Also fetch split segment metadata so we can show the employee their
  // own segment start time and duration instead of the full booking.
  const { data: crewRow } = (await supabase
    .from("booking_assignees" as never)
    .select(
      "id, split_start_offset_minutes, split_duration_minutes, acceptance_status, completed_at",
    )
    .eq("booking_id" as never, id as never)
    .eq("membership_id" as never, membership.id as never)
    .maybeSingle()) as unknown as {
    data: {
      id: string;
      split_start_offset_minutes: number | null;
      split_duration_minutes: number | null;
      acceptance_status: string | null;
      completed_at: string | null;
    } | null;
  };

  const isAssignee = booking.assigned_to === membership.id || crewRow !== null;

  // Compute segment-adjusted start time and duration for split employees.
  const effectiveScheduledAt =
    crewRow?.split_start_offset_minutes != null
      ? new Date(
          new Date(booking.scheduled_at).getTime() +
            crewRow.split_start_offset_minutes * 60_000,
        ).toISOString()
      : booking.scheduled_at;
  const when = dayLabel(effectiveScheduledAt, tz);

  const effectiveDurationMinutes =
    crewRow?.split_duration_minutes ?? booking.duration_minutes;

  // The cleaner must confirm a pending shift before they can start it.
  // (Legacy bookings with no junction row have crewRow === null and skip
  // acceptance — they're treated as already accepted.) Once a job is
  // started or done we never gate it behind acceptance — otherwise a
  // pending cleaner on an in-progress job would lose Start/Complete.
  const needsAcceptance =
    crewRow?.acceptance_status === "pending" &&
    booking.status !== "completed" &&
    booking.status !== "in_progress" &&
    booking.status !== "en_route";

  // Defence in depth: even though the field UI only links to assigned jobs,
  // employees viewing someone else's job by URL should bounce back.
  if (!isAssignee) {
    return (
      <div className="rounded-xl border border-border bg-card p-6 text-center text-base text-muted-foreground">
        This job isn&apos;t assigned to you.
        <div className="mt-4">
          <Link
            href="/field/jobs"
            className="text-primary underline underline-offset-2"
          >
            Back to my jobs
          </Link>
        </div>
      </div>
    );
  }

  // Per-job address wins (some jobs override it), otherwise fall back to the
  // client's address on file. Bookings created without a snapshotted address
  // (certain recurring series / portal requests) were showing nothing here.
  const property = booking.property;

  const displayAddress = jobAddress({
    bookingAddress: booking.address,
    property,
    clientAddress: booking.client?.address,
  });
  const propertyName = propertyLabel(property);

  /*
   * Notes the CLIENT left for this specific visit — "skip the bathroom this
   * week". Distinct from bookings.notes (the office's instruction) and from
   * clients.notes (the standing profile note): this one is per-visit and
   * written by the person who lives there.
   *
   * Kept in its own table rather than appended to bookings.notes because an
   * ordinary owner save rewrites that column wholesale, and on a "this and
   * future" edit it is promoted to the series note and stamped onto every
   * future occurrence — turning "just this week" into a standing instruction.
   */
  const { data: clientNotesRaw } = (await supabase
    .from("client_job_requests" as never)
    .select("id, body, created_at")
    .eq("booking_id", booking.id)
    .eq("kind", "job_note")
    .order("created_at", { ascending: true })) as unknown as {
    data: Array<{ id: string; body: string | null; created_at: string }> | null;
  };
  // Their notes only. A request to move the visit is the office's to answer,
  // and the crew isn't told of it until something changes.
  const clientNotes = (clientNotesRaw ?? []).filter((n) => n.body && clientSaid({ kind: "job_note", body: n.body }).what === "note");

  // Photos, all assignee segments, and checklist items only depend on
  // booking.id — fetch them in parallel. Serializing these round-trips made
  // the detail page slow to first paint (a stuck-feeling loader on a poor
  // mobile connection).
  const [photos, segResult, checklistResult, flagResult, orgAutoResult, homeMedia] =
    await Promise.all([
      fetchJobPhotos(booking.id, tz),
      supabase
        .from("booking_assignees" as never)
        .select(
          `membership_id, is_primary, split_start_offset_minutes, split_duration_minutes,
         membership:memberships ( display_name, profile:profiles ( full_name ) )`,
        )
        .eq("booking_id" as never, booking.id as never) as unknown as Promise<{
        data: Array<{
          membership_id: string;
          is_primary: boolean;
          split_start_offset_minutes: number | null;
          split_duration_minutes: number | null;
          membership: {
            display_name: string | null;
            profile: { full_name: string | null } | null;
          } | null;
        }> | null;
      }>,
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
      // divide_hours_evenly isn't in the generated types yet — cast around it.
      supabase
        .from("bookings" as never)
        .select("divide_hours_evenly" as never)
        .eq("id" as never, booking.id as never)
        .maybeSingle() as unknown as Promise<{
        data: { divide_hours_evenly: boolean | null } | null;
      }>,
      // Org-level default — when on, every team job divides automatically.
      supabase
        .from("organizations")
        .select("automation_settings")
        .eq("id", membership.organization_id)
        .maybeSingle() as unknown as Promise<{
        data: {
          automation_settings: Record<
            string,
            { enabled?: boolean } | undefined
          > | null;
        } | null;
      }>,
      booking.client_id
        ? fetchClientMedia(booking.client_id, { bookingId: booking.id })
        : Promise.resolve([]),
    ]);
  const allSegRows = segResult.data;
  const checklistItems = checklistResult.data;
  const divideHoursEvenly =
    flagResult.data?.divide_hours_evenly === true ||
    resolveAutomationEnabled(
      orgAutoResult.data?.automation_settings ?? null,
      "divide_crew_hours",
    );

  const splitRows = (allSegRows ?? [])
    .filter(
      (r) =>
        r.split_start_offset_minutes != null &&
        r.split_duration_minutes != null,
    )
    .sort(
      (a, b) =>
        (a.split_start_offset_minutes ?? 0) -
        (b.split_start_offset_minutes ?? 0),
    );

  const bookingStartMs = new Date(booking.scheduled_at).getTime();
  const splitSegments: SplitTimelineSegment[] =
    splitRows.length >= 2
      ? splitRows.map((r, i) => {
          const offset = r.split_start_offset_minutes ?? 0;
          return {
            key: r.membership_id,
            employeeName: memberDisplayName(r.membership ?? {}),
            startOffsetMinutes: offset,
            durationMinutes: r.split_duration_minutes ?? 0,
            color: toneForEmployee(i),
            startLabel: new Date(
              bookingStartMs + offset * 60_000,
            ).toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
              timeZone: tz,
            }),
            durationLabel: formatDurationMinutes(r.split_duration_minutes ?? 0),
            highlight: r.membership_id === membership.id,
          };
        })
      : [];

  // Full crew on this shift — everyone the cleaner works alongside. Built from
  // booking_assignees (includes the primary), shown on EVERY team job, not just
  // splits, so a cleaner always knows who they're with. Lead first, then "you",
  // then the rest by name.
  const crew = (allSegRows ?? [])
    .map((r, i) => {
      const offset = r.split_start_offset_minutes;
      const dur = r.split_duration_minutes;
      const isYou = r.membership_id === membership.id;
      return {
        key: r.membership_id,
        name: isYou
          ? "You"
          : (memberDisplayName(r.membership ?? {}) ?? "Crew member"),
        isPrimary: r.is_primary,
        isYou,
        color: toneForEmployee(i),
        windowLabel:
          offset != null && dur != null
            ? `${new Date(bookingStartMs + offset * 60_000).toLocaleTimeString(
                "en-US",
                {
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: tz,
                },
              )} · ${formatDurationMinutes(dur)}`
            : null,
      };
    })
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      if (a.isYou !== b.isYou) return a.isYou ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  const showCrew = crew.length >= 2;

  // When the owner marked the job "divide hours evenly" and this cleaner
  // isn't on a hand-off split segment, show their SHARE of the total
  // (duration ÷ crew) instead of the full visit length.
  const sharesEvenly =
    divideHoursEvenly &&
    crewRow?.split_duration_minutes == null &&
    crew.length >= 2;
  const displayDurationMinutes = sharesEvenly
    ? Math.round(booking.duration_minutes / crew.length)
    : effectiveDurationMinutes;

  return (
    <div className="space-y-5">
      <Link
        href="/field/jobs"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground active:text-foreground"
      >
        <ChevronLeft className="h-4 w-4" /> All jobs
      </Link>

      {/* First thing on the screen when a shift is unanswered. Everything
          below is reference material; this is the decision. */}
      {needsAcceptance && (
        <ShiftAcceptance
          bookingId={booking.id}
          whenLabel={formatDateTime(effectiveScheduledAt, tz)}
          day={when.day}
          time={when.time}
          isToday={when.isToday}
          durationLabel={`Estimated ${formatDurationMinutes(displayDurationMinutes)}`}
          address={displayAddress}
        />
      )}

      {/* The clock, first. It used to be the last thing on the page, under
          the address, the notes, the crew, the photos and the checklist, so
          arriving at a job meant scrolling past all of it to say "I'm
          here", and the running time was only on the jobs list
          (Brian, 2026-11-14). Everything below is what you read while it
          runs. */}
      {!needsAcceptance && (
        <div className="space-y-3">
          {myOpenEntryHere?.clock_in_at && (
            <div className="flex justify-center">
              <JobCardElapsed
                large
                sinceIso={myOpenEntryHere.clock_in_at}
                scheduledStartIso={effectiveScheduledAt}
                scheduledMinutes={displayDurationMinutes}
                status={booking.status}
              />
            </div>
          )}
          <JobActionButtons
            bookingId={booking.id}
            status={booking.status}
            closedBySollos={booking.status === "completed" && booking.closed_at == null}
            youCompleted={crewRow?.completed_at != null}
            myOpenEntryHere={Boolean(myOpenEntryHere)}
            workedHere={(myEntriesHere ?? 0) > 0}
            today={zonedYmd(new Date(booking.scheduled_at), tz) === zonedYmd(new Date(), tz)}
            facts={jobFactsForMember(await jobStatePromise, membership.id, tz)}
            notDueYet={
              futureStatusError(booking.scheduled_at, "in_progress") !== null
            }
            scheduledLabel={formatDateTime(effectiveScheduledAt, tz)}
          />
        </div>
      )}

      <div className="rounded-xl border border-border bg-card p-5">
        {/* Which day this card is, before anything else on it. */}
        <div className="mb-2 flex items-center gap-2">
          <span
            className={
              when.isToday
                ? "inline-flex items-center rounded-md bg-foreground px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-background"
                : "inline-flex items-center rounded-md bg-muted px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-muted-foreground"
            }
          >
            {when.day}
          </span>
          <span className="text-sm font-semibold tabular-nums">{when.time}</span>
        </div>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold">
              {booking.client?.name ?? "—"}
            </h1>
            {/*
              Which of this client's places. Rendered only when the job
              actually has a property, so the single-address clients — nearly
              all of them — see nothing new. For a host with four units this
              is the difference between the right door and a wasted trip.
            */}
            {propertyName && (
              <p className="mt-0.5 text-sm font-medium text-foreground">
                {propertyName}
              </p>
            )}
            <p className="mt-1 text-sm text-muted-foreground">
              {humanizeEnum(booking.service_type)}
            </p>
          </div>
          <StatusBadge tone={bookingStatusTone(booking.status)}>
            {humanizeEnum(booking.status)}
          </StatusBadge>
        </div>

        <dl className="mt-5 space-y-4 text-[15px]">
          <div className="flex items-start gap-3">
            <ClockIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
            <div>
              <div className="font-semibold">
                {formatDateTime(effectiveScheduledAt, tz)}
              </div>
              <div className="text-sm text-muted-foreground">
                Estimated {formatDurationMinutes(displayDurationMinutes)}
                {sharesEvenly && (
                  <span className="block text-xs">
                    your share of a{" "}
                    {formatDurationMinutes(booking.duration_minutes)} job, split
                    evenly between {crew.length} cleaners
                  </span>
                )}
              </div>
            </div>
          </div>
          {splitSegments.length > 0 && (
            <div className="flex items-start gap-3">
              <Users className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 text-sm font-semibold">
                  {/* Not "Split shift": most crews with their own times
                      overlap, and the cleaner read it as a hand-off. */}
                  Crew times — yours is highlighted
                </div>
                <SplitShiftTimeline segments={splitSegments} />
              </div>
            </div>
          )}
          {displayAddress ? (
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="font-semibold">{displayAddress}</div>
                <OpenInMaps
                  address={displayAddress}
                  className="mt-1 inline-flex items-center rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-medium text-primary active:bg-primary/20"
                >
                  Open in Maps
                </OpenInMaps>
              </div>
            </div>
          ) : null}
          {/*
            How to get in. Sits directly under the address and above the
            phone number on purpose: this is what the cleaner reaches for
            while standing at the door, and the alternative to having it here
            is a phone call to Svitlana, which is the whole thing Sollos is
            supposed to remove.
          */}
          {property?.access_notes ? (
            <div className="flex items-start gap-3">
              <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="text-sm font-semibold">Getting in</div>
                <div className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">
                  {property.access_notes}
                </div>
              </div>
            </div>
          ) : null}
          {booking.client?.phone ? (
            <div className="flex items-start gap-3">
              <Phone className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <a
                href={`tel:${booking.client.phone}`}
                className="inline-flex items-center rounded-lg bg-primary/10 px-3 py-1.5 text-sm font-semibold text-primary active:bg-primary/20"
              >
                {booking.client.phone}
              </a>
            </div>
          ) : null}
          {booking.notes ? (
            <div className="flex items-start gap-3">
              <FileText className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  This job
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">
                  {booking.notes}
                </p>
              </div>
            </div>
          ) : null}
          {/* The one note that changes what happens TODAY — boxed and amber
              so it can't be scrolled past as one more gray row. */}
          {clientNotes.length > 0 ? (
            <div className="rounded-lg border border-amber-400 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30">
              <div className="flex items-start gap-3">
                <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">
                    From the client, for today
                  </p>
                  {clientNotes.map((n) => (
                    <p
                      key={n.id}
                      className="mt-0.5 whitespace-pre-wrap text-sm font-medium text-amber-950 dark:text-amber-100"
                    >
                      {n.body}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {/*
           * The standing note from the client's profile — buzzer codes, pets,
           * "move the sofa". It used to live office-side only: the booking
           * form copied it into the job's own note, but only when someone
           * actively changed the client dropdown, which the "Book job" button
           * never does. So access instructions sat where the cleaner couldn't
           * see them. Read live rather than copied, so editing the profile
           * updates every job at once.
           */}
          {booking.client?.notes ? (
            <div className="flex items-start gap-3">
              <StickyNote className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                  Client notes
                </p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-foreground">
                  {booking.client.notes}
                </p>
              </div>
            </div>
          ) : null}
        </dl>
      </div>

      {showCrew && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 flex items-center gap-2 text-base font-semibold">
            <Users className="h-5 w-5 text-muted-foreground" />
            Working with
            <span className="text-sm font-normal text-muted-foreground">
              · {crew.length} on this shift
            </span>
          </h2>
          <ul className="space-y-2.5">
            {crew.map((c) => (
              <li key={c.key} className="flex items-center gap-3">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                  style={{ backgroundColor: c.color }}
                >
                  {initials(c.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-foreground">
                      {c.name}
                    </span>
                    {c.isPrimary && (
                      <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-primary">
                        Lead
                      </span>
                    )}
                    {c.isYou && (
                      <span className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                        You
                      </span>
                    )}
                  </div>
                  {c.windowLabel && (
                    <div className="text-xs text-muted-foreground">
                      {c.windowLabel}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Both of these are for a job you have accepted and are working. On an
          unanswered shift they are empty or irrelevant, and they were exactly
          what the Accept button was buried beneath. */}
      {!needsAcceptance && (
        <JobPhotos
          bookingId={booking.id}
          photos={photos}
          canManage={true}
          stamp={resolveAutomationEnabled(orgAutoResult.data?.automation_settings ?? null, "stamp_job_photos")}
        />
      )}

      {/* The home itself, as the client showed it: worth seeing before
          deciding on a shift too, so it isn't behind acceptance. */}
      {booking.client_id && (
        <ClientMediaCard
          clientId={booking.client_id}
          bookingId={booking.id}
          items={homeMedia}
          canManage={["owner", "admin", "manager"].includes(membership.role)}
        />
      )}

      {!needsAcceptance && checklistItems && checklistItems.length > 0 && (
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="mb-3 text-base font-semibold">Checklist</h2>
          <BookingChecklist
            bookingId={booking.id}
            items={checklistItems}
            canRemove={false}
          />
        </div>
      )}

      {/* Once she has worked here, cancelling is not hers to do: the
          server refuses it (dropShift), and the button would only
          promise something that can't happen. Kept at the bottom: it is
          the rare thing, and the clock above is the common one. */}
      {!needsAcceptance &&
        booking.status !== "completed" &&
        (myEntriesHere ?? 0) === 0 && (
          <ManageShift
            bookingId={booking.id}
            isRecurring={Boolean(booking.series_id)}
          />
        )}
    </div>
  );
}
