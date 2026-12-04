"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Minus, Plus, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { markSupplyLowAction, setSupplyCountAction } from "./actions";

export type SupplyItem = { id: string; name: string; quantity: number; reorder_threshold: number };

/**
 * Every supply, with a count a thumb can change. Minus and plus save at
 * once; "Running low" is for when nobody is going to count toilet rolls but
 * someone should be told.
 */
export function SuppliesList({ items: initial }: { items: SupplyItem[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const q = query.trim().toLowerCase();
  const shown = q ? items.filter((i) => i.name.toLowerCase().includes(q)) : items;

  function apply(item: SupplyItem, run: () => ReturnType<typeof setSupplyCountAction>) {
    setBusy(item.id);
    startTransition(async () => {
      const res = await run().catch(() => ({ ok: false as const, error: "That wasn't saved. Check your connection and try again." }));
      setBusy(null);
      if (!res.ok) {
        toast.error(res.error);
        // The number on screen may be stale: fetch what it really is.
        router.refresh();
        return;
      }
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, quantity: res.quantity } : i)));
      if (res.said !== "Saved." && res.said !== "No change.") toast.success(res.said);
    });
  }

  if (items.length === 0) {
    return <p className="rounded-xl border border-border bg-card px-4 py-6 text-center text-[15px] text-muted-foreground">The office hasn&rsquo;t added any supplies yet.</p>;
  }

  return (
    <div className="space-y-3">
      {items.length > 8 && (
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a supply"
            aria-label="Find a supply"
            className="block h-12 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-[15px]"
          />
        </label>
      )}

      {shown.length === 0 ? (
        <p className="px-1 py-4 text-[15px] text-muted-foreground">Nothing matches &ldquo;{query}&rdquo;.</p>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-border bg-card">
          {shown.map((item) => {
            const low = item.quantity <= item.reorder_threshold && item.reorder_threshold > 0;
            const canMarkLow = item.reorder_threshold > 0 && item.quantity > item.reorder_threshold;
            const waiting = busy === item.id;
            return (
              <li key={item.id} data-supply={item.id} className="border-b border-border/60 px-4 py-3.5 last:border-b-0">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium [overflow-wrap:anywhere]">{item.name}</p>
                    {low && <p className="mt-0.5 text-sm font-medium text-amber-700 dark:text-amber-300">Low</p>}
                  </div>
                  <div className={cn("flex shrink-0 items-center gap-1", waiting && "opacity-60")}>
                    <button
                      type="button"
                      aria-label={`One fewer ${item.name}`}
                      disabled={waiting || item.quantity <= 0}
                      onClick={() => apply(item, () => setSupplyCountAction(item.id, item.quantity, item.quantity - 1))}
                      className="flex h-11 w-11 items-center justify-center rounded-lg border border-border active:bg-muted disabled:opacity-40"
                    >
                      <Minus className="h-5 w-5" />
                    </button>
                    <span aria-label={`${item.quantity} ${item.name}`} className="w-11 text-center text-lg font-semibold tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      aria-label={`One more ${item.name}`}
                      disabled={waiting}
                      onClick={() => apply(item, () => setSupplyCountAction(item.id, item.quantity, item.quantity + 1))}
                      className="flex h-11 w-11 items-center justify-center rounded-lg border border-border active:bg-muted disabled:opacity-40"
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                  </div>
                </div>
                {canMarkLow && (
                  <button
                    type="button"
                    disabled={waiting}
                    onClick={() => apply(item, () => markSupplyLowAction(item.id))}
                    className="mt-2.5 flex h-11 w-full items-center justify-center rounded-lg border border-border text-[15px] font-medium active:bg-muted disabled:opacity-40"
                  >
                    Running low
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
