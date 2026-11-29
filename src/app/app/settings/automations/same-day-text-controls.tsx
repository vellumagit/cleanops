"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { LEAD_OPTIONS, QUIET_UNTIL_OPTIONS, type SameDayTextSettings } from "@/lib/same-day-text";
import { formatHourLabel } from "@/lib/wall-clock";
import { updateSameDayTextAction } from "./actions";

/**
 * When the same-day reminder text goes out. Saves on change, like the
 * cadence selects on this page.
 */
export function SameDayTextControls({ leadMinutes, quietUntilHour }: SameDayTextSettings) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function save(next: SameDayTextSettings) {
    const fd = new FormData();
    fd.set("lead_minutes", String(next.leadMinutes));
    fd.set("quiet_until_hour", String(next.quietUntilHour));
    startTransition(async () => {
      const result = await updateSameDayTextAction(fd);
      if (result.ok) toast.success("Saved");
      else toast.error(result.error);
      router.refresh();
    });
  }

  const selectClass = "rounded-md border border-input bg-background px-2 py-1 text-xs disabled:opacity-50";
  return (
    <div className="mt-3 rounded-md border border-border bg-muted/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
        <label className="flex items-center gap-2">
          <span className="font-medium">Send</span>
          <select
            aria-label="How long before the visit"
            value={leadMinutes}
            disabled={pending}
            onChange={(e) => save({ leadMinutes: Number(e.target.value), quietUntilHour })}
            className={selectClass}
          >
            {LEAD_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <span className="text-muted-foreground">before the visit</span>
        </label>
        <label className="flex items-center gap-2">
          <span className="font-medium">Never before</span>
          <select
            aria-label="Never before"
            value={quietUntilHour}
            disabled={pending}
            onChange={(e) => save({ leadMinutes, quietUntilHour: Number(e.target.value) })}
            className={selectClass}
          >
            {QUIET_UNTIL_OPTIONS.map((h) => (
              <option key={h} value={h}>
                {formatHourLabel(h)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        Nothing is sent after 9:00 PM. A text due before{" "}
        {formatHourLabel(quietUntilHour)} waits until then, and is skipped if
        the visit is less than 40 minutes away by that time.
      </p>
    </div>
  );
}
