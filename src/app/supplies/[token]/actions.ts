"use server";

import { revalidatePath } from "next/cache";
import { checkIpRateLimit } from "@/lib/rate-limit-helpers";
import { enterFailClosed } from "@/lib/supabase/query-guard";
import { answerStockInvite, stopStockAlerts } from "@/lib/stock-alerts";

/**
 * What a person outside the company can do from their supply-alert link,
 * with no sign-in: say yes and choose email or text, switch between them,
 * stop, and turn it back on. Holding the link is the permission; the link is
 * signed by the server, so it can't be made from anything in the database.
 */
export type SuppliesState = { ok?: string; error?: string };

async function allowed(): Promise<string | null> {
  // A read that fails stops here; it is not taken for "no such link".
  enterFailClosed();
  const limit = await checkIpRateLimit("supplies-link-act", 20, 10 * 60_000);
  return limit.allowed ? null : "That's a lot of tries. Wait a few minutes and try again.";
}

export async function suppliesAnswerAction(_prev: SuppliesState, formData: FormData): Promise<SuppliesState> {
  const blocked = await allowed();
  if (blocked) return { error: blocked };
  const token = String(formData.get("token") ?? "");
  const channel = String(formData.get("channel") ?? "");
  const res = await answerStockInvite(token, {
    channel,
    email: String(formData.get("email") ?? ""),
    phone: String(formData.get("phone") ?? ""),
  });
  if (!res.ok) return { error: res.error };
  revalidatePath(`/supplies/${token}`);
  return { ok: channel === "sms" ? "Done. You'll get a text when something runs low." : "Done. You'll get an email when something runs low." };
}

export async function suppliesStopAction(_prev: SuppliesState, formData: FormData): Promise<SuppliesState> {
  const blocked = await allowed();
  if (blocked) return { error: blocked };
  const token = String(formData.get("token") ?? "");
  const res = await stopStockAlerts(token);
  if (!res.ok) return { error: res.error };
  revalidatePath(`/supplies/${token}`);
  return { ok: "Stopped. You won't get any more of these messages." };
}
