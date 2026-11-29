"use server";

import type { EmailMeInState } from "@/components/email-me-in";
import { emailClientIn } from "@/lib/email-me-in";
import { checkIpRateLimit } from "@/lib/rate-limit-helpers";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { enterFailClosed } from "@/lib/supabase/query-guard";

/**
 * "See all my cleans", pressed on an invoice. The invoice's own link says
 * whose it is; the sign-in link goes to that client's email and nowhere else.
 */
export async function invoiceEmailMeInAction(_prev: EmailMeInState, formData: FormData): Promise<EmailMeInState> {
  // A read that fails stops here; it is not taken for "no such invoice".
  enterFailClosed();
  const limit = await checkIpRateLimit("email-me-in", 10, 15 * 60_000);
  if (!limit.allowed) return { error: "That's a lot of tries. Wait a few minutes and try again." };

  const token = String(formData.get("token") ?? "");
  const gone = { error: "This link has stopped working. Use the newest invoice you were sent." };
  if (token.length < 8 || token.length > 200) return gone;
  const { data } = (await createSupabaseAdminClient()
    .from("invoices")
    .select("client_id, status, public_token_expires_at" as never)
    .eq("public_token", token)
    .maybeSingle()) as unknown as {
    data: { client_id: string | null; status: string; public_token_expires_at: string | null } | null;
  };
  if (!data?.client_id || data.status === "draft") return gone;
  if (data.public_token_expires_at && new Date(data.public_token_expires_at) < new Date()) return gone;
  return emailClientIn(data.client_id);
}
