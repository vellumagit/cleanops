"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  addWatcherAction,
  removeWatcherAction,
  resendWatcherInviteAction,
  type WatcherState,
} from "../../watcher-actions";

export type WatcherRow = {
  contact_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  status: "invited" | "active" | "stopped";
  channel: "email" | "sms" | null;
  /** Already formatted in the company's time zone, or null. */
  invited_label: string | null;
  last_alert_label: string | null;
};

const empty: WatcherState = {};

const STATE: Record<WatcherRow["status"], { label: string; tone: string }> = {
  invited: { label: "Asked, no answer yet", tone: "bg-amber-500/15 text-amber-800 dark:text-amber-200" },
  active: { label: "Getting alerts", tone: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-200" },
  stopped: { label: "Stopped by them", tone: "bg-muted text-muted-foreground" },
};

/**
 * Inventory item → "Also tell someone outside the company". The office picks
 * who is asked; the person's answer is theirs (lib/stock-alerts.ts), so
 * there is no switch here to turn someone on.
 */
export function WatchersCard({
  itemId,
  watchers,
  clients,
}: {
  itemId: string;
  watchers: WatcherRow[];
  clients: Array<{ id: string; name: string }>;
}) {
  const [mode, setMode] = useState<"client" | "typed">(clients.length ? "client" : "typed");
  const [added, add, adding] = useActionState<WatcherState, FormData>(addWatcherAction.bind(null, itemId), empty);
  const [removed, remove, removing] = useActionState<WatcherState, FormData>(removeWatcherAction.bind(null, itemId), empty);
  const [resent, resend, resending] = useActionState<WatcherState, FormData>(resendWatcherInviteAction.bind(null, itemId), empty);

  const said = [added, removed, resent].find((s) => s.ok)?.ok;
  const error = [added, removed, resent].find((s) => s.error)?.error;

  return (
    <div className="rounded-lg border border-border bg-card p-6" data-watchers>
      <h2 className="text-sm font-semibold">Also tell someone outside the company</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        A client or host who wants to know when this runs low, so they can send more. They are asked once, choose email or
        text themselves, and can stop at any time. They are told when the count drops to the low-stock level above, and see
        nothing else in your inventory.
      </p>

      {watchers.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-md border border-border">
          {watchers.map((w) => (
            <li key={w.contact_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-watcher={w.status}>
              <div className="min-w-0 flex-1 basis-48">
                <p className="truncate text-sm font-medium">{w.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {w.status === "active"
                    ? w.channel === "sms"
                      ? `By text to ${w.phone}`
                      : `By email to ${w.email}`
                    : [w.email, w.phone].filter(Boolean).join(" · ")}
                  {w.status === "invited" && w.invited_label ? ` · asked ${w.invited_label}` : ""}
                  {w.last_alert_label ? ` · last told ${w.last_alert_label}` : ""}
                </p>
              </div>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${STATE[w.status].tone}`}>
                {STATE[w.status].label}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {w.status === "invited" && (
                  <form action={resend}>
                    <input type="hidden" name="contact_id" value={w.contact_id} />
                    <Button type="submit" variant="outline" size="sm" disabled={resending}>
                      Ask again
                    </Button>
                  </form>
                )}
                <form action={remove}>
                  <input type="hidden" name="contact_id" value={w.contact_id} />
                  <Button type="submit" variant="ghost" size="sm" disabled={removing}>
                    Remove
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      )}

      {said && (
        <p role="status" className="mt-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200">
          {said}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200">
          {error}
        </p>
      )}

      <form action={add} className="mt-4 space-y-3">
        {clients.length > 0 && (
          <div className="flex gap-1.5 text-xs">
            {(
              [
                ["client", "One of your clients"],
                ["typed", "Someone else"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setMode(value)}
                aria-pressed={mode === value}
                className={`rounded-md border px-3 py-1.5 transition-colors ${
                  mode === value ? "border-foreground bg-muted font-medium text-foreground" : "border-border text-muted-foreground hover:bg-muted/50"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {mode === "client" ? (
          <select
            name="client_id"
            required
            defaultValue=""
            aria-label="Client"
            className="block h-9 w-full max-w-sm rounded-md border border-input bg-background px-3 text-sm"
          >
            <option value="" disabled>
              Choose a client…
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            <Input name="name" aria-label="Name" placeholder="Name" required maxLength={200} />
            <Input name="email" type="email" aria-label="Email" placeholder="Email" />
            <Input name="phone" type="tel" aria-label="Mobile number" placeholder="Mobile (if no email)" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" size="sm" disabled={adding}>
            {adding ? "Asking…" : "Add and ask them"}
          </Button>
          <p className="text-[11px] text-muted-foreground">
            They get one message asking if they want these. By email when there is one; by a single text otherwise.
          </p>
        </div>
      </form>
    </div>
  );
}
