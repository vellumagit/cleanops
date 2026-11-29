"use client";

import { useActionState, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { changeJobNoteAction, removeJobNoteAction, type ClientJobActionState } from "./actions";

export type SaidItem = {
  id: string;
  /** "Note", "Asked to move", "You moved it", "Skip request". */
  label: string;
  date: string;
  words: string | null;
  badge: { text: string; tone: "done" | "waiting" } | null;
  /** Their own note, and the visit hasn't started: it can still be changed. */
  canChange: boolean;
};

/** What the client has said about this visit, newest first. Their own notes can be put right. */
export function SaidList({ bookingId, items }: { bookingId: string; items: SaidItem[] }) {
  return (
    <ul className="mt-3 divide-y divide-border">
      {items.map((item) => (
        <li key={item.id} className="py-3 first:pt-0 last:pb-0">
          <Said bookingId={bookingId} item={item} />
        </li>
      ))}
    </ul>
  );
}

function Said({ bookingId, item }: { bookingId: string; item: SaidItem }) {
  const router = useRouter();
  const [mode, setMode] = useState<"read" | "change" | "remove">("read");
  const done = (res: ClientJobActionState) => {
    if (res.ok) {
      setMode("read");
      router.refresh();
    }
    return res;
  };
  const [changed, change, changing] = useActionState<ClientJobActionState, FormData>(
    async (prev, formData) => done(await changeJobNoteAction(prev, formData)),
    {},
  );
  const [removed, remove, removing] = useActionState<ClientJobActionState, FormData>(
    async (prev, formData) => done(await removeJobNoteAction(prev, formData)),
    {},
  );

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
        <span className="font-semibold text-foreground">{item.label}</span>
        <span>{item.date}</span>
        {item.badge && (
          <span
            className={
              item.badge.tone === "done"
                ? "rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-400"
                : "rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-400"
            }
          >
            {item.badge.text}
          </span>
        )}
      </div>

      {mode !== "change" && item.words && (
        <p className="mt-1 whitespace-pre-wrap text-base [overflow-wrap:anywhere]">{item.words}</p>
      )}

      {mode === "read" && item.canChange && (
        <div className="mt-1 flex gap-1">
          <Button type="button" variant="ghost" className="-ml-3 h-11 px-3 text-base" onClick={() => setMode("change")}>
            Change
          </Button>
          <Button type="button" variant="ghost" className="h-11 px-3 text-base" onClick={() => setMode("remove")}>
            Remove
          </Button>
        </div>
      )}

      {mode === "change" && (
        <form action={change} className="mt-2">
          <input type="hidden" name="booking_id" value={bookingId} />
          <input type="hidden" name="note_id" value={item.id} />
          <Textarea
            name="body"
            required
            maxLength={1000}
            rows={4}
            defaultValue={item.words ?? ""}
            aria-label="Your note"
            className="text-base"
          />
          <Problem text={changed.error} />
          <div className="mt-3 flex gap-2">
            <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={changing}>
              {changing ? "Saving…" : "Save my note"}
            </Button>
            <Button type="button" variant="ghost" size="lg" className="h-12 text-base" onClick={() => setMode("read")} disabled={changing}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {mode === "remove" && (
        <form action={remove} className="mt-2 rounded-xl border border-border bg-muted/40 p-3">
          <input type="hidden" name="booking_id" value={bookingId} />
          <input type="hidden" name="note_id" value={item.id} />
          <p className="text-base">Remove this note? Your cleaner and the office will be told.</p>
          <Problem text={removed.error} />
          <div className="mt-3 flex gap-2">
            <Button type="submit" size="lg" className="h-12 flex-1 text-base" disabled={removing}>
              {removing ? "Removing…" : "Remove it"}
            </Button>
            <Button type="button" variant="ghost" size="lg" className="h-12 text-base" onClick={() => setMode("read")} disabled={removing}>
              Keep it
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

function Problem({ text }: { text?: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="mt-2 text-sm text-destructive">
      {text}
    </p>
  );
}
