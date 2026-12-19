import Link from "next/link";
import { TriangleAlert } from "lucide-react";
import { resolveBilledBookings } from "@/lib/billed-bookings";
import { formatDate } from "@/lib/format";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const LOOKBACK_DAYS = 45;
const LOOKAHEAD_DAYS = 14;
const MAX_SHOWN = 4;

type JobRow = {
  id: string;
  scheduled_at: string;
  client: { name: string } | null;
};

type PricedJobRow = {
  id: string;
  client_id: string | null;
  client: { name: string; billing_cadence: string | null } | null;
};

type DraftInvoiceRow = {
  id: string;
  number: string | null;
  client: { name: string } | null;
};

type QueryResult<T> = {
  data: T[] | null;
  error: { message: string } | null;
};

export async function NeedsAttention({
  organizationId,
  tz,
}: {
  organizationId: string;
  tz: string;
}) {
  const data = await loadNeedsAttentionData(organizationId);
  if (!data) return null;

  const { unpricedDone, unpricedUpcoming, unbilled, zeroDrafts } = data;
  const jobLine = (job: JobRow) => (
    <li key={job.id}>
      <Link
        href={`/app/bookings/${job.id}`}
        className="text-foreground underline-offset-2 hover:underline"
      >
        {formatDate(job.scheduled_at, tz)} · {job.client?.name ?? "—"}
      </Link>
    </li>
  );

  return (
    <div className="mb-6 rounded-lg border border-amber-300/60 bg-amber-50/60 p-4 dark:border-amber-900/50 dark:bg-amber-950/20">
      <div className="flex items-center gap-2">
        <TriangleAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" />
        <h2 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
          Needs your attention
        </h2>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-4 text-xs text-amber-900/90 dark:text-amber-200/90 sm:grid-cols-2">
        {unpricedDone.length > 0 && (
          <div>
            <p className="font-medium">
              {unpricedDone.length} finished{" "}
              {unpricedDone.length === 1 ? "job has" : "jobs have"} no price
            </p>
            <p className="mt-0.5 text-amber-900/70 dark:text-amber-200/70">
              Invoices and percentage pay read it — a $0 job bills $0.
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {unpricedDone.slice(0, MAX_SHOWN).map(jobLine)}
              {unpricedDone.length > MAX_SHOWN && (
                <li className="italic">
                  and {unpricedDone.length - MAX_SHOWN} more…
                </li>
              )}
            </ul>
          </div>
        )}

        {unpricedUpcoming.length > 0 && (
          <div>
            <p className="font-medium">
              {unpricedUpcoming.length} upcoming{" "}
              {unpricedUpcoming.length === 1 ? "job has" : "jobs have"} no
              price
            </p>
            <p className="mt-0.5 text-amber-900/70 dark:text-amber-200/70">
              Set it now and the invoice is ready the day the job is done.
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {unpricedUpcoming.slice(0, MAX_SHOWN).map(jobLine)}
              {unpricedUpcoming.length > MAX_SHOWN && (
                <li className="italic">
                  and {unpricedUpcoming.length - MAX_SHOWN} more…
                </li>
              )}
            </ul>
          </div>
        )}

        {unbilled.length > 0 && (
          <div>
            <p className="font-medium">Finished work not invoiced yet</p>
            <ul className="mt-1.5 space-y-0.5">
              {unbilled.slice(0, MAX_SHOWN).map((client) => (
                <li key={client.clientId}>
                  <Link
                    href={`/app/invoices/new?client_id=${client.clientId}`}
                    className="text-foreground underline-offset-2 hover:underline"
                  >
                    {client.name} — {client.count}{" "}
                    {client.count === 1 ? "job" : "jobs"}
                  </Link>
                </li>
              ))}
              {unbilled.length > MAX_SHOWN && (
                <li className="italic">
                  and {unbilled.length - MAX_SHOWN} more clients…
                </li>
              )}
            </ul>
          </div>
        )}

        {zeroDrafts.length > 0 && (
          <div>
            <p className="font-medium">
              {zeroDrafts.length} empty $0 draft{" "}
              {zeroDrafts.length === 1 ? "invoice" : "invoices"}
            </p>
            <p className="mt-0.5 text-amber-900/70 dark:text-amber-200/70">
              Fill in the amount, or delete the draft if it shouldn&rsquo;t
              exist.
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {zeroDrafts.slice(0, MAX_SHOWN).map((draft) => (
                <li key={draft.id}>
                  <Link
                    href={`/app/invoices/${draft.id}?_return=${encodeURIComponent(
                      "/app",
                    )}`}
                    className="text-foreground underline-offset-2 hover:underline"
                  >
                    {draft.number ?? "Draft"} · {draft.client?.name ?? "—"}
                  </Link>
                </li>
              ))}
              {zeroDrafts.length > MAX_SHOWN && (
                <li className="italic">
                  and {zeroDrafts.length - MAX_SHOWN} more…
                </li>
              )}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

async function loadNeedsAttentionData(organizationId: string) {
  try {
    const supabase = await createSupabaseServerClient();
    const now = new Date();
    const nowIso = now.toISOString();
    const backIso = new Date(
      now.getTime() - LOOKBACK_DAYS * 86_400_000,
    ).toISOString();
    const aheadIso = new Date(
      now.getTime() + LOOKAHEAD_DAYS * 86_400_000,
    ).toISOString();

    const [unpricedDoneResult, unpricedUpcomingResult, pricedDoneResult, zeroDraftsResult] =
      await Promise.all([
        supabase
          .from("bookings")
          .select("id, scheduled_at, client:clients ( name )")
          .eq("organization_id", organizationId)
          .eq("status", "completed")
          .gte("scheduled_at", backIso)
          .or("total_cents.is.null,total_cents.eq.0")
          .not("is_free" as never, "is", true as never)
          .order("scheduled_at", { ascending: false })
          .limit(50) as unknown as Promise<QueryResult<JobRow>>,
        supabase
          .from("bookings")
          .select("id, scheduled_at, client:clients ( name )")
          .eq("organization_id", organizationId)
          .in("status", ["pending", "confirmed"])
          .gte("scheduled_at", nowIso)
          .lte("scheduled_at", aheadIso)
          .or("total_cents.is.null,total_cents.eq.0")
          .not("is_free" as never, "is", true as never)
          .order("scheduled_at", { ascending: true })
          .limit(50) as unknown as Promise<QueryResult<JobRow>>,
        supabase
          .from("bookings")
          .select(
            "id, client_id, client:clients ( name, billing_cadence )",
          )
          .eq("organization_id", organizationId)
          .eq("status", "completed")
          .gte("scheduled_at", backIso)
          .gt("total_cents", 0)
          .limit(200) as unknown as Promise<QueryResult<PricedJobRow>>,
        supabase
          .from("invoices")
          .select("id, number, client:clients ( name )")
          .eq("organization_id", organizationId)
          .eq("status", "draft")
          .eq("amount_cents", 0)
          .is("voided_at", null)
          .limit(25) as unknown as Promise<QueryResult<DraftInvoiceRow>>,
      ]);

    const queryError =
      unpricedDoneResult.error ??
      unpricedUpcomingResult.error ??
      pricedDoneResult.error ??
      zeroDraftsResult.error;
    if (queryError) {
      throw new Error(`attention panel query failed: ${queryError.message}`);
    }

    const unpricedDone = unpricedDoneResult.data ?? [];
    const unpricedUpcoming = unpricedUpcomingResult.data ?? [];
    const zeroDrafts = zeroDraftsResult.data ?? [];
    const sweepable = (pricedDoneResult.data ?? []).filter(
      (job) =>
        job.client_id &&
        (job.client?.billing_cadence ?? "on_demand") === "on_demand",
    );

    const billed = await resolveBilledBookings(
      supabase,
      sweepable.map((job) => job.id),
    );
    const unbilledByClient = new Map<
      string,
      { name: string; count: number }
    >();
    for (const job of sweepable) {
      if (!job.client_id || billed.has(job.id)) continue;
      const clientId = job.client_id;
      const current = unbilledByClient.get(clientId) ?? {
        name: job.client?.name ?? "—",
        count: 0,
      };
      current.count += 1;
      unbilledByClient.set(clientId, current);
    }
    const unbilled = [...unbilledByClient.entries()]
      .map(([clientId, value]) => ({ clientId, ...value }))
      .sort((a, b) => b.count - a.count);

    if (
      unpricedDone.length === 0 &&
      unpricedUpcoming.length === 0 &&
      unbilled.length === 0 &&
      zeroDrafts.length === 0
    ) {
      return null;
    }

    return { unpricedDone, unpricedUpcoming, unbilled, zeroDrafts };
  } catch (err) {
    console.error("[needs-attention] failed to load:", err);
    return null;
  }
}
