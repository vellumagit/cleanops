import { notFound } from "next/navigation";
import { requireMembership } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { orgFeatureOn } from "@/lib/org-feature";
import { FieldHeader } from "@/components/field-shell";
import { SuppliesList, type SupplyItem } from "./supplies-list";

export const metadata = { title: "Supplies" };

/**
 * Supplies, for the people who are standing next to them. Until this page a
 * cleaner who saw the last roll of toilet paper had to text the office, and
 * the office had to remember to change a number. Here the cleaner changes
 * it, and everything that hangs off a low count happens by itself.
 *
 * Only when the company turned on "Cleaners can update supplies" (Settings →
 * How the team works); otherwise there is no such page.
 */
export default async function FieldSuppliesPage() {
  const membership = await requireMembership();
  if (!(await orgFeatureOn(membership.organization_id, "cleaners_update_supplies"))) notFound();

  const supabase = await createSupabaseServerClient();
  const { data, error } = (await supabase
    .from("inventory_items")
    .select("id, name, quantity, reorder_threshold")
    .eq("organization_id", membership.organization_id)
    .order("name")
    .limit(1000)) as unknown as { data: SupplyItem[] | null; error: { message: string } | null };
  if (error) throw new Error(error.message);

  return (
    <>
      <FieldHeader title="Supplies" description="Change a count, or press Running low and the office is told." />
      <SuppliesList items={data ?? []} />
    </>
  );
}
