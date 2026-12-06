import { cn } from "@/lib/utils";

/**
 * A row-label table with the Sollos column tinted. A real table from `sm` up;
 * below that, each row stacks into a card with the column names as labels, so
 * a phone never scrolls sideways through three columns of prose.
 */
export function ComparisonTable({
  columns,
  rows,
  className,
  highlight = 0,
}: {
  columns: readonly string[];
  rows: ReadonlyArray<{ label: string; cells: readonly string[]; mutedSollos?: boolean }>;
  className?: string;
  /** Which cell (after the row label) is the Sollos one. */
  highlight?: number;
}) {
  const [labelHeading, ...cellHeadings] = columns;
  const sollosCell = (muted?: boolean) =>
    muted ? "text-muted-foreground" : "font-semibold text-foreground";

  return (
    <div className={className}>
      <table className="hidden w-full table-fixed text-sm sm:table">
        <thead>
          <tr className="border-b border-border text-left">
            <th scope="col" className="py-3 pr-4 font-semibold">
              {labelHeading}
            </th>
            {cellHeadings.map((h, i) => (
              <th
                key={h}
                scope="col"
                className={cn("px-3 py-3 font-semibold", i === highlight && "rounded-t-lg bg-emerald-50")}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.label}>
              <th scope="row" className="py-3 pr-4 text-left font-medium text-muted-foreground">
                {r.label}
              </th>
              {r.cells.map((c, i) => (
                <td
                  key={i}
                  className={cn(
                    "px-3 py-3 align-top leading-6",
                    i === highlight ? cn("bg-emerald-50/70", sollosCell(r.mutedSollos)) : "text-muted-foreground",
                  )}
                >
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="space-y-3 sm:hidden">
        {rows.map((r) => (
          <div key={r.label} className="rounded-lg border border-border bg-white p-4">
            <dt className="text-sm font-semibold">{r.label}</dt>
            {r.cells.map((c, i) => (
              <dd key={i} className="mt-1.5 flex gap-2 text-sm leading-5">
                <span className="w-24 shrink-0 text-xs leading-5 text-muted-foreground">
                  {cellHeadings[i]}
                </span>
                <span className={i === highlight ? sollosCell(r.mutedSollos) : "text-muted-foreground"}>{c}</span>
              </dd>
            ))}
          </div>
        ))}
      </dl>
    </div>
  );
}
