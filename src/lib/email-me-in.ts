import "server-only";

import type { EmailMeInState } from "@/components/email-me-in";
import { sendClientSignInLinkTo } from "@/lib/client-sign-in";

/** The result of sending a client their sign-in link, in words for the page they pressed it on. */
export async function emailClientIn(clientId: string): Promise<EmailMeInState> {
  try {
    const res = await sendClientSignInLinkTo(clientId);
    if ("sentTo" in res) return { sentTo: res.sentTo };
    if (res.error === "wait") {
      return {
        error: "We've sent a few already. Use the newest one in your inbox, or wait a few minutes and try again.",
      };
    }
    if (res.error === "no-email") {
      return { error: "There's no email on file for you yet. Call and ask them to add one, then try again." };
    }
  } catch (err) {
    console.error("[email-me-in] could not send the link:", err);
  }
  return { error: "That didn't send. Wait a minute and try again." };
}
