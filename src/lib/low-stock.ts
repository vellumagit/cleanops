import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { notify } from "@/lib/notify";

/**
 * An item has just dropped to its low-stock level (or was saved already at
 * it): give whoever looks after it a task and tell them. The office is told
 * about low stock by the database itself (the "Low stock: ..." notice), so
 * with nobody assigned there is nothing more to do. One open task per item and person:
 * saving the item again while that task is still open adds nothing.
 * Best-effort; a failure here never fails the save.
 */
export async function raiseLowStock(input: {
  organizationId: string;
  actorId: string;
  name: string;
  quantity: number;
  threshold: number;
  assignedTo: string | null | undefined;
}): Promise<void> {
  try {
    const admin = createSupabaseAdminClient();
    const title = `Restock: ${input.name}`;
    const body = `${input.name} is down to ${input.quantity} (low-stock level ${input.threshold}).`;
    if (!input.assignedTo) return;
    const { data: who } = (await admin
      .from("memberships")
      .select("role")
      .eq("id", input.assignedTo)
      .eq("organization_id", input.organizationId)
      .maybeSingle()) as unknown as { data: { role: string } | null };
    if (!who) return;
    const { data: open } = (await admin
      .from("tasks")
      .select("id")
      .eq("organization_id", input.organizationId)
      .eq("assigned_to", input.assignedTo)
      .eq("title", title)
      .is("completed_at", null)
      .limit(1)) as unknown as { data: Array<{ id: string }> | null };
    if (open?.length) return;
    const { error } = await admin.from("tasks").insert({
      organization_id: input.organizationId,
      created_by: input.actorId,
      assigned_to: input.assignedTo,
      title,
      notes: body,
    });
    if (error) throw new Error(error.message);
    await notify({
      organizationId: input.organizationId,
      audience: "membership",
      membershipId: input.assignedTo,
      title: "Low stock: a task for you",
      body,
      href: who.role === "employee" ? "/field/tasks" : "/app/tasks",
    });
  } catch (err) {
    console.error("[inventory] low-stock task failed:", err);
  }
}
