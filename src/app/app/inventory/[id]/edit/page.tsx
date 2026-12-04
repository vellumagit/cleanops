import { notFound } from "next/navigation";
import { requireMembership } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { PageShell } from "@/components/page-shell";
import { InventoryForm } from "../../inventory-form";
import { fetchInventoryFormOptions } from "../../options";
import { DeleteInventoryForm } from "./delete-form";
import { WatchersCard, type WatcherRow } from "./watchers-card";
import { getOrgTimezone } from "@/lib/org-timezone";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Edit inventory item" };

export default async function EditInventoryPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const membership = await requireMembership(["owner", "admin", "manager"]);
  const { id } = await params;
  const supabase = await createSupabaseServerClient();

  const { data: item, error } = await supabase
    .from("inventory_items")
    .select(
      "id, name, category, quantity, reorder_threshold, assigned_to, notes",
    )
    .eq("id", id)
    .maybeSingle();

  if (error) throw error;
  if (!item) notFound();

  const { members } = await fetchInventoryFormOptions();

  // Who outside the company hears about this item, and the clients who
  // could be added. Read as the signed-in person: the office can read both.
  const [tz, watcherRes, clientRes] = await Promise.all([
    getOrgTimezone(membership.organization_id),
    supabase
      .from("inventory_item_watchers" as never)
      .select("last_alert_at, contact:stock_contacts ( id, name, email, phone, status, channel, invited_at )")
      .eq("item_id" as never, item.id as never)
      .order("created_at" as never) as unknown as Promise<{
      data: Array<{
        last_alert_at: string | null;
        contact: {
          id: string;
          name: string;
          email: string | null;
          phone: string | null;
          status: WatcherRow["status"];
          channel: WatcherRow["channel"];
          invited_at: string | null;
        } | null;
      }> | null;
    }>,
    supabase.from("clients").select("id, name").is("archived_at", null).order("name").limit(1000),
  ]);
  const watchers: WatcherRow[] = (watcherRes.data ?? [])
    .filter((r) => r.contact)
    .map((r) => ({
      contact_id: r.contact!.id,
      name: r.contact!.name,
      email: r.contact!.email,
      phone: r.contact!.phone,
      status: r.contact!.status,
      channel: r.contact!.channel,
      invited_label: r.contact!.invited_at ? formatDateTime(r.contact!.invited_at, tz) : null,
      last_alert_label: r.last_alert_at ? formatDateTime(r.last_alert_at, tz) : null,
    }));

  return (
    <PageShell title="Edit inventory item">
      <div className="max-w-2xl space-y-6">
        <div className="rounded-lg border border-border bg-card p-6">
          <InventoryForm
            mode="edit"
            id={item.id}
            members={members}
            defaults={{
              name: item.name,
              category: item.category,
              quantity: String(item.quantity),
              reorder_threshold: String(item.reorder_threshold),
              assigned_to: item.assigned_to,
              notes: item.notes,
            }}
          />
        </div>
        <WatchersCard itemId={item.id} watchers={watchers} clients={clientRes.data ?? []} />
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-6">
          <h2 className="text-sm font-semibold text-destructive">Danger zone</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Deleting will remove this item and its history.
          </p>
          <div className="mt-4">
            <DeleteInventoryForm id={item.id} />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
