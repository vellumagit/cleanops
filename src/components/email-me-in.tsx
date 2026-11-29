"use client";

import { useActionState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

export type EmailMeInState = { sentTo?: string; error?: string };

/**
 * "See all my cleans", on a page a client opened from a message (a visit, an
 * invoice). One press and the sign-in button is in their inbox: nothing to
 * type, no address to remember. Already signed in on this device, it is
 * simply a link.
 */
export function EmailMeIn({
  action,
  token,
  signedIn,
  label = "See all my cleans and invoices",
  className,
}: {
  action: (prev: EmailMeInState, formData: FormData) => Promise<EmailMeInState>;
  token: string;
  signedIn: boolean;
  label?: string;
  className?: string;
}) {
  const [state, send, sending] = useActionState(action, {});
  const look =
    "flex min-h-14 w-full items-center justify-center rounded-xl border border-border bg-card px-5 text-center text-lg font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-60";

  if (signedIn) {
    return (
      <div className={className}>
        <Link href="/client" className={look}>
          {label}
        </Link>
      </div>
    );
  }
  if (state.sentTo) {
    return (
      <div
        role="status"
        className={cn(
          "rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200",
          className,
        )}
      >
        <p className="text-lg font-semibold">Check your email.</p>
        <p className="mt-1">
          We sent a button to <strong className="[overflow-wrap:anywhere]">{state.sentTo}</strong>. Press{" "}
          <strong>Open my cleans</strong> in it and you&rsquo;re in. It can take a minute; look in your junk or spam
          folder too.
        </p>
      </div>
    );
  }
  return (
    <form action={send} className={className}>
      <input type="hidden" name="token" value={token} />
      {state.error && (
        <p
          role="alert"
          className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-base text-destructive"
        >
          {state.error}
        </p>
      )}
      <button type="submit" disabled={sending} className={look}>
        {sending ? "Sending…" : label}
      </button>
      <p className="mt-2 text-center text-sm text-muted-foreground">We&rsquo;ll email you a button. No password.</p>
    </form>
  );
}
