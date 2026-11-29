import type { ReactNode } from "react";
import { ClientPreview, SignInShell } from "@/components/sign-in-shell";

/**
 * The frame for the pages a client sees before they are in: sign-in, the
 * emailed link's landing, the invite. One job per page and one main button,
 * with type and buttons sized for a phone held in one hand, by someone who
 * may not use a computer much (docs/online-booking-roadmap.md, "Rules for
 * the screens").
 */
export function ClientDoor({
  title,
  lede,
  signIn = false,
  children,
}: {
  title: string;
  lede?: ReactNode;
  /** The sign-in page itself: the client/team switch, and a look inside. */
  signIn?: boolean;
  children: ReactNode;
}) {
  return (
    <SignInShell
      here={signIn ? "client" : undefined}
      title={title}
      lede={lede}
      aside={signIn ? <ClientPreview /> : undefined}
    >
      {children}
    </SignInShell>
  );
}

/** The one main button on a door page. */
export function DoorButton({ children, disabled }: { children: ReactNode; disabled?: boolean }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="flex min-h-14 w-full items-center justify-center rounded-full bg-primary px-6 text-lg font-semibold text-primary-foreground shadow-sm transition-all hover:bg-primary/90 active:scale-[0.99] disabled:opacity-60"
    >
      {children}
    </button>
  );
}

/** A plain coloured note: amber for "something to know", green for "done". */
export function DoorNote({ tone = "amber", children }: { tone?: "amber" | "green"; children: ReactNode }) {
  return (
    <div
      role="status"
      className={
        tone === "green"
          ? "rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-base text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200"
          : "rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-base text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200"
      }
    >
      {children}
    </div>
  );
}
