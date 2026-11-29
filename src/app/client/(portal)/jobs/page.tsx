import Link from "next/link";
import { Calendar, MapPin, Star } from "lucide-react";
import { requireClient } from "@/lib/client-auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  formatDateTime,
  formatDurationMinutes,
  humanizeEnum,
} from "@/lib/format";
import { StatusBadge, bookingStatusTone } from "@/components/status-badge";
import { getOrgTimezone } from "@/lib/org-timezone";

export const metadata = { title: "My cleans" };

export default async function ClientJobsPage() {
  const client = await requireClient();
  // The portal HOME one directory up already resolves this for the very
  // same bookings. This list did not, so a client's two screens disagreed.
  const tz = await getOrgTimezone(client.organization_id);
  const supabase = await createSupabaseServerClient();

  const nowIso = new Date().toISOString();
  // service_type_label — the enum is a category, not what the client bought.
  // Every recurring occurrence otherwise reads "Recurring".
  const columns = "id, scheduled_at, duration_minutes, status, service_type, service_type_label, address";
  // Two reads, each in the order it is shown. One list, furthest first, put a
  // visit two years away at the top of a weekly client's page and the next
  // one at the bottom, and its limit cut from the near end.
  //
  // Pending is left out of both, as on the portal home: an unconfirmed job is
  // not the client's business yet. One under way now is still to come.
  const [{ data: upcoming }, { data: past }] = await Promise.all([
    supabase
      .from("bookings")
      .select(columns)
      .eq("client_id", client.id)
      .neq("status", "pending")
      .or(`scheduled_at.gte.${nowIso},status.in.(en_route,in_progress)`)
      .order("scheduled_at", { ascending: true })
      .limit(300),
    supabase
      .from("bookings")
      .select(columns)
      .eq("client_id", client.id)
      .lt("scheduled_at", nowIso)
      .not("status", "in", "(pending,en_route,in_progress)")
      .order("scheduled_at", { ascending: false })
      .limit(200),
  ]);

  // Fetch review tokens for completed bookings (column not in generated types)
  const completedIds = [...(upcoming ?? []), ...(past ?? [])]
    .filter((j) => j.status === "completed")
    .map((j) => j.id);

  // bookingId → the token in its "Leave a review" link. Signed and
  // recomputed, never read from or written to the database
  // (lib/review-token.ts), so volunteering a review doesn't depend on having
  // been asked for one, and loading this page changes nothing.
  const tokenMap = new Map<string, string | null>();
  if (completedIds.length > 0) {
    const { reviewLinkToken } = await import("@/lib/review-token");
    for (const id of completedIds) tokenMap.set(id, reviewLinkToken("booking", id));
  }

  // Fetch reviews already submitted by this client so we can show their
  // rating instead of a "Leave a review" link.
  const { data: myReviews } = await supabase
    .from("reviews")
    .select("booking_id, rating")
    .eq("client_id", client.id);

  const reviewedBookingIds = new Map<string, number>(); // bookingId → rating
  for (const r of myReviews ?? []) {
    if (r.booking_id) reviewedBookingIds.set(r.booking_id, r.rating);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">My cleans</h1>
        <p className="mt-0.5 text-sm text-muted-foreground">
          Your next clean is first.
        </p>
      </div>

      <Section
        tz={tz}
        title="Upcoming"
        jobs={upcoming ?? []}
        tokenMap={tokenMap}
        reviewedMap={reviewedBookingIds}
      />
      <Section
        tz={tz}
        title="Past"
        jobs={past ?? []}
        tokenMap={tokenMap}
        reviewedMap={reviewedBookingIds}
      />
    </div>
  );
}

type Job = {
  id: string;
  scheduled_at: string;
  duration_minutes: number;
  status: string;
  service_type: string;
  service_type_label: string | null;
  address: string | null;
};

function Section({
  tz,
  title,
  jobs,
  tokenMap,
  reviewedMap,
}: {
  tz: string;
  title: string;
  jobs: Job[];
  tokenMap: Map<string, string | null>;
  reviewedMap: Map<string, number>;
}) {
  if (jobs.length === 0) {
    return (
      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {title}
        </h2>
        <p className="text-sm text-muted-foreground">
          No {title.toLowerCase()} cleans.
        </p>
      </section>
    );
  }
  const rest = jobs.slice(FIRST);
  return (
    <section>
      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h2>
      <Rows jobs={jobs.slice(0, FIRST)} tz={tz} tokenMap={tokenMap} reviewedMap={reviewedMap} />
      {/* A <details>, so it opens without JavaScript and needs none. */}
      {rest.length > 0 && (
        <details className="group mt-2">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-center rounded-lg border border-border bg-card px-4 text-base font-semibold transition-colors hover:bg-muted group-open:mb-2 [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">
              Show {rest.length} more
            </span>
            <span className="hidden group-open:inline">Show fewer</span>
          </summary>
          <Rows jobs={rest} tz={tz} tokenMap={tokenMap} reviewedMap={reviewedMap} />
        </details>
      )}
    </section>
  );
}

/** How many of each list show before the client asks for the rest. */
const FIRST = 10;

function Rows({
  tz,
  jobs,
  tokenMap,
  reviewedMap,
}: {
  tz: string;
  jobs: Job[];
  tokenMap: Map<string, string | null>;
  reviewedMap: Map<string, number>;
}) {
  return (
      <ul className="space-y-2">
        {jobs.map((j) => {
          const reviewToken = tokenMap.get(j.id) ?? null;
          const submittedRating = reviewedMap.get(j.id) ?? null;
          const canReview =
            j.status === "completed" && reviewToken && !submittedRating;

          return (
            <li
              key={j.id}
              className="tap-row relative rounded-lg border border-border bg-card p-4"
            >
              {/* Stretched link: the whole row is the tap target without
                  nesting an anchor inside the review link this row already
                  has. A chevron-sized target on a phone is a miss waiting to
                  happen. */}
              <Link
                href={`/client/jobs/${j.id}`}
                // Opened one at a time; fetching every visit ahead was fifty
                // page loads for each look at this list.
                prefetch={false}
                aria-label={`Open visit on ${formatDateTime(j.scheduled_at, tz)}`}
                className="absolute inset-0 z-0 rounded-lg"
              />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 font-medium">
                    <Calendar className="h-4 w-4 shrink-0 text-muted-foreground" />
                    {formatDateTime(j.scheduled_at, tz)}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {j.service_type_label ?? humanizeEnum(j.service_type)} ·{" "}
                    {formatDurationMinutes(j.duration_minutes)}
                  </p>
                  {j.address && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <MapPin className="h-3 w-3 shrink-0" />
                      {j.address}
                    </p>
                  )}

                  {/* Review CTA — only for completed jobs */}
                  {submittedRating ? (
                    // Already reviewed — show their stars read-only
                    <div className="mt-2 flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <Star
                          key={s}
                          className={`h-3.5 w-3.5 ${
                            s <= submittedRating
                              ? "fill-amber-400 text-amber-400"
                              : "fill-muted text-muted"
                          }`}
                        />
                      ))}
                      <span className="ml-1 text-[11px] text-muted-foreground">
                        Your review
                      </span>
                    </div>
                  ) : canReview ? (
                    <Link
                      href={`/review/${reviewToken}`}
                      className="relative z-10 mt-2 inline-flex items-center gap-1 text-xs font-medium text-primary underline-offset-2 transition-opacity hover:underline active:underline active:opacity-70"
                    >
                      <Star className="h-3 w-3" />
                      Leave a review
                    </Link>
                  ) : null}
                </div>

                <StatusBadge
                  tone={bookingStatusTone(
                    j.status as
                      | "pending"
                      | "confirmed"
                      | "en_route"
                      | "in_progress"
                      | "completed"
                      | "cancelled",
                  )}
                >
                  {humanizeEnum(j.status)}
                </StatusBadge>
              </div>
            </li>
          );
        })}
      </ul>
  );
}
