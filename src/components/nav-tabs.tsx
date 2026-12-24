"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import type { CapabilityMap } from "@/lib/capabilities";
import {
  BADGE_LABELS,
  entryForTabPage,
  menuBadge,
  visibleEntries,
} from "@/components/app-nav";

/**
 * The tabs across the top of a page that shares its menu entry with others
 * (Clients | Leads | Network | Reviews). Mounted once in the /app layout and
 * fed by the nav manifest, so grouping two pages is a change to app-nav.ts
 * and nothing else. It shows only on the tabs' own pages, and only when the
 * person can open at least two of them.
 */
export function NavTabs({
  role,
  capabilities = null,
  feedEnabled = false,
  tabBadges = {},
}: {
  role: string;
  capabilities?: CapabilityMap;
  feedEnabled?: boolean;
  tabBadges?: Record<string, number>;
}) {
  const pathname = usePathname();
  const current = useRef<HTMLAnchorElement>(null);

  // Four tabs can run past a phone's edge; keep the current one in sight.
  useEffect(() => {
    current.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);

  const entry = entryForTabPage(pathname);
  const shown = entry
    ? visibleEntries([entry], role, capabilities, feedEnabled)[0]
    : undefined;
  if (!shown || shown.tabs.length < 2) return null;

  return (
    <nav
      aria-label={shown.label}
      className="shrink-0 border-b border-border bg-card"
    >
      <div className="mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto px-2 [scrollbar-width:none] sm:px-4 lg:px-6 [&::-webkit-scrollbar]:hidden">
        {shown.tabs.map((tab) => {
          const active = tab.href === pathname;
          const badge = menuBadge(tab.href, tabBadges);
          return (
            <Link
              key={tab.href}
              ref={active ? current : undefined}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-3 text-sm transition-colors",
                active
                  ? "border-primary font-medium text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {tab.label}
              {badge > 0 && (
                <span
                  className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary/10 px-1 text-[10px] font-semibold text-primary tabular-nums"
                  title={`${badge} ${BADGE_LABELS[tab.href] ?? ""}`.trim()}
                >
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
