"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { friendlyAuthError } from "@/lib/auth-errors";
import { MailOpen } from "lucide-react";
import { DoorButton, DoorNote } from "../door";
import { requestClientSignInAction, type SignInLinkState } from "./actions";

const empty: SignInLinkState = {};

const field = "h-14 rounded-2xl bg-card px-4 text-lg shadow-xs";
const quietButton =
  "flex min-h-12 w-full items-center justify-center rounded-full border border-border bg-card px-4 text-base font-semibold transition-colors hover:bg-muted disabled:opacity-60";

/** Where this address's mail lives on the web, when we can tell. One less thing to find. */
function inboxFor(email: string): { name: string; href: string } | null {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  if (domain === "gmail.com" || domain === "googlemail.com") return { name: "Gmail", href: "https://mail.google.com/" };
  if (/^(outlook|hotmail|live|msn)\./.test(domain)) return { name: "Outlook", href: "https://outlook.live.com/mail/" };
  if (/^(yahoo|ymail|rocketmail)\./.test(domain)) return { name: "Yahoo Mail", href: "https://mail.yahoo.com/" };
  if (/^(icloud|me|mac)\.com$/.test(domain)) return { name: "iCloud Mail", href: "https://www.icloud.com/mail" };
  return null;
}

/**
 * Client sign-in: an email address and one button.
 *
 * A cleaning client opens this a handful of times a year, which is exactly
 * how often nobody remembers a password. So there isn't one to remember:
 * they type their email, we send a button, they press it. Since 2026-11-22
 * that works for anyone on a company's books, with no invite first
 * (lib/client-sign-in.ts).
 *
 * A password still works for the few who set one before then. It sits
 * behind a small link, out of the way of everyone else.
 */
export function ClientLoginForm({ next }: { next?: string | null }) {
  const router = useRouter();
  const dest = next ?? "/client";
  const [state, sendLink, sending] = useActionState(requestClientSignInAction, empty);
  const [email, setEmail] = useState("");
  // "Use a different email" puts the form back without a round trip.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  const [withPassword, setWithPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [pwError, setPwError] = useState<string | null>(null);
  const [resetSent, setResetSent] = useState(false);
  const [pending, startTransition] = useTransition();

  function signIn(e: React.FormEvent) {
    e.preventDefault();
    setPwError(null);
    startTransition(async () => {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      if (error) {
        setPwError(
          /invalid login credentials/i.test(error.message) || error.code === "invalid_credentials"
            ? "That email and password don't match. It's easier to have a link emailed to you: go back and press Email me a link."
            : friendlyAuthError(error, "sign-in"),
        );
        return;
      }
      router.push(dest);
      router.refresh();
    });
  }

  function sendReset() {
    setPwError(null);
    startTransition(async () => {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
        redirectTo: `${window.location.origin}/auth/callback?next=/client/reset`,
      });
      // Only a rate limit is worth saying; anything else would tell a
      // stranger something about this address.
      if (error && /rate limit/i.test(error.message)) {
        setPwError(friendlyAuthError(error, "magic-link"));
        return;
      }
      setResetSent(true);
    });
  }

  if (state.sentTo && state.sentTo !== dismissedFor) {
    const inbox = inboxFor(state.sentTo);
    return (
      <div data-sent className="space-y-5">
        <div className="rounded-3xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-100">
          <MailOpen className="h-7 w-7 text-emerald-600 dark:text-emerald-400" aria-hidden />
          <p className="mt-3 text-xl font-bold tracking-tight">Check your email.</p>
          <p className="mt-1.5 text-base leading-relaxed">
            If <span className="font-semibold [overflow-wrap:anywhere]">{state.sentTo}</span> is the address your
            cleaner has for you, a message is on its way. Open it and press <strong>Open my cleans</strong>.
          </p>
        </div>
        {inbox && (
          <a
            href={inbox.href}
            target="_blank"
            rel="noopener noreferrer"
            className="flex min-h-14 w-full items-center justify-center rounded-full bg-primary px-6 text-lg font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90 active:scale-[0.99]"
          >
            Open {inbox.name}
          </a>
        )}
        <div>
          <p className="text-base font-semibold">Nothing after a couple of minutes?</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-base text-muted-foreground">
            <li>Look in your junk or spam folder.</li>
            <li>Is it the same email your cleaner sends your bills to? If not, use that one.</li>
            <li>Still nothing? Call your cleaner and ask which email they have for you.</li>
          </ul>
        </div>
        {state.error && (
          <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-base text-destructive">
            {state.error}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <form action={sendLink}>
            <input type="hidden" name="email" value={state.sentTo} />
            <button type="submit" disabled={sending} className={quietButton}>
              {sending ? "Sending…" : "Send it again"}
            </button>
          </form>
          <button type="button" className={quietButton} onClick={() => setDismissedFor(state.sentTo ?? null)}>
            Use a different email
          </button>
        </div>
      </div>
    );
  }

  if (withPassword) {
    return (
      <form onSubmit={signIn} className="space-y-4">
        {pwError && (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-base text-destructive">
            {pwError}
          </div>
        )}
        {resetSent && (
          <DoorNote tone="green">If that address has a password, a message to set a new one is on its way.</DoorNote>
        )}
        <label className="block">
          <span className="mb-2 block text-base font-semibold">Your email</span>
          <Input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required className={field} />
        </label>
        <label className="block">
          <span className="mb-2 block text-base font-semibold">Password</span>
          <PasswordInput id="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required className={field} />
        </label>
        <DoorButton disabled={pending}>{pending ? "Signing in…" : "Sign in"}</DoorButton>
        <div className="flex flex-col items-start gap-3 pt-1 text-base">
          <button type="button" className="font-medium underline underline-offset-4" onClick={() => setWithPassword(false)}>
            Email me a link instead
          </button>
          <button
            type="button"
            className="text-muted-foreground underline underline-offset-4 disabled:opacity-50"
            onClick={sendReset}
            disabled={pending || !email.trim()}
          >
            I forgot my password
          </button>
        </div>
      </form>
    );
  }

  return (
    <form action={sendLink} className="space-y-4">
      {state.error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-base text-destructive">
          {state.error}
        </div>
      )}
      <label className="block">
        <span className="mb-2 block text-base font-semibold">Your email</span>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          className={field}
        />
      </label>
      <DoorButton disabled={sending}>{sending ? "Sending…" : "Email me a link"}</DoorButton>
      <p className="text-center text-base text-muted-foreground">
        Use the email your cleaner sends your bills to.
      </p>
      <p className="pt-2 text-center">
        <button
          type="button"
          className="min-h-10 px-3 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
          onClick={() => setWithPassword(true)}
        >
          I have a password
        </button>
      </p>
    </form>
  );
}
