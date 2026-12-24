import { describe, expect, it } from "vitest";
import { findSitePage } from "@/content/help/site-map";
import {
  allNavHrefs,
  badgeSummary,
  entryForTabPage,
  FOOTER_NAV,
  NAV_SECTIONS,
  tierForPath,
  visibleEntries,
} from "./app-nav";

const labels = (role: string, caps: Record<string, boolean> | null = null) =>
  NAV_SECTIONS.map((s) => [
    s.label,
    visibleEntries(s.entries, role, caps as never, true).map((e) => e.label),
  ]);

describe("the office menu", () => {
  it("still reaches every page it reached before pages were grouped", () => {
    const before = [
      "/app", "/app/bookings", "/app/calendar", "/app/scheduling",
      "/app/bookings/requests", "/app/estimates", "/app/contracts",
      "/app/checklists", "/app/tasks", "/app/inventory", "/app/leads",
      "/app/clients", "/app/employees", "/app/freelancers", "/app/network",
      "/app/reviews", "/app/bonuses", "/app/applicants", "/app/hiring",
      "/app/training", "/app/invoices", "/app/timesheets", "/app/payroll",
      "/app/reports", "/app/announce", "/app/texts", "/app/feed", "/app/chat",
      "/app/help", "/app/feedback", "/app/settings",
      // Not /app/notifications: the bell is its door.
    ];
    const hrefs = allNavHrefs();
    expect([...hrefs].sort()).toEqual([...before].sort());
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it("is described by the help site map the way it is built", () => {
    // The assistant tells people where to click from SITE_MAP.
    for (const s of NAV_SECTIONS) {
      for (const e of s.entries) {
        for (const t of e.tabs) {
          const where = findSitePage(t.href)?.where ?? "";
          expect(where, t.href).toContain(e.label);
          expect(where, t.href).toContain(t.label);
          if (s.entries.length > 1) expect(where, t.href).toContain(s.label);
        }
      }
    }
    for (const e of FOOTER_NAV) {
      for (const t of e.tabs) {
        expect(findSitePage(t.href)?.where, t.href).toContain(e.label);
      }
    }
  });

  it("gives an owner the short menu", () => {
    expect(labels("owner")).toEqual([
      ["Overview", ["Dashboard"]],
      ["Operations", ["Schedule", "Bookings", "Tasks", "Checklists", "Inventory"]],
      ["People", ["Clients", "Team"]],
      ["Hiring", ["Applicants", "Hiring guides", "Training"]],
      ["Money", ["Estimates", "Invoices", "Timesheets", "Payroll", "Reports"]],
      ["Messages", ["Messages"]],
    ]);
  });

  it("keeps a page reachable when a manager can't open the entry's first tab", () => {
    const none = {
      scheduling: false, clients: false, invoicing: false,
      timesheets: false, subcontractors: false,
    };
    const menu = Object.fromEntries(labels("manager", none));
    expect(menu.People).toEqual(["Clients"]); // Network + Reviews
    expect(menu.Money).toEqual(["Contracts"]); // renamed to the one tab left
    expect(menu.Operations).not.toContain("Schedule");
    const clients = NAV_SECTIONS.flatMap((s) => s.entries).find((e) => e.label === "Clients")!;
    const [seen] = visibleEntries([clients], "manager", none as never, true);
    expect(seen.tabs.map((t) => t.href)).toEqual(["/app/network", "/app/reviews"]);
  });

  it("adds counts up without today's jobs drowning the requests", () => {
    const bookings = entryForTabPage("/app/bookings")!;
    expect(
      badgeSummary(bookings.tabs, { "/app/bookings": 14, "/app/bookings/requests": 2 }),
    ).toEqual({ count: 2, title: "Requests: 2 pending" });
  });

  it("shows tabs on the list pages only", () => {
    expect(entryForTabPage("/app/leads")?.label).toBe("Clients");
    expect(entryForTabPage("/app/clients/abc")).toBeNull();
    expect(entryForTabPage("/app/invoices")).toBeNull();
    expect(tierForPath("/app/payroll/123")).toBe("desktop");
  });
});
