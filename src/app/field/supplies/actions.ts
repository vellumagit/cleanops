"use server";

import { revalidatePath } from "next/cache";
import { getActionContext } from "@/lib/actions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { orgFeatureOn } from "@/lib/org-feature";
import { raiseLowStock } from "@/lib/low-stock";
import { alertWatchersIfJustLow, justWentLow } from "@/lib/stock-alerts";

/**
 * The cleaner's Supplies screen: change a count, or say an item is running
 * low. Only when the company has turned on "Cleaners can update supplies".
 *
 * Row-level security lets a cleaner read inventory but not change it, and
 * that stays: the write here is made as the server, after checking the
 * person, the company and the switch, and it changes the COUNT and nothing
 * else (never the name, the low-stock level or who looks after it). Every
 * change is written to the item's history with who made it.
 *
 * A count that crosses to low does what the office's own save does: the
 * office notice (the database's), a task for whoever looks after the item,
 * and a message to anyone outside the company who asked to hear.
 */
export type SupplyState = { ok: true; quantity: number; low: boolean; said: string } | { ok: false; error: string };

const MAX_COUNT = 100_000;

type Item = { id: string; name: string; quantity: number; reorder_threshold: number; assigned_to: string | null };

async function change(itemId: string, next: (item: Item) => number | { error: string }, reason: string): Promise<SupplyState> {
  const { membership } = await getActionContext();
  const orgId = membership.organization_id;
  if (!(await orgFeatureOn(orgId, "cleaners_update_supplies"))) {
    return { ok: false, error: "Your company hasn't turned on supplies in this app. Tell the office instead." };
  }

  const admin = createSupabaseAdminClient();
  const { data: item } = (await admin
    .from("inventory_items")
    .select("id, name, quantity, reorder_threshold, assigned_to")
    .eq("id", itemId)
    .eq("organization_id", orgId)
    .maybeSingle()) as unknown as { data: Item | null };
  if (!item) return { ok: false, error: "That item is gone. Pull down to refresh." };

  const wanted = next(item);
  if (typeof wanted !== "number") return { ok: false, error: wanted.error };
  if (!Number.isInteger(wanted) || wanted < 0 || wanted > MAX_COUNT) {
    return { ok: false, error: "Type a whole number, zero or more." };
  }
  const low = wanted <= item.reorder_threshold;
  if (wanted === item.quantity) return { ok: true, quantity: wanted, low, said: "No change." };

  // Only if the count is still what this person saw: two cleaners pressing
  // minus at once must take off two, not one, so the second is told to look
  // again instead of silently writing over the first.
  const { data: saved, error } = (await admin
    .from("inventory_items")
    .update({ quantity: wanted })
    .eq("id", item.id)
    .eq("organization_id", orgId)
    .eq("quantity", item.quantity)
    .select("id")) as unknown as { data: Array<{ id: string }> | null; error: { message: string } | null };
  if (error) return { ok: false, error: "That wasn't saved. Try again." };
  if (!saved?.length) return { ok: false, error: "Someone else just changed this count. Check the number and try again." };

  const { error: logErr } = await admin.from("inventory_log").insert({
    organization_id: orgId,
    item_id: item.id,
    delta: wanted - item.quantity,
    reason,
    actor_id: membership.id,
  });
  if (logErr) console.error("[supplies] history not written:", logErr.message);

  const before = { quantity: item.quantity, reorder_threshold: item.reorder_threshold };
  const after = { quantity: wanted, reorder_threshold: item.reorder_threshold };
  if (justWentLow(before, after)) {
    await raiseLowStock({
      organizationId: orgId,
      actorId: membership.id,
      name: item.name,
      quantity: wanted,
      threshold: item.reorder_threshold,
      assignedTo: item.assigned_to,
    });
  }
  await alertWatchersIfJustLow({ organizationId: orgId, itemId: item.id, itemName: item.name, before, after });

  revalidatePath("/field/supplies");
  revalidatePath("/app/inventory");
  return { ok: true, quantity: wanted, low, said: low && !(item.quantity <= item.reorder_threshold) ? "Saved. The office has been told it's low." : "Saved." };
}

/** Set the count to what the cleaner counted. `seen` is the count on their screen. */
export async function setSupplyCountAction(itemId: string, seen: number, quantity: number): Promise<SupplyState> {
  return change(
    itemId,
    (item) => (item.quantity === seen ? quantity : { error: "Someone else just changed this count. Check the number and try again." }),
    "Counted on site",
  );
}

/**
 * "Running low": bring the count down to the item's low-stock level, which
 * is what sets the alerts off. Only for items that have a level; an item
 * with none has nothing to cross.
 */
export async function markSupplyLowAction(itemId: string): Promise<SupplyState> {
  return change(
    itemId,
    (item) => {
      if (item.reorder_threshold <= 0) return { error: "This item has no low-stock level set. Change the count instead, or tell the office." };
      return Math.min(item.quantity, item.reorder_threshold);
    },
    "Marked running low on site",
  );
}
