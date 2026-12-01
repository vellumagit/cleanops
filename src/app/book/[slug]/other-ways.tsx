"use client";

import { useState } from "react";
import Link from "next/link";

/**
 * Under "Book a clean" on a page that takes bookings: the two other things
 * a visitor can do, as two smaller buttons. "Request a date" opens the
 * request form right there; it isn't on the page until asked for, so the
 * page leads with booking and stays short (Brian, 2026-12-01).
 *
 * A page that only takes requests doesn't use this: its form is the page.
 */
export function OtherWays({ embed, children }: { embed: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const small =
    "flex min-h-14 items-center justify-center rounded-xl border border-border bg-card px-5 text-lg font-semibold transition-colors hover:bg-muted";
  return (
    <>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="ask"
          onClick={() => setOpen((o) => !o)}
          className={`${small} ${open ? "bg-muted" : ""}`}
        >
          Request a date
        </button>
        <Link href="/client/login" {...(embed ? { target: "_blank", rel: "noopener" } : {})} className={small}>
          See my cleans
        </Link>
      </div>
      <p className="mt-2 text-sm text-muted-foreground">
        Can&rsquo;t see a time that suits? Request a date. Already a client? &ldquo;See my cleans&rdquo; shows your visits
        and invoices.
      </p>
      {open && children}
    </>
  );
}
