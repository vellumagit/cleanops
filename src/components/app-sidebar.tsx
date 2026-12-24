"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight, Rocket, LogOut, Smartphone } from "lucide-react";
import { cn } from "@/lib/utils";
import { NotificationBell } from "@/components/notification-bell";
import { TopBarActions } from "@/components/top-bar-actions";
import { type CapabilityMap } from "@/lib/capabilities";
import {
  NAV_SECTIONS,
  FOOTER_NAV,
  badgeSummary,
  visibleEntries,
  bestNavMatch,
  type NavEntry,
  type NavSection,
} from "@/components/app-nav";

/**
 * Sollos 3 ops-console sidebar. Desktop (lg+) renders the fixed sidebar;
 * mobile gets only the slim top bar — navigation on phones lives in the
 * bottom AdminTabBar + its More sheet, both fed by the SAME manifest
 * (src/components/app-nav.ts), so the two surfaces cannot drift.
 */

type Props = {
  organizationName: string;
  role: string;
  /** Per-manager capability switches; see src/lib/capabilities.ts. */
  capabilities?: CapabilityMap;
  userName: string | null;
  showSetup?: boolean;
  logoUrl?: string | null;
  brandColor?: string | null;
  unreadNotifications?: number;
  /** Per-tab badge counts, keyed by href (e.g. "/app/bookings": 3) */
  tabBadges?: Record<string, number>;
  /** Per-org feed feature toggle. When false, the Feed nav link is
   *  removed entirely from Messages. Default off matches the
   *  feed_visible automation default. */
  feedEnabled?: boolean;
};

export function AppSidebar({
  organizationName,
  role,
  capabilities = null,
  userName,
  showSetup,
  logoUrl,
  brandColor,
  unreadNotifications = 0,
  tabBadges = {},
  feedEnabled = false,
}: Props) {
  const pathname = usePathname();

  // Shared visibility rule (feed toggle + capability + role) — the same
  // one the tab bar and More sheet apply, so no surface ever shows a
  // link another hides.
  const sections = NAV_SECTIONS.map((section) => ({
    ...section,
    entries: visibleEntries(section.entries, role, capabilities, feedEnabled),
  })).filter((s) => s.entries.length > 0);
  const footer = visibleEntries(FOOTER_NAV, role, capabilities, feedEnabled);

  const bestMatch = bestNavMatch(
    pathname,
    [...sections.flatMap((s) => s.entries), ...footer].flatMap((e) =>
      e.tabs.map((t) => t.href),
    ),
  );
  const isActive = (entry: NavEntry) =>
    entry.tabs.some((t) => t.href === bestMatch);

  // One group open at a time: the one holding the current page, until the
  // person opens or closes one by hand. Their choice belongs to the page they
  // made it on, so moving on always opens the group they landed in.
  const [picked, setPicked] = useState<{
    path: string;
    group: string | null;
  } | null>(null);
  const currentGroup =
    sections.find((s) => s.entries.some(isActive))?.label ?? null;
  const openGroup =
    picked && picked.path === pathname ? picked.group : currentGroup;

  function countPill(count: number, title: string, active: boolean) {
    if (count === 0) return null;
    return (
      <span
        className={cn(
          "flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-semibold tabular-nums",
          active ? "bg-white/15 text-zinc-100" : "bg-zinc-800 text-zinc-300",
        )}
        title={title}
      >
        {count > 99 ? "99+" : count}
      </span>
    );
  }

  function entryLink(
    entry: NavEntry,
    look: Pick<NavSection, "accent" | "activeBg">,
  ) {
    const active = isActive(entry);
    const Icon = entry.icon;
    const badge = badgeSummary(entry.tabs, tabBadges);
    return (
      <Link
        href={entry.tabs[0].href}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] transition-colors",
          active
            ? `${look.activeBg} font-medium text-zinc-100`
            : "text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-200",
        )}
        style={
          active && brandColor
            ? { backgroundColor: `#${brandColor}22`, color: `#${brandColor}` }
            : undefined
        }
      >
        <Icon
          className={cn(
            "h-4 w-4 shrink-0",
            active ? (brandColor ? undefined : look.accent) : "text-zinc-500",
          )}
        />
        <span className="flex-1 truncate">{entry.label}</span>
        {countPill(badge.count, badge.title, active)}
      </Link>
    );
  }

  const sidebarContent = (
    <>
      {/* Brand header */}
      <div className="flex items-center gap-2.5 px-4 py-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={logoUrl || "/sollos-logo.png"}
          alt={organizationName}
          className={cn(
            "h-7 w-7 shrink-0 rounded-md object-contain",
            !logoUrl && "[filter:brightness(0)_invert(1)]",
          )}
        />
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[13px] font-semibold text-zinc-100">
            {logoUrl ? organizationName : "Sollos 3"}
          </span>
          <span className="truncate text-[10px] text-zinc-500">
            Cleaning operations hub
          </span>
        </div>
        <NotificationBell count={unreadNotifications} />
      </div>

      {/* Brand accent stripe */}
      {brandColor && (
        <div
          className="mx-3 h-0.5 rounded-full"
          style={{ backgroundColor: `#${brandColor}` }}
        />
      )}

      {/* Get started — vibrant gradient banner during onboarding */}
      {showSetup && (
        <div className="px-3 pt-3 pb-1">
          <Link
            href="/app/setup"
            className={cn(
              "group relative flex items-center gap-2.5 overflow-hidden rounded-lg px-3 py-2.5 text-[13px] font-medium transition-all",
              pathname === "/app/setup"
                ? "bg-gradient-to-r from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/25"
                : "bg-gradient-to-r from-indigo-500/20 to-violet-500/20 text-indigo-300 hover:from-indigo-500/30 hover:to-violet-500/30 hover:text-indigo-200",
            )}
          >
            <div
              className={cn(
                "flex h-6 w-6 items-center justify-center rounded-md",
                pathname === "/app/setup"
                  ? "bg-white/20"
                  : "bg-indigo-500/30",
              )}
            >
              <Rocket className="h-3.5 w-3.5" />
            </div>
            <div className="flex-1">
              <span className="block">Get started</span>
              <span
                className={cn(
                  "block text-[10px] font-normal",
                  pathname === "/app/setup"
                    ? "text-white/70"
                    : "text-indigo-400/70",
                )}
              >
                Set up your workspace
              </span>
            </div>
            {/* Animated sparkle */}
            <div className="absolute -right-1 -top-1 h-8 w-8 rounded-full bg-white/5 blur-md transition-opacity group-hover:opacity-100 opacity-0" />
          </Link>
        </div>
      )}

      {/* Divider */}
      <div className="mx-3 mt-2 border-t border-zinc-800/80" />

      {/* Groups: a heading that opens. A group with a single entry for this
          person (Dashboard, Messages, a manager's Training) is just that
          entry, with nothing to open. */}
      <nav className="sollos-scroll flex-1 overflow-y-auto px-3 py-3">
        <ul className="space-y-1">
          {sections.map((section) => {
            if (section.entries.length === 1) {
              return (
                <li key={section.label}>
                  {entryLink(section.entries[0], section)}
                </li>
              );
            }
            const open = openGroup === section.label;
            const GroupIcon = section.icon;
            const badge = badgeSummary(
              section.entries.flatMap((e) => e.tabs),
              tabBadges,
            );
            const panelId = `nav-${section.label.toLowerCase()}`;
            return (
              <li key={section.label}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  onClick={() =>
                    setPicked({
                      path: pathname,
                      group: open ? null : section.label,
                    })
                  }
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] transition-colors hover:bg-zinc-800/60 hover:text-zinc-200",
                    open || currentGroup === section.label
                      ? "font-medium text-zinc-200"
                      : "text-zinc-400",
                  )}
                >
                  <GroupIcon className={cn("h-4 w-4 shrink-0", section.accent)} />
                  <span className="flex-1 truncate">{section.label}</span>
                  {!open && countPill(badge.count, badge.title, false)}
                  <ChevronRight
                    className={cn(
                      "h-3.5 w-3.5 shrink-0 text-zinc-500 transition-transform",
                      open && "rotate-90",
                    )}
                  />
                </button>
                <ul
                  id={panelId}
                  hidden={!open}
                  className="mb-2 ml-4 mt-0.5 space-y-px border-l border-zinc-800 pl-2"
                >
                  {section.entries.map((entry) => (
                    <li key={entry.label}>{entryLink(entry, section)}</li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* Footer */}
      <div className="border-t border-zinc-800 px-3 py-3">
        <ul className="mb-1 space-y-px">
          {footer.map((entry) => (
            <li key={entry.label}>
              {entryLink(entry, {
                accent: "text-zinc-300",
                activeBg: "bg-zinc-800",
              })}
            </li>
          ))}
        </ul>

        {/* Switch to Field View — owners/admins/managers who also clean */}
        <Link
          href="/field/jobs"
          className="mb-2 flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] text-zinc-400 transition-colors hover:bg-zinc-800/60 hover:text-zinc-200"
        >
          <Smartphone className="h-4 w-4 shrink-0 text-zinc-500" />
          <span className="flex-1 truncate">Switch to Field View</span>
        </Link>

        {/* User card */}
        <div className="flex items-center gap-2 rounded-md bg-zinc-800/50 px-2.5 py-2">
          <div
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold"
            style={
              brandColor
                ? {
                    backgroundColor: `#${brandColor}33`,
                    color: `#${brandColor}`,
                    border: `1.5px solid #${brandColor}55`,
                  }
                : {
                    backgroundColor: "rgb(63 63 70)", // zinc-700
                    color: "rgb(212 212 216)", // zinc-300
                  }
            }
          >
            {(userName ?? "U").slice(0, 1).toUpperCase()}
          </div>
          <div className="flex min-w-0 flex-1 flex-col leading-tight">
            <span className="truncate text-[12px] font-medium text-zinc-200">
              {userName ?? "You"}
            </span>
            <span className="truncate text-[10px] text-zinc-500 capitalize">
              {role}
            </span>
          </div>
          <form action="/auth/logout" method="post">
            <button
              type="submit"
              className="rounded p-1 text-zinc-500 transition-colors hover:bg-zinc-700 hover:text-zinc-300"
              aria-label="Sign out"
            >
              <LogOut className="h-3 w-3" />
            </button>
          </form>
        </div>

        {role !== "employee" && (
          <>
            <p className="mt-2 text-center text-[10px] text-zinc-600">
              Sollos 3 · v1.0
            </p>
            <p className="text-center text-[9px] text-zinc-600">
              Powered by{" "}
              <a
                href="https://velluma.co"
                target="_blank"
                rel="noopener noreferrer"
                className="text-zinc-500 hover:text-zinc-400"
              >
                Velluma
              </a>
            </p>
          </>
        )}
      </div>
    </>
  );

  return (
    <>
      {/* ── Mobile top bar (visible below lg). No hamburger: navigation on
          phones is the bottom tab bar + its More sheet. ── */}
      <div className="fixed inset-x-0 top-0 z-30 flex items-center justify-between border-b border-border bg-zinc-900 px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2.5">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={logoUrl || "/sollos-logo.png"}
            alt={organizationName}
            className={cn(
              "h-7 w-7 shrink-0 rounded-md object-contain",
              !logoUrl && "[filter:brightness(0)_invert(1)]",
            )}
          />
          <span className="truncate text-sm font-semibold text-zinc-100">
            {logoUrl ? organizationName : "Sollos 3"}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <TopBarActions />
          <NotificationBell count={unreadNotifications} />
        </div>
      </div>

      {/* ── Desktop sidebar (lg+) ── */}
      <aside className="hidden h-screen w-56 shrink-0 flex-col bg-zinc-900 text-zinc-400 lg:flex">
        {sidebarContent}
      </aside>
    </>
  );
}
