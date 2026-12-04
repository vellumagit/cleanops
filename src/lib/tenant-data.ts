/**
 * Tenant data export + deletion primitives.
 *
 * Why: GDPR Art. 15 (right of access / data portability) and Art. 17 (right
 * to erasure), plus every procurement security review ever conducted. Even
 * without a regulatory mandate, every paying customer should be able to
 * walk away with their data and have it actually deleted when they leave.
 *
 * Exports: a single JSON bundle of every domain table scoped to the org.
 * Simple format, easy to re-import, easy to eyeball. No ZIP — callers serve
 * it with a `Content-Disposition: attachment` header and browsers handle
 * the download.
 *
 * Deletion: two-step with a 30-day grace window.
 *   1. `scheduleOrgDeletion(orgId)` — sets deletion_scheduled_at = now + 30d.
 *      Owner can call `cancelOrgDeletion(orgId)` anytime within the window
 *      to abort with zero data loss.
 *   2. Nightly cron calls `purgeOrgData(orgId)` once the window has elapsed.
 *      Wipes every domain row + storage files, then stamps deleted_at as a
 *      tombstone on the organizations row (kept to prevent id reuse).
 */

import "server-only";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { allPages, type Page } from "@/lib/supabase/all-pages";
import { allowDbErrors } from "@/lib/supabase/query-guard";
import { releaseOrgNumber } from "@/lib/twilio-provision";

/**
 * Every public table that holds tenant-scoped data. The `organizations` row
 * itself is handled separately — it's both the anchor for all the rows
 * below and the tombstone after purge.
 */
const TENANT_TABLES = [
  "audit_log",
  "availability_overrides",
  "availability_slots",
  "bonus_rules",
  "bonuses",
  "booking_assignees",
  "booking_checklist_items",
  "booking_member_calendar_events",
  "booking_pages",
  "booking_requests",
  "booking_series",
  "bookings",
  "chat_messages",
  "chat_thread_members",
  "chat_threads",
  "checklist_template_items",
  "checklist_templates",
  "client_documents",
  "clients",
  "contract_documents",
  "contracts",
  "estimate_line_items",
  "estimates",
  "feed_posts",
  "freelancer_contacts",
  "integration_connections",
  "integration_events",
  "inventory_item_watchers",
  "inventory_items",
  "inventory_log",
  "invitations",
  "invoice_line_items",
  "invoice_payments",
  "invoice_series",
  "invoices",
  "job_offer_claims",
  "job_offer_dispatches",
  "job_offers",
  "job_photos",
  "membership_admin_data",
  "memberships",
  "network_contacts",
  "notifications",
  "packages",
  "pay_addons",
  "pay_adjustments",
  "pay_rate_changes",
  "payroll_items",
  "payroll_runs",
  "promo_codes",
  "promo_redemptions",
  "pto_balances",
  "pto_requests",
  "push_subscriptions",
  "reviews",
  "scheduler_views",
  "stock_contacts",
  "subscriptions",
  "tasks",
  "time_entries",
  "training_assignments",
  "training_modules",
  "training_steps",
  "webhook_deliveries",
  "webhook_subscriptions",
  "webhooks",
] as const;

/** The unique key to page an exported table by, where it isn't `id`. */
const EXPORT_ORDER_KEY: Partial<Record<(typeof TENANT_TABLES)[number], string>> = {
  membership_admin_data: "membership_id",
};

const DELETION_GRACE_DAYS = 30;

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export type ExportBundle = {
  exported_at: string;
  organization: Record<string, unknown> | null;
  tables: Record<string, unknown[]>;
  counts: Record<string, number>;
  /** bucket → time-limited signed download URLs for the org's stored files. */
  storage_files?: Record<string, string[]>;
  /** Tables that could not be read: their empty lists mean "unknown", not "none". */
  failed_tables?: string[];
};

/**
 * Gather every row this org owns into a single JSON bundle. Uses the
 * service-role client so RLS doesn't trim anything — the caller is
 * responsible for verifying the requester is an owner/admin of `orgId`
 * BEFORE calling this.
 */
export async function exportOrgData(orgId: string): Promise<ExportBundle> {
  const db = createSupabaseAdminClient();

  const { data: org } = await db
    .from("organizations")
    .select("*")
    .eq("id", orgId)
    .maybeSingle();

  const tables: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};

  const failed: string[] = [];
  for (const tableName of TENANT_TABLES) {
    // Every row, a page at a time. One read per table used to stop at the
    // API's 1,000 rows without saying so: on 2026-11-16 Svit's export held
    // 1,000 of 25,131 checklist items, 1,000 of 1,682 audit rows and 1,000
    // of 1,464 notifications, and its counts said 1,000 as if that were all.
    try {
      const rows = await allPages<Record<string, unknown>>(
        (from, to) =>
          db
            // Some tables (e.g. booking_series) aren't in the generated types
            // yet; the admin client bypasses the type narrowing at runtime.
            .from(tableName as never)
            .select("*")
            .eq("organization_id" as never, orgId as never)
            .order((EXPORT_ORDER_KEY[tableName] ?? "id") as never)
            .range(from, to) as unknown as Page<Record<string, unknown>>,
        `export ${tableName}`,
      );
      tables[tableName] = rows;
      counts[tableName] = rows.length;
    } catch (err) {
      // Better to ship the rest than to fail the whole export because one
      // table errored; the bundle names the table so nobody reads its
      // empty list as "none".
      console.error(`[tenant-export] ${tableName} failed:`, err);
      tables[tableName] = [];
      counts[tableName] = 0;
      failed.push(tableName);
    }
  }

  // Storage files (job photos, contract/estimate PDFs, org logo). Data
  // portability (GDPR Art. 20) covers user-provided files, not just DB rows.
  // We can't inline MBs of binary in JSON, so include 7-day signed download
  // URLs. Best-effort per bucket — a listing error never fails the export.
  const storage_files: Record<string, string[]> = {};
  const exportBuckets = [
    "org-assets",
    "contract-docs",
    "estimate-pdfs",
    "job-photos",
    "employee-documents",
    "subcontractor-bills",
    "client-documents",
  ];
  async function listStoragePaths(bucket: string, prefix: string): Promise<string[]> {
    const out: string[] = [];
    let offset = 0;
    const PAGE = 1000;
    for (;;) {
      const { data: listed, error } = await db.storage
        .from(bucket)
        .list(prefix, { limit: PAGE, offset });
      if (error || !listed || listed.length === 0) break;
      for (const entry of listed) {
        const path = `${prefix}/${entry.name}`;
        // Folders come back with a null id — recurse one level into them.
        if (!entry.id) {
          out.push(...(await listStoragePaths(bucket, path)));
        } else {
          out.push(path);
        }
      }
      if (listed.length < PAGE) break;
      offset += PAGE;
      if (offset >= 100_000) break;
    }
    return out;
  }
  for (const bucket of exportBuckets) {
    try {
      const paths = await listStoragePaths(bucket, orgId);
      if (paths.length === 0) continue;
      const { data: signed } = await db.storage
        .from(bucket)
        .createSignedUrls(paths, 60 * 60 * 24 * 7);
      const urls = (signed ?? [])
        .map((s) => s.signedUrl)
        .filter((u): u is string => Boolean(u));
      if (urls.length > 0) storage_files[bucket] = urls;
    } catch (err) {
      console.error(`[tenant-export] storage ${bucket} failed:`, err);
    }
  }

  return {
    exported_at: new Date().toISOString(),
    organization: org as Record<string, unknown> | null,
    tables,
    counts,
    storage_files,
    ...(failed.length ? { failed_tables: failed } : {}),
  };
}

// ---------------------------------------------------------------------------
// Deletion scheduling
// ---------------------------------------------------------------------------

export type DeletionStatus = {
  scheduled_at: string | null;
  purge_at: string | null;
  days_remaining: number | null;
  deleted_at: string | null;
};

export async function getOrgDeletionStatus(
  orgId: string,
): Promise<DeletionStatus> {
  const db = createSupabaseAdminClient();
  const { data } = await db
    .from("organizations")
    .select("deletion_scheduled_at, deleted_at")
    .eq("id", orgId)
    .maybeSingle() as unknown as {
    data: { deletion_scheduled_at: string | null; deleted_at: string | null } | null;
  };

  const scheduled = data?.deletion_scheduled_at ?? null;
  const purgeAt = scheduled
    ? new Date(
        new Date(scheduled).getTime() + DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString()
    : null;
  const daysRemaining = purgeAt
    ? Math.max(
        0,
        Math.ceil((new Date(purgeAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
      )
    : null;

  return {
    scheduled_at: scheduled,
    purge_at: purgeAt,
    days_remaining: daysRemaining,
    deleted_at: data?.deleted_at ?? null,
  };
}

/**
 * Mark an org for deletion. Sets deletion_scheduled_at=now — the cron
 * purges anything whose scheduled_at + 30d has elapsed. Caller must verify
 * role === 'owner' BEFORE calling.
 */
export async function scheduleOrgDeletion(orgId: string): Promise<void> {
  const db = createSupabaseAdminClient();
  await db
    .from("organizations")
    .update({ deletion_scheduled_at: new Date().toISOString() } as never)
    .eq("id", orgId);
}

/**
 * Abort a pending deletion. No-op if none is scheduled. Owner-only.
 */
export async function cancelOrgDeletion(orgId: string): Promise<void> {
  const db = createSupabaseAdminClient();
  await db
    .from("organizations")
    .update({ deletion_scheduled_at: null } as never)
    .eq("id", orgId);
}

// ---------------------------------------------------------------------------
// Hard purge — called by the cron
// ---------------------------------------------------------------------------

/**
 * Every table that carries organization_id, in an order its foreign keys
 * allow. The company row itself is kept as a tombstone, so nothing here goes
 * by cascade from it: a table left off this list keeps the company's data
 * forever. That happened to about thirty tables (job applicants, text
 * messages, prepayments, client addresses, the assistant's conversations,
 * API keys...) until 2026-11-18. test/db/crons-admin-purge compares this list
 * with the schema, so a new table can't be forgotten again.
 *
 * audit_log is not here: its append-only trigger refuses a plain DELETE, so
 * it goes through purge_org_audit_log.
 */
export const PURGE_TABLE_ORDER: readonly string[] = [
  // Hiring (interviews reference applicants and documents)
  "applicant_interviews",
  "job_applicants",
  "intake_forms",
  "hiring_docs",
  // Feedback
  "feedback_replies",
  "feedback_items",
  // Requests, media and texts that point at bookings and clients
  "client_job_requests",
  "client_media",
  "shift_change_requests",
  "sms_messages",
  // Booking-scoped children first (cascade on booking_id)
  "booking_checklist_items",
  "booking_assignees",
  "job_photos",
  // Conversation / messaging
  "chat_messages",
  "chat_thread_members",
  "chat_threads",
  "ai_conversations",
  // Money + invoicing
  "booking_prepayments",
  "invoice_tips",
  "invoice_payments",
  "invoice_line_items",
  "invoices",
  "invoice_series",
  "promo_redemptions",
  "estimate_line_items",
  "estimates",
  "bonuses",
  "bonus_rules",
  "reviews",
  "time_entries",
  // Pay changes and add-ons (reference memberships)
  "pay_addons",
  "pay_adjustments",
  "pay_rate_changes",
  // Payroll (items reference runs)
  "payroll_items",
  "payroll_runs",
  // Subcontractor pay (items hold memberships with ON DELETE RESTRICT)
  "subcontractor_pay_items",
  "subcontractor_pay_runs",
  "subcontractor_bills",
  "subcontractor_payouts",
  "pto_requests",
  "pto_balances",
  // Inventory + training (watchers point at items and at stock_contacts)
  "inventory_item_watchers",
  "stock_contacts",
  "inventory_log",
  "inventory_items",
  "training_assignments",
  "training_steps",
  "training_modules",
  // Checklists templates
  "checklist_template_items",
  "checklist_templates",
  // Availability
  "availability_overrides",
  "availability_slots",
  // Tasks + feed + contracts
  "tasks",
  "feed_posts",
  "contract_documents",
  "contracts",
  // Booking requests + bookings + series
  "booking_pages",
  "booking_requests",
  "bookings",
  "booking_series",
  "packages",
  // After the bookings, series, checklists and contracts that point at them
  "service_types",
  "client_properties",
  // Job offers
  "job_offer_claims",
  "job_offer_dispatches",
  "job_offers",
  "freelancer_contacts",
  "network_contacts",
  "client_documents",
  "client_emails",
  "clients",
  // Misc per-org
  "scheduler_views",
  "notification_reads",
  "notifications",
  "push_subscriptions",
  "webhook_deliveries",
  "webhook_subscriptions",
  "webhooks",
  "integration_events",
  "integration_connections",
  "quickbooks_oauth_states",
  "sage_oauth_states",
  "square_oauth_states",
  "stripe_oauth_states",
  "api_keys",
  "sms_registrations",
  "org_email_counters",
  "needs_you_state",
  "refusal_log",
  "invitations",
  // Memberships last (other tables reference it)
  "membership_documents",
  "membership_admin_data",
  "memberships",
  "subscriptions",
];

/**
 * Tables a later migration dropped that an older database may still have.
 * For these, and only these, "no such table" means "nothing to delete".
 * webhook_subscriptions was dropped by 20260421020000_webhooks_unification;
 * while it sat on the list unguarded, every purge on a migrated database
 * failed on it and stopped before the tombstone.
 */
export const PURGE_TABLES_MAYBE_GONE: ReadonlySet<string> = new Set(["webhook_subscriptions"]);
const MISSING_TABLE_CODES = ["PGRST205", "42P01"];

const DELETE_BATCH = 500;
/** 500 x 400 = 200k rows per table, past which something is wrong. */
const MAX_BATCH_PASSES = 400;

/** Postgres cancelled the statement for taking too long. */
function isStatementTimeout(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "57014" ||
    (error.message ?? "").toLowerCase().includes("statement timeout")
  );
}

/**
 * Delete every row of one table belonging to an org, and say how many went.
 *
 * Two things this does NOT do, both learned the hard way on 2026-09-23:
 *
 * 1. It never asks for the deleted rows back. The old loop ended in
 *    .select("id"), so deleting 35,423 clients meant shipping 35,423 ids over
 *    the wire for a number we then took .length of — and it also meant the
 *    call failed outright on membership_admin_data, which has no id column at
 *    all. { count: "exact" } is the same number for none of the cost.
 *
 * 2. It doesn't assume one statement is enough. The clients delete cascades
 *    into client_emails, and the pair blew statement_timeout. On a timeout —
 *    and only then — this walks the table in batches instead.
 */
async function deleteAllFor(
  db: ReturnType<typeof createSupabaseAdminClient>,
  table: string,
  orgId: string,
): Promise<number> {
  // allowDbErrors: inside the cron every failed query rejects before the
  // caller can read it, which made the batching below unreachable there.
  const { count, error } = (await allowDbErrors(
    ["57014", ...MISSING_TABLE_CODES],
    db
      .from(table as never)
      .delete({ count: "exact" })
      .eq("organization_id" as never, orgId as never),
  )) as unknown as {
    count: number | null;
    error: { code?: string; message: string } | null;
  };
  if (!error) return count ?? 0;
  if (
    PURGE_TABLES_MAYBE_GONE.has(table) &&
    MISSING_TABLE_CODES.includes(error.code ?? "")
  ) {
    return 0;
  }
  if (!isStatementTimeout(error)) throw new Error(error.message);

  let removed = 0;
  for (let pass = 0; pass < MAX_BATCH_PASSES; pass++) {
    const { data, error: selErr } = (await db
      .from(table as never)
      .select("id")
      .eq("organization_id" as never, orgId as never)
      .limit(DELETE_BATCH)) as unknown as {
      data: Array<{ id: string }> | null;
      error: { message: string } | null;
    };
    if (selErr) {
      throw new Error(
        `timed out, and batching failed too: ${selErr.message}`,
      );
    }
    const ids = (data ?? []).map((r) => r.id);
    if (ids.length === 0) return removed;

    const { error: delErr } = (await db
      .from(table as never)
      .delete()
      .in("id" as never, ids as never)) as unknown as {
      error: { message: string } | null;
    };
    if (delErr) throw new Error(`batch delete failed: ${delErr.message}`);
    removed += ids.length;
  }
  throw new Error(
    `still not empty after ${MAX_BATCH_PASSES} batches (${removed} removed)`,
  );
}

/**
 * Permanently delete every row and file belonging to the org, then stamp
 * `deleted_at` on the organizations row. The organizations row itself is
 * kept as a tombstone to prevent id collisions.
 *
 * Returns counts per table so the cron can log what was wiped.
 */
export async function purgeOrgData(
  orgId: string,
): Promise<{
  tables: Record<string, number>;
  storageFilesRemoved: number;
  authUsersDeleted: number;
  errors: string[];
}> {
  const db = createSupabaseAdminClient();
  const tableCounts: Record<string, number> = {};
  // Every table-level failure, surfaced in the return value. These used to be
  // console-only, so a purge that deleted nothing reported exactly like one
  // that deleted everything.
  const errors: string[] = [];

  // Capture member identities BEFORE their membership rows are deleted below.
  // After the purge we erase the auth users whose ONLY membership was in this
  // org — otherwise their login identity + email lingers in Supabase Auth after
  // a "permanent" deletion (right-to-erasure gap).
  const { data: memberRows } = (await db
    .from("memberships")
    .select("profile_id")
    .eq("organization_id", orgId)) as unknown as {
    data: Array<{ profile_id: string | null }> | null;
  };
  const memberProfileIds = [
    ...new Set(
      (memberRows ?? [])
        .map((m) => m.profile_id)
        .filter((p): p is string => Boolean(p)),
    ),
  ];

  // Clean Google Calendar events BEFORE wiping any rows. Deleting the booking
  // rows (below) and the integration_connections token strands every event as
  // an orphan on the (possibly shared) calendar with no way left to reach it —
  // this is exactly why deleted orgs left ghosts behind. Precise (only THIS
  // org's own events, by stored id — no cross-tenant risk), best-effort, and
  // bounded so a huge org can't blow the cron's time budget. The weekly
  // gcal-prune cron is the backstop for anything left, but only while the org
  // still has a connection, so we do the bulk of the work here.
  try {
    const CAL_CLEAN_CAP = 500;
    const { data: orgEvents } = (await db
      .from("bookings")
      .select("google_calendar_event_id")
      .eq("organization_id", orgId)
      .not("google_calendar_event_id", "is", null)
      .limit(CAL_CLEAN_CAP)) as unknown as {
      data: Array<{ google_calendar_event_id: string | null }> | null;
    };
    const orgEventIds = (orgEvents ?? [])
      .map((r) => r.google_calendar_event_id)
      .filter((id): id is string => Boolean(id));
    if (orgEventIds.length > 0) {
      const { deleteCalendarEvent } = await import("@/lib/google-calendar");
      let cleaned = 0;
      for (const evId of orgEventIds) {
        try {
          await deleteCalendarEvent(orgId, evId);
          cleaned++;
        } catch {
          /* best-effort — a stranded event is not worth aborting the purge */
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      console.log(
        `[tenant-purge] cleaned ${cleaned}/${orgEventIds.length} org calendar event(s) for org ${orgId}`,
      );
    }

    // This mapping table has no organization_id — it's org-scoped only through
    // its booking. Filter via an inner join on the parent booking's org.
    const { data: memberEvents } = (await db
      .from("booking_member_calendar_events")
      .select("membership_id, google_calendar_event_id, bookings!inner(organization_id)")
      .eq("bookings.organization_id" as never, orgId as never)
      .not("google_calendar_event_id", "is", null)
      .limit(CAL_CLEAN_CAP)) as unknown as {
      data: Array<{
        membership_id: string;
        google_calendar_event_id: string | null;
      }> | null;
    };
    const memberRows = (memberEvents ?? []).filter(
      (m) => m.google_calendar_event_id,
    );
    if (memberRows.length > 0) {
      const { deleteMemberCalendarEventById } = await import(
        "@/lib/google-calendar"
      );
      let cleaned = 0;
      for (const m of memberRows) {
        try {
          await deleteMemberCalendarEventById(
            m.membership_id,
            m.google_calendar_event_id!,
          );
          cleaned++;
        } catch {
          /* best-effort */
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      console.log(
        `[tenant-purge] cleaned ${cleaned}/${memberRows.length} member calendar event(s) for org ${orgId}`,
      );
    }
  } catch (err) {
    console.error(
      `[tenant-purge] calendar cleanup failed for org ${orgId}:`,
      err,
    );
  }

  // Delete in an order that respects FK constraints. The schema uses ON
  // DELETE CASCADE almost everywhere, so the dependency graph is loose,
  // but we still delete children before parents to avoid any accidental
  // constraint surprises on future migrations.
  // booking_member_calendar_events and promo_codes used to be listed here and
  // failed on EVERY purge: neither has an organization_id column, so the
  // filter was rejected outright. The first cascades from bookings; the second
  // is platform-level (code/created_by), not tenant data at all.
  //
  // client_emails is listed even though it cascades from clients, because that
  // cascade is what made the clients delete time out — 32,255 rows going with
  // 35,423 in a single statement. Taking it first makes both cheap.
  //
  // audit_log is NOT here: the append-only trigger refuses a plain DELETE, so
  // it goes through purge_org_audit_log above.

  // audit_log first. Its rows hold the payload of everything this org ever
  // did — for a client create that is {name, email} — so they are a second
  // copy of the tenant's personal data and must go. The append-only trigger
  // refuses a plain DELETE, so this goes through purge_org_audit_log, which
  // opens the door for its own transaction only.
  try {
    let auditRemoved = 0;
    for (let pass = 0; pass < MAX_BATCH_PASSES; pass++) {
      const { data, error } = (await db.rpc("purge_org_audit_log" as never, {
        p_org: orgId,
        p_limit: DELETE_BATCH,
      } as never)) as unknown as {
        data: number | null;
        error: { message: string } | null;
      };
      if (error) throw new Error(error.message);
      const n = Number(data ?? 0);
      auditRemoved += n;
      if (n < DELETE_BATCH) break;
    }
    tableCounts["audit_log"] = auditRemoved;

    // Other orgs' audit rows may name this org's memberships as the actor.
    // Left alone, deleting those memberships fires actor_id's ON DELETE SET
    // NULL — an UPDATE the trigger rejects, which is what broke the
    // memberships step even after this org's own audit rows were gone.
    const { error: actorErr } = (await db.rpc(
      "purge_org_audit_actors" as never,
      { p_org: orgId } as never,
    )) as unknown as { error: { message: string } | null };
    if (actorErr) throw new Error(actorErr.message);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[tenant-purge] audit_log failed:", message);
    errors.push(`audit_log: ${message}`);
  }

  for (const tableName of PURGE_TABLE_ORDER) {
    try {
      tableCounts[tableName] = await deleteAllFor(db, tableName, orgId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[tenant-purge] ${tableName} failed:`, message);
      errors.push(`${tableName}: ${message}`);
      tableCounts[tableName] = 0;
    }
  }

  // Wipe storage files. Buckets that hold org-scoped files put the org id
  // as the first path segment (e.g. `org-assets/<orgId>/logo.png`,
  // `contract-docs/<orgId>/...`, `job-photos/<orgId>/<bookingId>/...`).
  // This matches every upload path in the app today. Any file not under
  // an `<orgId>/` prefix is left alone.
  //
  // job-photos is recursive (org/booking/photo.ext) so we walk one level
  // deeper. Other buckets currently store files directly under <orgId>/
  // but we also recurse for safety in case a future upload nests them.
  let storageFilesRemoved = 0;
  // employee-documents, subcontractor-bills and client-documents all use
  // <orgId>/<recordId>/<uuid>-<name> paths, so the recursive purge below
  // covers them. They were missing from these lists for a while — files
  // in them survived org deletion and never made it into exports.
  const buckets = [
    "org-assets",
    "contract-docs",
    "estimate-pdfs",
    "job-photos",
    "employee-documents",
    "subcontractor-bills",
    "client-documents",
  ];

  async function purgeBucketPrefix(
    bucket: string,
    prefix: string,
  ): Promise<number> {
    let removed = 0;
    try {
      // Paginate through ALL entries under this prefix. Supabase Storage's
      // .list() caps at 1000 per call; without an offset loop, orgs with
      // more than 1000 photos in a single folder leaked files into the
      // bucket after the purge — GDPR exposure.
      const PAGE = 1000;
      let offset = 0;
      while (true) {
        const { data: listed } = await db.storage
          .from(bucket)
          .list(prefix, { limit: PAGE, offset });
        if (!listed || listed.length === 0) break;

        const files: string[] = [];
        for (const entry of listed) {
          // Folder-like entries have id === null in Supabase Storage's
          // listing. Recurse one level into them so nested per-booking
          // photo dirs get cleaned out instead of left orphaned.
          const isFolder = (entry as { id: string | null }).id === null;
          const path = `${prefix}/${entry.name}`;
          if (isFolder) {
            removed += await purgeBucketPrefix(bucket, path);
          } else {
            files.push(path);
          }
        }

        if (files.length > 0) {
          const { error: rmErr } = await db.storage.from(bucket).remove(files);
          if (rmErr) {
            console.error(
              `[tenant-purge] storage ${bucket} remove failed:`,
              rmErr.message,
            );
          } else {
            removed += files.length;
          }
        }

        if (listed.length < PAGE) break;
        offset += PAGE;
        // Hard safety cap — log loudly so we notice when an org has
        // genuinely huge bucket contents that should be batched
        // differently.
        if (offset >= 100_000) {
          console.warn(
            `[tenant-purge] hit 100k offset cap on ${bucket}/${prefix} — remaining files NOT purged.`,
          );
          break;
        }
      }
    } catch (err) {
      console.error(`[tenant-purge] storage ${bucket} exception:`, err);
    }
    return removed;
  }

  for (const bucket of buckets) {
    storageFilesRemoved += await purgeBucketPrefix(bucket, orgId);
  }

  // The Twilio number goes too. Nothing released it before: a deleted
  // workspace kept renting its line indefinitely.
  try {
    await releaseOrgNumber(orgId);
  } catch (err) {
    console.error(`[tenant-purge] number release failed for ${orgId}:`, err);
  }

  // Tombstone the org row itself. Keep the id to prevent reuse; blank the
  // identifying fields so no PII lingers on the tombstone.
  // A purge that failed must NOT be marked done. daoSHOP was tombstoned on
  // 2026-09-23 with all 135,343 of its rows still present: deleted_at hid it
  // from purgeExpiredOrgs AND from the admin tool, so the data ended up both
  // orphaned and invisible. Stop before the tombstone and let the caller retry.
  if (errors.length > 0) {
    console.error(
      `[tenant-purge] ${orgId} left UNMARKED — ${errors.length} table(s) failed`,
    );
    return {
      tables: tableCounts,
      storageFilesRemoved,
      authUsersDeleted: 0,
      errors,
    };
  }

  // stripe_customer_id is NOT a column on organizations — it lives on
  // subscriptions, which DELETE_ORDER already wipes. Naming it here made
  // PostgREST reject this whole statement with a 400, and because the error
  // was never read, the tombstone silently never happened: deleted_at stayed
  // null, so purgeExpiredOrgs re-selected the org and re-ran the entire purge
  // every night. Three orgs sat in that loop from 2026-06-29 to 2026-09-22,
  // emptied but never marked, their names and PII still on the row.
  const { error: tombErr } = await db
    .from("organizations")
    .update({
      deleted_at: new Date().toISOString(),
      name: "[deleted]",
      slug: `deleted-${orgId.slice(0, 8)}-${Date.now()}`,
      sender_email: null,
      sender_email_verified_at: null,
      sender_email_token: null,
      brand_color: null,
      logo_url: null,
      stripe_account_id: null,
    } as never)
    .eq("id", orgId);
  // This one is not best-effort. Without the tombstone the org is neither
  // deleted nor alive, and the cron will grind on it forever — so fail loudly.
  if (tombErr) {
    throw new Error(
      `[tenant-purge] tombstone failed for ${orgId}: ${tombErr.message}. Rows were deleted; the org row was NOT marked.`,
    );
  }

  // Right-to-erasure: remove auth identities whose LAST membership was in this
  // org. A person can belong to multiple orgs, so only delete those with no
  // remaining membership anywhere. Best-effort — a lingering auth row is not
  // worth failing the whole purge over.
  let authUsersDeleted = 0;
  for (const profileId of memberProfileIds) {
    try {
      const { count } = await db
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", profileId);
      if ((count ?? 0) > 0) continue; // still a member elsewhere — keep them
      const { error: authErr } = await db.auth.admin.deleteUser(profileId);
      if (authErr) {
        console.error(
          `[tenant-purge] auth user delete failed for ${profileId}:`,
          authErr.message,
        );
        continue;
      }
      authUsersDeleted++;
      // Best-effort profile-row removal in case the auth cascade doesn't reach it.
      await db.from("profiles").delete().eq("id" as never, profileId as never);
    } catch (err) {
      console.error(`[tenant-purge] auth cleanup error for ${profileId}:`, err);
    }
  }
  if (authUsersDeleted > 0) {
    console.log(
      `[tenant-purge] erased ${authUsersDeleted} orphaned auth identity(ies) for org ${orgId}`,
    );
  }

  return { tables: tableCounts, storageFilesRemoved, authUsersDeleted, errors };
}

/**
 * Find every org whose 30-day grace window has elapsed and purge them.
 * Returns the list of purged org ids + per-org counts for the cron log.
 * purgedOrgIds holds only the ones that finished; a purge that hit an error
 * leaves its company unmarked for the next run and is named in failedOrgIds.
 */
export async function purgeExpiredOrgs(): Promise<{
  purgedOrgIds: string[];
  failedOrgIds: string[];
  results: Record<string, Awaited<ReturnType<typeof purgeOrgData>>>;
}> {
  const db = createSupabaseAdminClient();
  const cutoff = new Date(
    Date.now() - DELETION_GRACE_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: due } = await db
    .from("organizations")
    .select("id")
    .is("deleted_at", null)
    .not("deletion_scheduled_at", "is", null)
    .lt("deletion_scheduled_at", cutoff);

  const orgIds = (due ?? []).map((r) => (r as { id: string }).id);
  const results: Record<string, Awaited<ReturnType<typeof purgeOrgData>>> = {};

  const purgedOrgIds: string[] = [];
  const failedOrgIds: string[] = [];
  for (const orgId of orgIds) {
    try {
      results[orgId] = await purgeOrgData(orgId);
      if (results[orgId].errors.length === 0) purgedOrgIds.push(orgId);
      else failedOrgIds.push(orgId);
    } catch (err) {
      console.error(`[tenant-purge] org ${orgId} failed:`, err);
      failedOrgIds.push(orgId);
    }
  }

  return { purgedOrgIds, failedOrgIds, results };
}
