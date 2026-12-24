import {
  LayoutDashboard,
  BookOpen,
  BriefcaseBusiness,
  Handshake,
  UsersRound,
  Wallet,
  BookUser,
  Calendar,
  CalendarCheck,
  CalendarDays,
  Clock,
  FileText,
  ScrollText,
  Users,
  UserRound,
  UserPlus,
  Star,
  Award,
  Receipt,
  GraduationCap,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  CheckSquare,
  MessageSquare,
  MessageSquareWarning,
  Rss,
  Settings,
  LifeBuoy,
  BarChart3,
  Banknote,
  Inbox,
  Megaphone,
  MessageSquareReply,
} from "lucide-react";
import { hasCapability, type CapabilityKey, type CapabilityMap } from "@/lib/capabilities";

/**
 * THE nav manifest — the single source of truth for every admin
 * destination, consumed by the desktop sidebar, the tabs across the top of
 * a page, the phone tab bar, the phone "More" sheet, and the desktop-tool
 * ribbon. One list, so the
 * surfaces can never drift: add a page here once and every menu agrees.
 *
 * mobileTier is the phone story ("condense by curation, not forking"):
 *   core    — lives on the bottom tab bar; the on-the-go core.
 *   more    — in the More sheet; works fine on a phone, not front-line.
 *   desktop — collapsed under "Desktop tools" in the More sheet, and the
 *             page shows a "built for a bigger screen" ribbon. Still
 *             fully functional — discouraged, never blocked.
 */

export type MobileTier = "core" | "more" | "desktop";

export type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Roles that can see this item. If omitted, visible to all. */
  roles?: string[];
  /** Manager capability this item needs. Owners/admins always pass; a
   *  manager without it never sees the link, so the nav matches what the
   *  page would actually let them open. */
  capability?: CapabilityKey;
  mobileTier: MobileTier;
};

/**
 * One line in the menu. Pages that are really the same thing seen from
 * different sides (leads / clients / network) share an entry and become tabs
 * across the top of the page (src/components/nav-tabs.tsx), instead of each
 * taking a line of the menu. Every page keeps its own address and its own
 * access rule; the entry shows if ANY of its tabs would open.
 */
export type NavEntry = {
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  tabs: NavItem[];
};

export type NavSection = {
  label: string;
  /** The group heading's icon in the sidebar. */
  icon: React.ComponentType<{ className?: string }>;
  entries: NavEntry[];
  /** Accent colour for this section's icons */
  accent: string;
  /** Active tab background tint */
  activeBg: string;
};

/** An entry that is just one page. */
function page(item: NavItem): NavEntry {
  return { label: item.label, icon: item.icon, tabs: [item] };
}

const OWNER_ADMIN = ["owner", "admin"];
const OFFICE = ["owner", "admin", "manager"];

export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Overview",
    icon: LayoutDashboard,
    accent: "text-zinc-300",
    activeBg: "bg-zinc-800",
    entries: [
      page({ href: "/app", label: "Dashboard", icon: LayoutDashboard, mobileTier: "core" }),
    ],
  },
  {
    label: "Operations",
    icon: BriefcaseBusiness,
    accent: "text-sky-400",
    activeBg: "bg-sky-500/10",
    entries: [
      {
        label: "Schedule",
        icon: CalendarDays,
        tabs: [
          { href: "/app/scheduling", label: "Scheduling", icon: Calendar, roles: OFFICE, capability: "scheduling", mobileTier: "core" },
          { href: "/app/calendar", label: "Calendar", icon: CalendarDays, roles: OFFICE, capability: "scheduling", mobileTier: "more" },
        ],
      },
      {
        label: "Bookings",
        icon: CalendarCheck,
        tabs: [
          { href: "/app/bookings", label: "Bookings", icon: CalendarCheck, mobileTier: "core" },
          { href: "/app/bookings/requests", label: "Requests", icon: Inbox, roles: OFFICE, mobileTier: "core" },
        ],
      },
      page({ href: "/app/tasks", label: "Tasks", icon: CheckSquare, mobileTier: "more" }),
      page({ href: "/app/checklists", label: "Checklists", icon: ClipboardCheck, roles: OFFICE, mobileTier: "desktop" }),
      page({ href: "/app/inventory", label: "Inventory", icon: Boxes, mobileTier: "more" }),
    ],
  },
  {
    label: "People",
    icon: UsersRound,
    accent: "text-violet-400",
    activeBg: "bg-violet-500/10",
    entries: [
      {
        label: "Clients",
        icon: Users,
        tabs: [
          { href: "/app/clients", label: "Clients", icon: Users, roles: OFFICE, capability: "clients", mobileTier: "more" },
          { href: "/app/leads", label: "Leads", icon: UserPlus, roles: OFFICE, capability: "clients", mobileTier: "more" },
          // The rolodex: realtors, property managers, suppliers — people who
          // matter but aren't clients (no bookings, no invoices).
          { href: "/app/network", label: "Network", icon: BookUser, roles: OFFICE, mobileTier: "more" },
          { href: "/app/reviews", label: "Reviews", icon: Star, mobileTier: "more" },
        ],
      },
      {
        label: "Team",
        icon: UserRound,
        tabs: [
          { href: "/app/employees", label: "Employees", icon: UserRound, roles: OWNER_ADMIN, mobileTier: "more" },
          // PURELY A SOURCING TOOL: "who can I text tonight". Paying these
          // people lives under Payroll as a peer of employee pay: where
          // someone was sourced changes nothing about how they are paid.
          // Don't rename it "Subcontractors": owners came here looking for
          // their own crew, who live under Employees.
          { href: "/app/freelancers", label: "On-call pool", icon: UserPlus, roles: OFFICE, capability: "subcontractors", mobileTier: "more" },
        ],
      },
    ],
  },
  {
    // Hiring is its own lane — Brian: applicants, the hiring guides
    // (questionnaires + procedures you work FROM before the yes), and
    // Training (what a new employee works THROUGH after it).
    label: "Hiring",
    icon: Handshake,
    accent: "text-rose-400",
    activeBg: "bg-rose-500/10",
    entries: [
      page({ href: "/app/applicants", label: "Applicants", icon: ClipboardList, roles: OWNER_ADMIN, mobileTier: "desktop" }),
      page({ href: "/app/hiring", label: "Hiring guides", icon: BookOpen, roles: OWNER_ADMIN, mobileTier: "desktop" }),
      page({ href: "/app/training", label: "Training", icon: GraduationCap, mobileTier: "desktop" }),
    ],
  },
  {
    label: "Money",
    icon: Wallet,
    accent: "text-emerald-400",
    activeBg: "bg-emerald-500/10",
    entries: [
      {
        label: "Estimates",
        icon: FileText,
        tabs: [
          { href: "/app/estimates", label: "Estimates", icon: FileText, roles: OFFICE, capability: "invoicing", mobileTier: "more" },
          { href: "/app/contracts", label: "Contracts", icon: ScrollText, roles: OFFICE, mobileTier: "desktop" },
        ],
      },
      page({ href: "/app/invoices", label: "Invoices", icon: Receipt, roles: OFFICE, capability: "invoicing", mobileTier: "more" }),
      // Hours are the raw material of payroll, so Timesheets sits above it —
      // the order work flows: hours → review → run. It is NOT a tab of
      // Payroll: managers can have timesheets and never see payroll.
      {
        label: "Timesheets",
        icon: Clock,
        tabs: [
          { href: "/app/timesheets", label: "Timesheets", icon: Clock, roles: OFFICE, capability: "timesheets", mobileTier: "more" },
          // Matches the page's own gate. The link used to show to managers,
          // who were bounced when they clicked it.
          { href: "/app/bonuses", label: "Bonuses", icon: Award, roles: OWNER_ADMIN, mobileTier: "more" },
        ],
      },
      page({ href: "/app/payroll", label: "Payroll", icon: Banknote, roles: OWNER_ADMIN, mobileTier: "desktop" }),
      page({ href: "/app/reports", label: "Reports", icon: BarChart3, roles: OWNER_ADMIN, mobileTier: "desktop" }),
    ],
  },
  {
    label: "Messages",
    icon: MessageSquare,
    accent: "text-amber-400",
    activeBg: "bg-amber-500/10",
    entries: [
      {
        label: "Messages",
        icon: MessageSquare,
        tabs: [
          { href: "/app/chat", label: "Chat", icon: MessageSquare, mobileTier: "more" },
          { href: "/app/announce", label: "Announce", icon: Megaphone, roles: OFFICE, mobileTier: "more" },
          // What people texted back to the company's number (app/app/texts).
          { href: "/app/texts", label: "Text replies", icon: MessageSquareReply, roles: OFFICE, mobileTier: "more" },
          { href: "/app/feed", label: "Feed", icon: Rss, mobileTier: "more" },
        ],
      },
    ],
  },
];

/** Notifications is not here: the bell is on screen on every page already. */
export const FOOTER_NAV: NavEntry[] = [
  {
    // Two halves of the same question: Help answers what the app already
    // does, Feedback is where you go when the answer is "it doesn't".
    label: "Help",
    icon: LifeBuoy,
    tabs: [
      { href: "/app/help", label: "Help", icon: LifeBuoy, mobileTier: "more" },
      { href: "/app/feedback", label: "Feedback", icon: MessageSquareWarning, mobileTier: "more" },
    ],
  },
  page({ href: "/app/settings", label: "Settings", icon: Settings, roles: OWNER_ADMIN, mobileTier: "desktop" }),
];

/** What each page's count means, for the hover text. */
export const BADGE_LABELS: Record<string, string> = {
  "/app/bookings/requests": "pending",
  "/app/invoices": "overdue",
  "/app/estimates": "pending",
  "/app/chat": "new",
  "/app/reviews": "reviews this week",
  "/app/applicants": "new",
  "/app/leads": "new leads",
  "/app/tasks": "overdue",
};

/** A page's count as the menu shows it. Today's jobs is left out: it is a
 *  fact, not something waiting on a person, and added to the Requests count
 *  on the same entry it would bury it. The phone's Bookings tab still has it. */
export function menuBadge(
  href: string,
  tabBadges: Record<string, number>,
): number {
  return href === "/app/bookings" ? 0 : (tabBadges[href] ?? 0);
}

/** The counts of several pages added up, with hover text naming each part. */
export function badgeSummary(
  items: NavItem[],
  tabBadges: Record<string, number>,
): { count: number; title: string } {
  const parts = items
    .map((i) => ({ i, n: menuBadge(i.href, tabBadges) }))
    .filter((p) => p.n > 0);
  return {
    count: parts.reduce((sum, p) => sum + p.n, 0),
    title: parts
      .map((p) => `${p.i.label}: ${p.n} ${BADGE_LABELS[p.i.href] ?? ""}`.trim())
      .join(", "),
  };
}

/** The phone tab bar: the core tier, in thumb order. The More tab is
 *  rendered by the bar itself and opens the sheet with everything else. */
export const MOBILE_TABS: NavItem[] = [
  { href: "/app", label: "Today", icon: LayoutDashboard, mobileTier: "core" },
  { href: "/app/scheduling", label: "Schedule", icon: Calendar, roles: ["owner", "admin", "manager"], capability: "scheduling" as const, mobileTier: "core" },
  { href: "/app/bookings", label: "Bookings", icon: CalendarCheck, mobileTier: "core" },
  { href: "/app/bookings/requests", label: "Requests", icon: Inbox, roles: ["owner", "admin", "manager"], mobileTier: "core" },
];

/** Shared visibility rule — the sidebar, tab bar, and More sheet must
 *  never disagree about who sees a link. */
export function navItemVisible(
  item: NavItem,
  role: string,
  capabilities: CapabilityMap,
  feedEnabled: boolean,
): boolean {
  if (!feedEnabled && item.href === "/app/feed") return false;
  if (item.roles && !item.roles.includes(role)) return false;
  if (item.capability && !hasCapability(role, capabilities, item.capability)) {
    return false;
  }
  return true;
}

/** "Longest prefix wins" — prevents /app/bookings from reading active
 *  while the user is on /app/bookings/requests (a deeper nav item). */
export function bestNavMatch(pathname: string, hrefs: string[]): string {
  return (
    hrefs
      .filter((h) =>
        h === "/app"
          ? pathname === "/app"
          : pathname === h || pathname.startsWith(h + "/"),
      )
      .sort((a, b) => b.length - a.length)[0] ?? ""
  );
}

/** Drop the tabs this person can't open, then any entry left with none. An
 *  entry down to one tab takes that tab's own name, so a manager with only
 *  the on-call pool reads "On-call pool", not "Team". */
export function visibleEntries(
  entries: NavEntry[],
  role: string,
  capabilities: CapabilityMap,
  feedEnabled: boolean,
): NavEntry[] {
  return entries.flatMap((entry) => {
    const tabs = entry.tabs.filter((t) =>
      navItemVisible(t, role, capabilities, feedEnabled),
    );
    if (tabs.length === 0) return [];
    if (tabs.length === 1 && entry.tabs.length > 1) {
      return [{ label: tabs[0].label, icon: tabs[0].icon, tabs }];
    }
    return [{ ...entry, tabs }];
  });
}

const ALL_ENTRIES: NavEntry[] = [
  ...NAV_SECTIONS.flatMap((s) => s.entries),
  ...FOOTER_NAV,
];
const ALL_ITEMS: NavItem[] = ALL_ENTRIES.flatMap((e) => e.tabs);

/** Every href in the manifest, for active-state matching. */
export function allNavHrefs(): string[] {
  return ALL_ITEMS.map((i) => i.href);
}

/** The entry whose tabs belong across the top of this page. Only the tabs'
 *  own list pages: on one client's profile they would be noise. */
export function entryForTabPage(pathname: string): NavEntry | null {
  return (
    ALL_ENTRIES.find(
      (e) => e.tabs.length > 1 && e.tabs.some((t) => t.href === pathname),
    ) ?? null
  );
}

/** The tier of the manifest entry the current path belongs to, or null
 *  when the path isn't a manifest destination (detail pages inherit the
 *  tier of their longest-prefix parent, which is what we want: a payroll
 *  run page is as desktop-shaped as the payroll page itself). */
export function tierForPath(pathname: string): MobileTier | null {
  const match = bestNavMatch(pathname, allNavHrefs());
  return ALL_ITEMS.find((i) => i.href === match)?.mobileTier ?? null;
}
