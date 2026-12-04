import "server-only";

import { createSupabaseServerClient } from "@/lib/supabase/server";
import { memberDisplayName } from "@/lib/member-display";
import { formatDateTime } from "@/lib/format";

export type JobPhoto = {
  id: string;
  booking_id: string;
  storage_path: string;
  signed_url: string;
  kind: "before" | "after" | "other";
  caption: string | null;
  uploaded_by: string | null;
  uploaded_by_name: string | null;
  created_at: string;
  /** created_at in the company's time zone, e.g. "Dec 3, 2026 · 2:14 PM". */
  added_label: string;
};

/**
 * Fetch all photos for a booking along with short-lived signed URLs so
 * they can be rendered directly. 1-hour TTL is plenty for a page render.
 *
 * RLS on job_photos already scopes to the caller's org; we don't need an
 * extra .eq("organization_id", …) here.
 */
export async function fetchJobPhotos(bookingId: string, tz: string): Promise<JobPhoto[]> {
  const supabase = await createSupabaseServerClient();

  const { data, error } = (await supabase
    .from("job_photos" as never)
    .select(
      `
        id,
        booking_id,
        storage_path,
        kind,
        caption,
        uploaded_by,
        created_at,
        uploader:memberships!job_photos_uploaded_by_fkey (
          display_name,
          profile:profiles ( full_name )
        )
      `,
    )
    .eq("booking_id" as never, bookingId as never)
    .order("created_at" as never, { ascending: true } as never)) as unknown as {
    data: Array<{
      id: string;
      booking_id: string;
      storage_path: string;
      kind: "before" | "after" | "other";
      caption: string | null;
      uploaded_by: string | null;
      created_at: string;
      uploader: {
        display_name: string | null;
        profile: { full_name: string } | null;
      } | null;
    }> | null;
    error: { message: string } | null;
  };

  if (error) {
    console.error("[job-photos] fetch failed:", error.message);
    return [];
  }
  if (!data || data.length === 0) return [];

  // Batch-sign all URLs in one call.
  const paths = data.map((p) => p.storage_path);
  const { data: signed, error: signErr } = await supabase.storage
    .from("job-photos")
    .createSignedUrls(paths, 60 * 60); // 1 hour

  if (signErr) {
    console.error("[job-photos] sign batch failed:", signErr.message);
    return [];
  }

  const urlByPath = new Map<string, string>();
  for (const s of signed ?? []) {
    if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
  }

  return data.map((p) => ({
    id: p.id,
    booking_id: p.booking_id,
    storage_path: p.storage_path,
    signed_url: urlByPath.get(p.storage_path) ?? "",
    kind: p.kind,
    caption: p.caption,
    uploaded_by: p.uploaded_by,
    uploaded_by_name: p.uploader ? memberDisplayName(p.uploader) : null,
    created_at: p.created_at,
    added_label: formatDateTime(p.created_at, tz),
  }));
}

export type ClientVisitPhoto = {
  id: string;
  signed_url: string;
  kind: "before" | "after" | "other";
  /** When the photo reached Sollos: the server's clock, not the phone's. */
  created_at: string;
};

/**
 * The photos the crew added to a visit, for the CLIENT whose visit it is.
 *
 * Off unless the company turned on "Clients can see job photos"
 * (automation_settings.client_job_photos): photos were staff-only until
 * 2026-12-03, and a company that never agreed to show them keeps it that way.
 *
 * Read past row-level security, because a client has no read on job_photos
 * or the bucket, so this function is the fence: it answers only for a
 * booking that belongs to this client in this company, and hands back
 * nothing that identifies who took the photo.
 */
export async function fetchClientVisitPhotos(args: {
  bookingId: string;
  clientId: string;
  organizationId: string;
}): Promise<ClientVisitPhoto[]> {
  const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
  const { resolveAutomationEnabled } = await import("@/lib/automation-defaults");
  const admin = createSupabaseAdminClient();

  const [{ data: org }, { data: booking }] = (await Promise.all([
    admin.from("organizations").select("automation_settings").eq("id", args.organizationId).maybeSingle(),
    admin
      .from("bookings")
      .select("id")
      .eq("id", args.bookingId)
      .eq("client_id", args.clientId)
      .eq("organization_id", args.organizationId)
      .maybeSingle(),
  ])) as unknown as [
    { data: { automation_settings: Record<string, { enabled?: boolean } | undefined> | null } | null },
    { data: { id: string } | null },
  ];
  if (!booking) return [];
  if (!resolveAutomationEnabled(org?.automation_settings ?? null, "client_job_photos")) return [];

  const { data, error } = (await admin
    .from("job_photos" as never)
    .select("id, storage_path, kind, created_at")
    .eq("booking_id" as never, booking.id as never)
    .eq("organization_id" as never, args.organizationId as never)
    .order("created_at" as never, { ascending: true } as never)) as unknown as {
    data: Array<{ id: string; storage_path: string; kind: "before" | "after" | "other"; created_at: string }> | null;
    error: { message: string } | null;
  };
  if (error) {
    console.error("[job-photos] client fetch failed:", error.message);
    return [];
  }
  if (!data?.length) return [];

  const { data: signed, error: signErr } = await admin.storage
    .from("job-photos")
    .createSignedUrls(
      data.map((p) => p.storage_path),
      60 * 60,
    );
  if (signErr) {
    console.error("[job-photos] client sign failed:", signErr.message);
    return [];
  }
  const urlByPath = new Map<string, string>();
  for (const s of signed ?? []) {
    if (s.path && s.signedUrl) urlByPath.set(s.path, s.signedUrl);
  }

  // A photo whose link couldn't be made is left out, not shown broken.
  return data
    .map((p) => ({ id: p.id, signed_url: urlByPath.get(p.storage_path) ?? "", kind: p.kind, created_at: p.created_at }))
    .filter((p) => p.signed_url);
}

/**
 * Whether this company prints the date and time onto job photos as they are
 * added (automation_settings.stamp_job_photos). Its own setting only: it
 * doesn't answer to the automations master switch. On doubt, no stamp: a
 * stamp can't be taken back off a photo.
 */
export async function orgStampsJobPhotos(organizationId: string): Promise<boolean> {
  const { resolveAutomationEnabled } = await import("@/lib/automation-defaults");
  const { prefetchedOrgSettings } = await import("@/lib/org-prefetch");
  const primed = prefetchedOrgSettings(organizationId);
  if (primed && primed.automation_settings !== undefined) {
    return resolveAutomationEnabled(primed.automation_settings ?? null, "stamp_job_photos");
  }
  try {
    const { createSupabaseAdminClient } = await import("@/lib/supabase/admin");
    const { data } = (await createSupabaseAdminClient()
      .from("organizations")
      .select("automation_settings")
      .eq("id", organizationId)
      .maybeSingle()) as unknown as {
      data: { automation_settings: Record<string, { enabled?: boolean } | undefined> | null } | null;
    };
    return resolveAutomationEnabled(data?.automation_settings ?? null, "stamp_job_photos");
  } catch {
    return false;
  }
}
