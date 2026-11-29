"use client";

import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  User,
  ChevronDown,
  ChevronRight,
  Download,
  CalendarRange,
  TrendingUp,
  AlertTriangle,
  CheckCircle2,
  Timer,
  Palmtree,
  Plus,
  Pencil,
  Trash2,
  Clock,
  TriangleAlert,
  MapPin,
} from "lucide-react";
import {
  formatDateTime,
  formatDurationMinutes,
  formatCurrencyCents,
} from "@/lib/format";
import { zonedDayStartUtc, zonedYmd } from "@/lib/wall-clock";
import { groupIntoVisits, type JobVisit } from "@/lib/job-visits";
import { formatDistance, type FarClockOut } from "@/lib/punch-distance";
import { cn } from "@/lib/utils";
import type {
  TimesheetEntry,
  EmployeeMeta,
  PtoEntry,
  BookingOption,
  OpenShift,
} from "./types";
import { confirmTimeEntryAction } from "./actions";
import { PtoApprovalPanel } from "./pto-approval-panel";
import { ManualEntryDialog, type EditingEntry } from "./manual-entry-dialog";

// The wall clock, for the "on the clock" elapsed labels. It is an outside
// source that changes by itself, so the component subscribes to it: no
// reading on the server (server time in the markup would not match the
// browser's at hydration), then one tick a minute.
function subscribeToMinutes(onTick: () => void) {
  const timer = setInterval(onTick, 60_000);
  return () => clearInterval(timer);
}
// Rounded down to the minute so two reads in one render agree.
const currentMinute = () => Math.floor(Date.now() / 60_000) * 60_000;
const noClockOnServer = () => null;

/**
 * One person's work on one job on one day — every clock-in/out of it as a
 * single row. See src/lib/job-visits.ts for why the timesheet reads punches
 * this way and what each number means.
 */
type Visit = JobVisit<TimesheetEntry>;

function isFlagged(v: Visit): boolean {
  return v.needs_review || v.over_allotted_minutes > 0 || farOf(v) !== null;
}

/** The furthest of a visit's clock-outs from the job, if any was far. */
function farOf(v: Visit): FarClockOut | null {
  let worst: FarClockOut | null = null;
  for (const e of v.entries) {
    if (e.far_clock_out && (!worst || e.far_clock_out.km > worst.km)) worst = e.far_clock_out;
  }
  return worst;
}

/** "6.2 km away", beside a clock-out that happened somewhere else. */
function FarBadge({ far, unit }: { far: FarClockOut | null; unit: "km" | "mi" }) {
  if (!far) return null;
  const distance = formatDistance(far.km, unit);
  return (
    <span
      title={
        far.from === "job"
          ? `Clocked out ${distance} from where people usually clock in for this job. They may have left without clocking out: check the end time.`
          : `Clocked out ${distance} from where they clocked in. They may have left without clocking out: check the end time.`
      }
      className="whitespace-nowrap rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-semibold text-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
    >
      {distance} away
    </span>
  );
}

type EmpSummary = {
  id: string;
  name: string;
  totalMinutes: number;
  jobMinutes: number; // clocked against a booking (cleaning)
  otherMinutes: number; // off-job (manager / admin / etc.)
  /** Visits — one per job per day, however many punches it took. */
  shiftCount: number;
  /** Time between a clock-out and the next clock-in on the same job. */
  breakMinutes: number;
  openShift: boolean;
  earnedCents: number;
  payRateCents: number;
  lateCount: number;
  earlyCount: number;
  overCount: number;
  underCount: number;
  ptoHours: number;
};

function buildSummaries(
  visits: Visit[],
  employees: Record<string, EmployeeMeta>,
  ptoEntries: PtoEntry[],
): EmpSummary[] {
  const map = new Map<string, EmpSummary>();

  for (const v of visits) {
    const existing = map.get(v.employee_id) ?? {
      id: v.employee_id,
      name: v.entries[0].employee_name,
      totalMinutes: 0,
      jobMinutes: 0,
      otherMinutes: 0,
      shiftCount: 0,
      breakMinutes: 0,
      openShift: false,
      earnedCents: 0,
      payRateCents: employees[v.employee_id]?.pay_rate_cents ?? 0,
      lateCount: 0,
      earlyCount: 0,
      overCount: 0,
      underCount: 0,
      ptoHours: 0,
    };
    existing.totalMinutes += v.worked_minutes;
    if (v.booking_id) existing.jobMinutes += v.worked_minutes;
    else existing.otherMinutes += v.worked_minutes;
    existing.shiftCount += 1;
    existing.breakMinutes += v.break_minutes;
    existing.earnedCents += v.earned_cents;
    if (v.is_open) existing.openShift = true;
    // Judged per visit: resuming after a break is not arriving late, and
    // four short punches on one job are not four jobs finished early.
    if (v.punctuality === "late") existing.lateCount += 1;
    if (v.punctuality === "early") existing.earlyCount += 1;
    if (v.completion === "over") existing.overCount += 1;
    if (v.completion === "under") existing.underCount += 1;
    map.set(v.employee_id, existing);
  }

  // Add PTO hours — employees only. A subcontractor's approved time off is
  // unpaid unavailability; folding its hours into a payroll-shaped summary
  // is exactly the paid-PTO-for-a-contractor paper trail to avoid.
  for (const p of ptoEntries) {
    if (p.status !== "approved") continue;
    if (p.engagement === "subcontractor") continue;
    let existing = map.get(p.employee_id);
    if (!existing) {
      // On PTO the whole window = zero time entries, but payroll will pay
      // those hours — dropping the person from the reconciliation list
      // made the screen disagree with the run.
      existing = {
        id: p.employee_id,
        name: p.employee_name ?? "Unknown",
        totalMinutes: 0,
        jobMinutes: 0,
        otherMinutes: 0,
        shiftCount: 0,
        breakMinutes: 0,
        openShift: false,
        earnedCents: 0,
        payRateCents: employees[p.employee_id]?.pay_rate_cents ?? 0,
        lateCount: 0,
        earlyCount: 0,
        overCount: 0,
        underCount: 0,
        ptoHours: 0,
      };
      map.set(p.employee_id, existing);
    }
    existing.ptoHours += p.hours;
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalMinutes - a.totalMinutes,
  );
}

const CATEGORY_LABELS: Record<string, string> = {
  manager: "Manager / admin",
  admin: "Admin",
  training: "Training",
  travel: "Travel",
  supplies: "Supplies / errand",
  other: "Other work",
};
/** Label for an off-job entry (no booking): its category, else a fallback. */
function categoryLabel(cat: string | null): string {
  return cat ? (CATEGORY_LABELS[cat] ?? "Off-job") : "Off-job";
}

function PunctualityBadge({
  type,
  minutes,
}: {
  type: "early" | "on_time" | "late" | null;
  minutes: number;
}) {
  if (!type) return null;
  if (type === "on_time")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> On time
      </span>
    );
  if (type === "early")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
        <TrendingUp className="h-3 w-3" /> {minutes}m early
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-medium text-red-700 dark:bg-red-950/40 dark:text-red-300">
      <AlertTriangle className="h-3 w-3" /> {minutes}m late
    </span>
  );
}

function CompletionBadge({
  type,
  minutes,
}: {
  type: "under" | "on_target" | "over" | null;
  minutes: number;
}) {
  if (!type) return null;
  if (type === "on_target")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
        <Timer className="h-3 w-3" /> On target
      </span>
    );
  if (type === "under")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-medium text-violet-700 dark:bg-violet-950/40 dark:text-violet-300">
        <TrendingUp className="h-3 w-3" /> {formatDurationMinutes(minutes)}{" "}
        faster
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-950/40 dark:text-amber-300">
      <Timer className="h-3 w-3" /> {formatDurationMinutes(minutes)} over
    </span>
  );
}

/**
 * The payroll export, in the same wall-clock the table shows.
 *
 * These three columns used to be written as the raw stored UTC ISO string
 * while the rows on screen rendered in the org's zone, so the export and the
 * page disagreed by the zone's offset on every line — and an evening shift
 * carried a date in the CSV that nobody could find on the timesheet.
 */
/**
 * One CSV field, done properly: quotes doubled per RFC 4180 (a client
 * named `Sam "Bud" Jones` used to shear every later column on his row),
 * and a leading =/+/-/@ prefixed so Excel treats it as text, not a live
 * formula.
 */
function csvField(v: string | number | null | undefined): string {
  const s = String(v ?? "");
  const guarded = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${guarded.replace(/"/g, '""')}"`;
}

/**
 * One line per visit, like the table: a job clocked in and out of four
 * times is one line with its summed minutes, its break time and how many
 * clock-ins it took — not four lines, three of them "late". New columns go
 * on the END so a spreadsheet built on the old column order still lines up.
 */
function generateCSV(visits: Visit[], orgTz: string): string {
  const header = [
    "Employee",
    "Clock In",
    "Clock Out",
    "Actual Duration",
    "Client",
    "Service",
    "Scheduled At",
    "Estimated Duration",
    "Arrival",
    "Completion",
    "Pay Rate",
    "Earned",
    "Pay System",
    "Break Minutes",
    "Clock-ins",
  ].join(",");

  const rows = visits.map((v) => {
    const e = v.entries[0];
    return [
      csvField(e.employee_name),
      csvField(formatDateTime(v.clock_in_at, orgTz)),
      csvField(v.clock_out_at ? formatDateTime(v.clock_out_at, orgTz) : ""),
      v.worked_minutes,
      csvField(e.client_name),
      csvField(e.service_type),
      csvField(e.scheduled_at ? formatDateTime(e.scheduled_at, orgTz) : ""),
      v.estimated_minutes ?? "",
      csvField(v.punctuality),
      csvField(v.completion),
      (e.pay_rate_cents / 100).toFixed(2),
      (v.earned_cents / 100).toFixed(2),
      e.engagement === "subcontractor" ? "Contractor statement" : "Payroll",
      v.break_minutes,
      v.punch_count,
    ].join(",");
  });

  return [header, ...rows].join("\n");
}

/**
 * Where a punch physically happened. Clock in/out capture browser
 * geolocation (consented; null when denied) — these coordinates were
 * stored from day one and read by nothing until now.
 *
 * With a job address we link DIRECTIONS from the punch to the job, so
 * "did they actually clock in on site?" is answered by the distance
 * Google draws — no geocoding on our side. Without one (off-job time),
 * a plain pin drop.
 */
function PunchPin({
  lat,
  lng,
  jobAddress,
  label,
}: {
  lat: number | null;
  lng: number | null;
  jobAddress: string | null;
  label: "in" | "out";
}) {
  if (lat == null || lng == null) return null;
  const href = jobAddress
    ? `https://www.google.com/maps/dir/?api=1&origin=${lat},${lng}&destination=${encodeURIComponent(jobAddress)}`
    : `https://www.google.com/maps?q=${lat},${lng}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => e.stopPropagation()}
      title={
        jobAddress
          ? `Where they clocked ${label} — opens directions to the job address`
          : `Where they clocked ${label}`
      }
      className="text-muted-foreground transition-colors hover:text-primary"
      aria-label={`Punch ${label} location`}
    >
      <MapPin className="h-3 w-3" />
    </a>
  );
}

function ManualBadge() {
  return (
    <span
      title="Manually entered"
      className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[9px] font-semibold text-sky-700 dark:bg-sky-950/40 dark:text-sky-300"
    >
      M
    </span>
  );
}

function ReviewBadge({ autoClosed }: { autoClosed: boolean }) {
  return (
    <span
      title={
        autoClosed
          ? "Nobody clocked out — the system capped this shift. Confirm or correct the hours."
          : "Flagged as implausible. Confirm or correct the hours."
      }
      className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
    >
      REVIEW
    </span>
  );
}

/** "1:47 PM" in the org's zone — the card already shows the date once. */
function clockTime(iso: string, tz: string): string {
  return new Date(iso).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: tz,
  });
}

/** "Nov 14" in the org's zone. */
function shortDay(iso: string, tz: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: tz,
  });
}

/** "1:31 – 1:49 PM", or "… – in progress" while still on the clock. */
function timeRange(
  inIso: string,
  outIso: string | null,
  tz: string,
): string {
  if (!outIso) return `${clockTime(inIso, tz)} – now`;
  const a = clockTime(inIso, tz);
  const b = clockTime(outIso, tz);
  const ap = (s: string) => s.slice(-2);
  // Drop the first AM/PM when both match: "1:31 – 1:49 PM".
  return ap(a) === ap(b) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`;
}

/**
 * A visit on a phone. The table needs ~430px for even its narrowest set of
 * columns and a phone has ~340 inside the card, so below md the page scrolled
 * sideways and nobody could take a clean screenshot of a person's week. A
 * card fits the same facts — day, times, hours, break, arrival, speed, pay —
 * in the width there is, and the clock-ins still open underneath.
 */
function VisitCard({
  visit: v,
  showEmployee,
  orgTz,
  distanceUnit,
  expanded,
  onToggleExpand,
  selectedIds,
  onToggleSelected,
  onSetSelected,
  onEdit,
  onConfirm,
  confirmPending,
  onAttach,
  attachPending,
}: Parameters<typeof VisitRows>[0]) {
  const ids = v.entries.map((e) => e.id);
  const allSelected = ids.every((id) => selectedIds.has(id));
  const single = v.punch_count === 1 ? v.entries[0] : null;
  const first = v.entries[0];
  const flagged = isFlagged(v);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const where = first.client_name ?? categoryLabel(first.work_category);

  return (
    <li
      className={cn(
        "px-3 py-3",
        allSelected && "bg-muted/40",
        v.needs_review
          ? "border-l-4 border-l-amber-500 bg-amber-50/70 dark:bg-amber-950/20"
          : flagged &&
              "border-l-4 border-l-orange-300 bg-orange-50/40 dark:border-l-orange-800 dark:bg-orange-950/10",
      )}
    >
      <div className="flex items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-1 shrink-0"
          aria-label={
            single ? "Select entry" : `Select all ${v.punch_count} clock-ins`
          }
          checked={allSelected}
          onChange={() => onSetSelected(ids, !allSelected)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <div className="min-w-0 truncate text-sm font-medium">
              {showEmployee && <>{first.employee_name} · </>}
              {shortDay(v.clock_in_at, orgTz)} · {where}
            </div>
            <div className="shrink-0 text-sm font-semibold tabular-nums">
              {formatCurrencyCents(v.earned_cents)}
            </div>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground tabular-nums">
            <span>{timeRange(v.clock_in_at, v.clock_out_at, orgTz)}</span>
            <span className="font-medium text-foreground">
              {v.worked_minutes === 0 && v.is_open
                ? "on the clock"
                : `${formatDurationMinutes(v.worked_minutes)}${v.is_open ? " so far" : ""}`}
            </span>
            {v.estimated_minutes ? (
              <span>of {formatDurationMinutes(v.estimated_minutes)}</span>
            ) : null}
            {v.break_minutes > 0 && (
              <span>· {formatDurationMinutes(v.break_minutes)} break</span>
            )}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <PunctualityBadge type={v.punctuality} minutes={v.punctuality_minutes} />
            <CompletionBadge
              type={v.completion}
              minutes={v.completion_diff_minutes}
            />
            {v.entries.some((e) => e.is_manual) && <ManualBadge />}
            {v.needs_review && (
              <ReviewBadge autoClosed={v.entries.some((e) => e.auto_closed)} />
            )}
            {v.over_allotted_minutes > 0 && (
              <span className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-semibold text-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                +{formatDurationMinutes(v.over_allotted_minutes)}
              </span>
            )}
            <FarBadge far={farOf(v)} unit={distanceUnit} />
          </div>
          {single?.attach_suggestion && (
            <button
              type="button"
              disabled={attachPending}
              onClick={() => onAttach(single.id, single.attach_suggestion!)}
              className="mt-1.5 block rounded-full bg-sky-500/10 px-2 py-0.5 text-left text-[11px] font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-400"
            >
              Looks like {single.attach_suggestion.clientName} — attach
            </button>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {!single && (
              <button
                type="button"
                onClick={onToggleExpand}
                aria-expanded={expanded}
                className="inline-flex items-center gap-0.5 whitespace-nowrap rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground"
              >
                <Chevron className="h-3 w-3" />
                {v.punch_count} clock-ins
              </button>
            )}
            {flagged && (
              <button
                type="button"
                onClick={() => onConfirm(ids)}
                disabled={confirmPending}
                className="rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                Looks good
              </button>
            )}
            {single && (
              <button
                type="button"
                onClick={() => onEdit(single)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
              >
                <Pencil className="h-3 w-3" /> Edit
              </button>
            )}
          </div>
          {!single && expanded && (
            <ul className="mt-2 divide-y divide-border rounded-lg border border-border bg-muted/20">
              {v.entries.map((e, i) => (
                <li
                  key={e.id}
                  className={cn(
                    "flex items-center gap-2 px-2.5 py-2 text-xs",
                    selectedIds.has(e.id) && "bg-muted/50",
                  )}
                >
                  <input
                    type="checkbox"
                    aria-label={`Select clock-in ${i + 1}`}
                    checked={selectedIds.has(e.id)}
                    onChange={() => onToggleSelected(e.id)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="tabular-nums">
                      {timeRange(e.clock_in_at, e.clock_out_at, orgTz)}
                    </div>
                    <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                      Clock-in {i + 1} of {v.punch_count}
                      {e.is_manual && <ManualBadge />}
                      {e.needs_review && <ReviewBadge autoClosed={e.auto_closed} />}
                      <FarBadge far={e.far_clock_out} unit={distanceUnit} />
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className="font-medium">
                      {e.is_open ? "—" : formatDurationMinutes(e.actual_minutes)}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {formatCurrencyCents(e.earned_cents)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEdit(e)}
                    aria-label={`Edit clock-in ${i + 1}`}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * A visit as table rows: one summary row, plus — when it took more than one
 * clock-in and the owner opens it — a row per punch, where each one is
 * still edited, selected and deleted on its own. Shared by the per-employee
 * table and "All entries" so the two can't drift.
 */
function VisitRows({
  visit: v,
  showEmployee,
  orgTz,
  distanceUnit,
  expanded,
  onToggleExpand,
  selectedIds,
  onToggleSelected,
  onSetSelected,
  onEdit,
  onConfirm,
  confirmPending,
  onAttach,
  attachPending,
}: {
  visit: Visit;
  showEmployee: boolean;
  orgTz: string;
  distanceUnit: "km" | "mi";
  expanded: boolean;
  onToggleExpand: () => void;
  selectedIds: Set<string>;
  onToggleSelected: (id: string) => void;
  onSetSelected: (ids: string[], on: boolean) => void;
  onEdit: (entry: TimesheetEntry) => void;
  onConfirm: (ids: string[]) => void;
  confirmPending: boolean;
  onAttach: (
    entryId: string,
    s: NonNullable<TimesheetEntry["attach_suggestion"]>,
  ) => void;
  attachPending: boolean;
}) {
  const ids = v.entries.map((e) => e.id);
  const allSelected = ids.every((id) => selectedIds.has(id));
  const single = v.punch_count === 1 ? v.entries[0] : null;
  const first = v.entries[0];
  const last = v.entries[v.entries.length - 1];
  const anyManual = v.entries.some((e) => e.is_manual);
  const flagged = isFlagged(v);
  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <>
      <tr
        className={cn(
          "group border-b border-border last:border-0",
          allSelected && "bg-muted/40",
          v.needs_review
            ? "border-l-4 border-l-amber-500 bg-amber-50/70 dark:bg-amber-950/20"
            : flagged &&
                "border-l-4 border-l-orange-300 bg-orange-50/40 dark:border-l-orange-800 dark:bg-orange-950/10",
        )}
      >
        <td className="px-2 py-2.5">
          <input
            type="checkbox"
            aria-label={
              single ? "Select entry" : `Select all ${v.punch_count} clock-ins`
            }
            checked={allSelected}
            onChange={() => onSetSelected(ids, !allSelected)}
          />
        </td>
        {showEmployee && (
          <td className="px-4 py-2.5 font-medium">
            <div className="flex items-center gap-1.5">
              {first.employee_name}
              {anyManual && <ManualBadge />}
            </div>
          </td>
        )}
        <td className="px-4 py-2.5 tabular-nums">
          <div className="flex flex-wrap items-center gap-1.5">
            {formatDateTime(v.clock_in_at, orgTz)}
            <PunchPin
              lat={first.clock_in_lat}
              lng={first.clock_in_lng}
              jobAddress={first.booking_address}
              label="in"
            />
            {!showEmployee && anyManual && <ManualBadge />}
            {v.needs_review && (
              <ReviewBadge autoClosed={v.entries.some((e) => e.auto_closed)} />
            )}
            {v.over_allotted_minutes > 0 && (
              <span
                title={`Ran ${formatDurationMinutes(
                  v.over_allotted_minutes,
                )} past the time allotted for this job. Not necessarily wrong — confirm it before paying.`}
                className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[9px] font-semibold text-orange-800 dark:bg-orange-950/40 dark:text-orange-300"
              >
                +{formatDurationMinutes(v.over_allotted_minutes)}
              </span>
            )}
          </div>
          {!single && (
            <button
              type="button"
              onClick={onToggleExpand}
              aria-expanded={expanded}
              className="mt-1 inline-flex items-center gap-0.5 whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              <Chevron className="h-3 w-3" />
              {v.punch_count} clock-ins
            </button>
          )}
        </td>
        <td className="px-4 py-2.5 tabular-nums">
          {v.is_open ? (
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
              In progress
            </span>
          ) : (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {formatDateTime(v.clock_out_at, orgTz)}
              <PunchPin
                lat={last.clock_out_lat}
                lng={last.clock_out_lng}
                jobAddress={last.booking_address}
                label="out"
              />
              <FarBadge far={farOf(v)} unit={distanceUnit} />
            </span>
          )}
        </td>
        <td className="px-4 py-2.5 tabular-nums">
          <div className="font-medium">
            {v.worked_minutes === 0 && v.is_open
              ? "—"
              : formatDurationMinutes(v.worked_minutes)}
            {v.is_open && v.worked_minutes > 0 && (
              <span className="font-normal text-muted-foreground"> so far</span>
            )}
          </div>
          {v.break_minutes > 0 && (
            <div
              className="whitespace-nowrap text-[10px] text-muted-foreground"
              title="Time between clocking out and clocking back in on this job"
            >
              {formatDurationMinutes(v.break_minutes)} break
            </div>
          )}
        </td>
        <td className="px-4 py-2.5 tabular-nums text-muted-foreground hidden sm:table-cell">
          {v.estimated_minutes ? formatDurationMinutes(v.estimated_minutes) : "—"}
        </td>
        <td className="px-4 py-2.5 hidden sm:table-cell text-muted-foreground">
          {first.client_name ?? categoryLabel(first.work_category)}
          {single?.attach_suggestion && (
            <button
              type="button"
              disabled={attachPending}
              onClick={(e) => {
                e.stopPropagation();
                onAttach(single.id, single.attach_suggestion!);
              }}
              title={
                single.attach_suggestion.candidateCount > 1
                  ? `Best of ${single.attach_suggestion.candidateCount} overlapping jobs`
                  : undefined
              }
              className="mt-1 block rounded-full bg-sky-500/10 px-2 py-0.5 text-left text-[10px] font-medium text-sky-700 hover:bg-sky-500/20 dark:text-sky-400"
            >
              Looks like {single.attach_suggestion.clientName} ·{" "}
              {formatDateTime(single.attach_suggestion.scheduledAt, orgTz)} —
              attach
            </button>
          )}
        </td>
        <td className="px-4 py-2.5 hidden md:table-cell">
          <PunctualityBadge type={v.punctuality} minutes={v.punctuality_minutes} />
        </td>
        <td className="px-4 py-2.5 hidden md:table-cell">
          <CompletionBadge
            type={v.completion}
            minutes={v.completion_diff_minutes}
          />
        </td>
        <td className="px-4 py-2.5 text-right font-medium tabular-nums">
          {formatCurrencyCents(v.earned_cents)}
        </td>
        <td className="px-2 py-2.5 text-right">
          <span className="inline-flex items-center gap-1">
            {flagged && (
              <button
                type="button"
                onClick={() => onConfirm(ids)}
                disabled={confirmPending}
                title="These hours are right — clear the flag"
                className="rounded-md border border-amber-400 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/60"
              >
                Looks good
              </button>
            )}
            <button
              type="button"
              onClick={() => (single ? onEdit(single) : onToggleExpand())}
              aria-label={single ? "Edit entry" : "Show clock-ins to edit"}
              className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
          </span>
        </td>
      </tr>
      {!single &&
        expanded &&
        v.entries.map((e, i) => (
          <tr
            key={e.id}
            className={cn(
              "group border-b border-border bg-muted/20 text-muted-foreground last:border-0",
              selectedIds.has(e.id) && "bg-muted/50",
            )}
          >
            <td className="px-2 py-1.5">
              <input
                type="checkbox"
                aria-label="Select this clock-in"
                checked={selectedIds.has(e.id)}
                onChange={() => onToggleSelected(e.id)}
              />
            </td>
            {showEmployee && <td />}
            <td className="px-4 py-1.5 tabular-nums">
              <div className="flex items-center gap-1.5 pl-3">
                <span aria-hidden>↳</span>
                {formatDateTime(e.clock_in_at, orgTz)}
                <PunchPin
                  lat={e.clock_in_lat}
                  lng={e.clock_in_lng}
                  jobAddress={e.booking_address}
                  label="in"
                />
                {e.is_manual && <ManualBadge />}
                {e.needs_review && <ReviewBadge autoClosed={e.auto_closed} />}
              </div>
            </td>
            <td className="px-4 py-1.5 tabular-nums">
              {e.is_open ? (
                <span className="text-emerald-600 dark:text-emerald-400">
                  In progress
                </span>
              ) : (
                <span className="inline-flex flex-wrap items-center gap-1.5">
                  {formatDateTime(e.clock_out_at, orgTz)}
                  <PunchPin
                    lat={e.clock_out_lat}
                    lng={e.clock_out_lng}
                    jobAddress={e.booking_address}
                    label="out"
                  />
                  <FarBadge far={e.far_clock_out} unit={distanceUnit} />
                </span>
              )}
            </td>
            <td className="px-4 py-1.5 tabular-nums">
              {e.is_open ? "—" : formatDurationMinutes(e.actual_minutes)}
            </td>
            <td className="hidden sm:table-cell" />
            <td className="px-4 py-1.5 text-[10px] hidden sm:table-cell">
              Clock-in {i + 1} of {v.punch_count}
            </td>
            <td className="hidden md:table-cell" />
            <td className="hidden md:table-cell" />
            <td className="px-4 py-1.5 text-right tabular-nums">
              {formatCurrencyCents(e.earned_cents)}
            </td>
            <td className="px-2 py-1.5 text-right">
              <button
                type="button"
                onClick={() => onEdit(e)}
                aria-label="Edit this clock-in"
                className="rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground group-hover:opacity-100"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            </td>
          </tr>
        ))}
    </>
  );
}

export function TimesheetsView({
  entries,
  employees,
  ptoEntries,
  bookings,
  openShifts,
  orgTz,
  distanceUnit,
  from,
  to,
}: {
  entries: TimesheetEntry[];
  employees: Record<string, EmployeeMeta>;
  ptoEntries: PtoEntry[];
  bookings: BookingOption[];
  openShifts: OpenShift[];
  orgTz: string;
  distanceUnit: "km" | "mi";
  from: string;
  to: string;
}) {
  const router = useRouter();
  const [expandedEmp, setExpandedEmp] = useState<string | null>(null);
  const [view, setView] = useState<"summary" | "all">("summary");
  const [localFrom, setLocalFrom] = useState(from);
  const [localTo, setLocalTo] = useState(to);

  // Reseed the date inputs when the WINDOW changes underneath them — the
  // period pager and "Back to current period" navigate client-side, so
  // this component re-renders in place (keeping the expanded row and
  // filters, which is the point) and useState kept the old values: table
  // showing July, boxes still saying August.
  const [seededRange, setSeededRange] = useState(`${from}_${to}`);
  if (seededRange !== `${from}_${to}`) {
    setSeededRange(`${from}_${to}`);
    setLocalFrom(from);
    setLocalTo(to);
  }

  // PTO is deliberately over-fetched (pending + future stay cancellable);
  // totals must count only what OVERLAPS the visible window, or a December
  // vacation shows up in August's pay-period summary — in every period.
  const ptoInWindow = ptoEntries.filter(
    (p) => p.start_date <= to && p.end_date >= from,
  );

  // Browser clock for the "on the clock" elapsed labels: null during SSR
  // (server time in the markup ≠ client time at hydration = React text
  // mismatch), then ticking every minute so the label doesn't freeze.
  const nowTick = useSyncExternalStore<number | null>(subscribeToMinutes, currentMinute, noClockOnServer);

  // Manual-entry dialog state. "create" = fresh entry, "edit" = prefilled
  // for correcting an existing row.
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create");
  const [editingEntry, setEditingEntry] = useState<EditingEntry | null>(null);

  // Bulk-select state — entry IDs currently checked for bulk deletion.
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkPending, setBulkPending] = useState(false);

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function setSelected(ids: string[], on: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  // Visits opened to show their individual clock-ins.
  const [openVisits, setOpenVisits] = useState<Set<string>>(new Set());
  function toggleVisit(key: string) {
    setOpenVisits((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  async function handleBulkDelete() {
    if (selectedIds.size === 0) return;
    if (
      !confirm(
        `Delete ${selectedIds.size} time ${
          selectedIds.size === 1 ? "entry" : "entries"
        }? This can't be undone.`,
      )
    ) {
      return;
    }
    const fd = new FormData();
    selectedIds.forEach((id) => fd.append("ids", id));
    setBulkPending(true);
    try {
      const { bulkDeleteTimeEntriesAction } = await import("./actions");
      const result = await bulkDeleteTimeEntriesAction(fd);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(`Deleted ${result.deleted ?? selectedIds.size} entries.`);
      setSelectedIds(new Set());
      router.refresh();
    } finally {
      setBulkPending(false);
    }
  }

  /** "Now", as a datetime-local string in the ORG's timezone — the format
   *  closeOpenShiftAction expects. The old prompt default used
   *  toISOString(), which is UTC: an Edmonton owner accepting the default
   *  closed shifts six or seven hours in the future. */
  function nowInOrgTz(): string {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: orgTz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const get = (t: string) =>
      parts.find((x) => x.type === t)?.value ?? "00";
    return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
  }

  /** One confirmed tap: end the shift at the current moment. For someone
   *  working right now — the forgotten-clock-out path below still asks
   *  for the real historical end time instead. */
  async function handleClockOutNow(shiftId: string, name: string) {
    if (
      !confirm(
        `Clock ${name} out now? Their shift will end at the current time.`,
      )
    ) {
      return;
    }
    const fd = new FormData();
    fd.set("id", shiftId);
    fd.set("end_at", nowInOrgTz());
    const { closeOpenShiftAction } = await import("./actions");
    const result = await closeOpenShiftAction(fd);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`${name} clocked out`);
    router.refresh();
  }

  async function handleCloseOpenShift(shiftId: string) {
    const endLocal = prompt(
      "End time for this shift (YYYY-MM-DD HH:MM, org timezone):",
      nowInOrgTz().replace("T", " "),
    );
    if (!endLocal) return;
    // Accept both space and T separator; the action's parser handles ISO format.
    const fd = new FormData();
    fd.set("id", shiftId);
    fd.set("end_at", endLocal.replace(" ", "T"));
    const { closeOpenShiftAction } = await import("./actions");
    const result = await closeOpenShiftAction(fd);
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success("Shift closed.");
    router.refresh();
  }

  // Memoized so the minute tick doesn't hand the dialog a fresh array
  // identity on every re-render.
  const employeeList = useMemo(
    () =>
      Object.values(employees).sort((a, b) => a.name.localeCompare(b.name)),
    [employees],
  );

  // Row-level filters applied on top of the date-range page filter.
  const [empFilter, setEmpFilter] = useState<string>("all");
  const [manualOnly, setManualOnly] = useState(false);
  // Banner-driven: show only flagged (needs_review / over-allotted) rows.
  const [reviewOnly, setReviewOnly] = useState(false);
  // One-tap "these capped hours are right" — clears the flag without
  // opening the editor. Same meaning as an edit-save: a human looked.
  // A visit of several punches confirms every one of them: its overrun is
  // measured across all of them, so it only clears when all are looked at.
  const [confirmPending, startConfirm] = useTransition();
  function quickConfirm(ids: string[]) {
    startConfirm(async () => {
      let failed: string | null = null;
      for (const id of ids) {
        const fd = new FormData();
        fd.set("id", id);
        const r = await confirmTimeEntryAction(fd);
        if (!r.ok) failed = r.error;
      }
      if (failed) toast.error(failed);
      else toast.success("Hours confirmed");
      router.refresh();
    });
  }

  const [attachPending, setAttachPending] = useState(false);
  async function handleAttach(
    entryId: string,
    s: NonNullable<TimesheetEntry["attach_suggestion"]>,
  ) {
    setAttachPending(true);
    try {
      const { attachEntryToBookingAction } = await import("./actions");
      const fd = new FormData();
      fd.set("id", entryId);
      fd.set("booking_id", s.bookingId);
      const result = await attachEntryToBookingAction(fd);
      if (result.ok) {
        toast.success(`Attached to ${s.clientName}`);
        router.refresh();
      } else {
        const fix = "fix" in result ? result.fix : undefined;
        toast.error(result.error, fix
          ? { action: { label: fix.label, onClick: () => router.push(fix.href) } }
          : undefined);
      }
    } finally {
      setAttachPending(false);
    }
  }

  // Punches grouped into visits AFTER the row filters (so "manual only"
  // shows the manual punches), then the review filter judges whole visits —
  // a visit's overrun only exists across all of its punches.
  const filteredVisits = groupIntoVisits(
    entries.filter((e) => {
      if (empFilter !== "all" && e.employee_id !== empFilter) return false;
      if (manualOnly && !e.is_manual) return false;
      return true;
    }),
    (iso) => zonedYmd(new Date(iso), orgTz),
  ).filter((v) => !reviewOnly || isFlagged(v));
  // The punches behind the visits on screen — totals and bulk select.
  const filteredEntries = filteredVisits.flatMap((v) => v.entries);

  function openCreate() {
    setDialogMode("create");
    setEditingEntry(null);
    setDialogOpen(true);
  }

  function openEdit(entry: TimesheetEntry) {
    setDialogMode("edit");
    setEditingEntry({
      id: entry.id,
      employee_id: entry.employee_id,
      booking_id: entry.booking_id,
      clock_in_at: entry.clock_in_at,
      clock_out_at: entry.clock_out_at,
      notes: entry.notes,
      needs_review: entry.needs_review,
      auto_closed: entry.auto_closed,
      over_allotted_minutes: entry.over_allotted_minutes,
      expected_end_at: entry.expected_end_at,
      client_name: entry.client_name,
    });
    setDialogOpen(true);
  }

  const summaries = buildSummaries(filteredVisits, employees, ptoInWindow);
  // Everything a visit row or card needs from this screen.
  const visitProps = (v: Visit, showEmployee: boolean) => ({
    visit: v,
    showEmployee,
    orgTz,
    distanceUnit,
    expanded: openVisits.has(v.key),
    onToggleExpand: () => toggleVisit(v.key),
    selectedIds,
    onToggleSelected: toggleSelected,
    onSetSelected: setSelected,
    onEdit: openEdit,
    onConfirm: quickConfirm,
    confirmPending,
    onAttach: handleAttach,
    attachPending,
  });

  const totalBreakMinutes = filteredVisits.reduce(
    (sum, v) => sum + v.break_minutes,
    0,
  );

  const totalHours = Math.round(
    filteredEntries.reduce((sum, e) => sum + e.actual_minutes, 0) / 60,
  );
  const totalEarned = filteredEntries.reduce(
    (sum, e) => sum + e.earned_cents,
    0,
  );
  // Paid PTO hours only — subcontractor unavailability carries no hours.
  // Window-scoped: over-fetched future/pending PTO must not count here.
  const filteredPto =
    empFilter === "all"
      ? ptoInWindow.filter(
          (p) => p.status === "approved" && p.engagement !== "subcontractor",
        )
      : ptoInWindow.filter(
          (p) =>
            p.status === "approved" &&
            p.engagement !== "subcontractor" &&
            p.employee_id === empFilter,
        );
  const totalPtoHours = filteredPto.reduce((sum, p) => sum + p.hours, 0);

  function applyDateRange() {
    router.push(`/app/timesheets?from=${localFrom}&to=${localTo}`);
  }

  // The presets name org-local calendar days, matching the window the server
  // now builds. `toISOString().slice(0, 10)` took the UTC date off the
  // browser's clock, so any evening after 6 PM in Edmonton already asked for
  // tomorrow — "Last 7 days" quietly meant a different week than the label.
  function setPreset(days: number) {
    const now = new Date();
    const end = zonedYmd(now, orgTz);
    const start = zonedYmd(zonedDayStartUtc(now, orgTz, -days), orgTz);
    setLocalFrom(start);
    setLocalTo(end);
    router.push(`/app/timesheets?from=${start}&to=${end}`);
  }

  function downloadReport() {
    const csv = generateCSV(filteredVisits, orgTz);
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    // "timesheet", not "payroll": the file contains BOTH pay systems' hours
    // (see the Pay System column). Paying everyone in it through payroll
    // double-pays the contractor rows — their money moves via statements.
    a.download = `timesheet-report-${from}-to-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {/* ─── Open shifts (forgotten clock-outs) ──────────────── */}
      {/* Capped shifts still need a human. Auto-closing sets clock_out_at,
          which drops the entry out of the open-shift banner below — so
          without this panel the system flagging a bad shift made it LESS
          visible than leaving it open. */}
      {(() => {
        // Two ways in: the cron capped it (needs_review), or the recorded
        // hours simply exceeded what the job allowed. The second is the
        // common case — nobody forgot anything, the job just ran long — and
        // it went completely unsurfaced before.
        const flagged = filteredVisits.filter(isFlagged);
        if (flagged.length === 0) {
          if (!reviewOnly) return null;
          // The filter is on but nothing flagged remains — say so instead
          // of presenting an unexplained empty table.
          return (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3 text-sm">
              <span>All flagged shifts in this range are resolved. 🎉</span>
              <button
                type="button"
                onClick={() => setReviewOnly(false)}
                className="text-xs font-medium underline underline-offset-2"
              >
                Show all entries
              </button>
            </div>
          );
        }
        const hrs =
          flagged.reduce((sum, v) => sum + v.worked_minutes, 0) / 60;
        const cappedCount = flagged.filter((e) => e.needs_review).length;
        const overCount = flagged.filter(
          (e) => !e.needs_review && e.over_allotted_minutes > 0,
        ).length;
        const farCount = flagged.filter((v) => farOf(v) !== null).length;
        return (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-900/40 dark:bg-amber-950/30">
            <div className="flex items-start gap-3">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
              <div className="flex-1 space-y-1">
                <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                  {flagged.length === 1
                    ? "1 shift needs review"
                    : `${flagged.length} shifts need review`}{" "}
                  · {hrs.toFixed(1)}h
                </div>
                <p className="text-xs text-amber-900/80 dark:text-amber-300/80">
                  {cappedCount > 0 && (
                    <>
                      <span className="font-medium">{cappedCount}</span>{" "}
                      {cappedCount === 1 ? "was" : "were"} capped because nobody
                      clocked out — the clock was stopped but the hours have NOT
                      been changed (amber{" "}
                      <span className="font-semibold">REVIEW</span> tag).{" "}
                    </>
                  )}
                  {overCount > 0 && (
                    <>
                      <span className="font-medium">{overCount}</span> ran past
                      the time allotted for the job (orange{" "}
                      <span className="font-semibold">+time</span> tag) —
                      that&rsquo;s not automatically wrong, it just hasn&rsquo;t
                      been confirmed.{" "}
                    </>
                  )}
                  {farCount > 0 && (
                    <>
                      <span className="font-medium">{farCount}</span>{" "}
                      {farCount === 1 ? "was" : "were"} clocked out away from
                      the job (orange{" "}
                      <span className="font-semibold">
                        {distanceUnit} away
                      </span>{" "}
                      tag) — check the end time.{" "}
                    </>
                  )}
                  Confirm or correct each one — everything counted here is
                  inside the dates shown above. Payroll will not run while
                  capped shifts are awaiting review.
                </p>
                <div className="pt-1">
                  {!reviewOnly ? (
                    <button
                      type="button"
                      onClick={() => setReviewOnly(true)}
                      className="rounded-md border border-amber-400 bg-background px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-950/60"
                    >
                      Show only these {flagged.length}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setReviewOnly(false)}
                      className="rounded-md border border-amber-400 bg-background px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:text-amber-200 dark:hover:bg-amber-950/60"
                    >
                      Showing flagged only — show all
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* On the clock RIGHT NOW — status, not an alarm. Calm card, elapsed
          time, and a quiet close link for mistaken punches. */}
      {openShifts.some((s) => !s.overdue) && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/40 dark:bg-emerald-950/20">
          <div className="flex items-start gap-3">
            <span className="mt-1 h-2 w-2 shrink-0 animate-pulse rounded-full bg-emerald-500" />
            <div className="flex-1 space-y-2">
              <div className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                On the clock right now
              </div>
              <ul className="space-y-1.5 text-xs">
                {openShifts
                  .filter((s) => !s.overdue)
                  .map((s) => {
                    const mins =
                      nowTick == null
                        ? null
                        : Math.max(
                            0,
                            Math.round(
                              (nowTick - new Date(s.clock_in_at).getTime()) /
                                60_000,
                            ),
                          );
                    const elapsed =
                      mins == null
                        ? null
                        : `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
                    return (
                      <li
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/60 px-2.5 py-1.5 dark:bg-black/20"
                      >
                        <span className="text-emerald-900 dark:text-emerald-200">
                          <span className="font-medium">{s.employee_name}</span>
                          <span className="ml-1.5 text-emerald-700 dark:text-emerald-300">
                            since {formatDateTime(s.clock_in_at, orgTz)}
                            {elapsed && (
                              <>
                                {" "}
                                · <span className="tabular-nums">{elapsed}</span>
                              </>
                            )}
                          </span>
                          {s.client_name && (
                            <span className="ml-1.5 text-emerald-700 dark:text-emerald-300">
                              · {s.client_name}
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleClockOutNow(s.id, s.employee_name)
                          }
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                        >
                          <Clock className="h-3.5 w-3.5" />
                          Clock {s.employee_name} out
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </div>
          </div>
        </div>
      )}

      {openShifts.some((s) => s.overdue) && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 dark:border-amber-900/40 dark:bg-amber-950/30">
          <div className="flex items-start gap-3">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
            <div className="flex-1 space-y-2">
              <div className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                {openShifts.filter((s) => s.overdue).length === 1
                  ? "1 forgotten clock-out"
                  : `${openShifts.filter((s) => s.overdue).length} forgotten clock-outs`}
              </div>
              <p className="text-xs text-amber-900/80 dark:text-amber-300/80">
                These employees clocked in but never clocked out. Each open
                shift inflates payroll until you close it.
              </p>
              <ul className="space-y-1.5 text-xs">
                {openShifts.filter((s) => s.overdue).map((s) => (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-white/60 px-2.5 py-1.5 dark:bg-black/20"
                  >
                    <span className="text-amber-900 dark:text-amber-200">
                      <span className="font-medium">{s.employee_name}</span>
                      <span className="ml-1.5 text-amber-700 dark:text-amber-300">
                        clocked in {formatDateTime(s.clock_in_at, orgTz)}
                      </span>
                      {s.client_name && (
                        <span className="ml-1.5 text-amber-700 dark:text-amber-300">
                          · {s.client_name}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCloseOpenShift(s.id)}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-700 px-2 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
                    >
                      Close shift
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* ─── Bulk selection bar (shown only when at least 1 row selected) ─ */}
      {selectedIds.size > 0 && (
        <div className="sticky top-2 z-10 flex items-center justify-between gap-3 rounded-lg border border-foreground/20 bg-foreground px-4 py-2.5 text-background shadow-lg">
          <span className="text-sm font-medium">
            {selectedIds.size} selected
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs underline-offset-2 hover:underline"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={handleBulkDelete}
              disabled={bulkPending}
              className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Trash2 className="h-3 w-3" />
              {bulkPending ? "Deleting…" : "Delete selected"}
            </button>
          </div>
        </div>
      )}

      {/* ─── Date range picker ─────────────────────────────── */}
      <div className="flex flex-wrap items-end gap-3">
        {/* items-end, not center: the siblings are label+input stacks, so
            centering floated the Apply button above the input row. */}
        {/* flex-wrap and shrinkable inputs, or the Apply button leaves the
            screen. Two native date inputs at 16px plus the button need ~435px;
            a phone has 375. The outer row wrapped, this one did not, so the
            button sat from x=374 to x=451 on a 375px viewport — about one
            pixel of it visible, nothing to tap, and the page scrolling
            sideways to reach it. It read as a dead button. */}
        <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          <div className="min-w-0 flex-1 sm:flex-none">
            <label className="text-xs font-medium text-muted-foreground">
              From
            </label>
            <input
              type="date"
              value={localFrom}
              onChange={(e) => setLocalFrom(e.target.value)}
              className="block h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-base sm:w-auto"
            />
          </div>
          <div className="min-w-0 flex-1 sm:flex-none">
            <label className="text-xs font-medium text-muted-foreground">
              To
            </label>
            <input
              type="date"
              value={localTo}
              onChange={(e) => setLocalTo(e.target.value)}
              className="block h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-base sm:w-auto"
            />
          </div>
          <div className="flex shrink-0 items-end">
            <button
              type="button"
              onClick={applyDateRange}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
            >
              <CalendarRange className="h-3.5 w-3.5" />
              Apply
            </button>
          </div>
        </div>
        <div className="flex gap-1">
          {[
            { label: "7d", days: 7 },
            { label: "14d", days: 14 },
            { label: "30d", days: 30 },
            { label: "90d", days: 90 },
          ].map((p) => (
            <button
              key={p.days}
              type="button"
              onClick={() => setPreset(p.days)}
              className="h-8 rounded-lg border border-input px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition-opacity hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            Log hours
          </button>
          <button
            type="button"
            onClick={downloadReport}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* ─── Summary cards ─────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Total hours</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {totalHours}h
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Total earnings</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {formatCurrencyCents(totalEarned)}
          </div>
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">Shifts</div>
          <div className="mt-1 text-xl font-semibold tabular-nums">
            {/* Same population as the hours/earnings cards beside it. One
                per job per day — clocking out for a break and back in is
                still one shift. */}
            {filteredVisits.length}
          </div>
          {filteredEntries.length > filteredVisits.length && (
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {filteredEntries.length} clock-ins
              {totalBreakMinutes > 0 &&
                ` · ${formatDurationMinutes(totalBreakMinutes)} on break`}
            </div>
          )}
        </div>
        <div className="rounded-xl border border-border bg-card px-4 py-3">
          <div className="text-xs text-muted-foreground">PTO hours</div>
          <div className="mt-1 text-xl font-semibold tabular-nums flex items-center gap-1.5">
            <Palmtree className="h-4 w-4 text-amber-500" />
            {totalPtoHours}h
          </div>
        </div>
      </div>

      {/* ─── Row filters ───────────────────────────────────── */}
      {employeeList.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs font-medium text-muted-foreground whitespace-nowrap">
              Employee
            </label>
            <select
              value={empFilter}
              onChange={(e) => setEmpFilter(e.target.value)}
              className="h-8 rounded-lg border border-input bg-transparent px-2.5 text-xs"
            >
              <option value="all">All employees</option>
              {employeeList.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs font-medium text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={manualOnly}
              onChange={(e) => setManualOnly(e.target.checked)}
              className="h-3.5 w-3.5 rounded"
            />
            Manual entries only
          </label>
          {(empFilter !== "all" || manualOnly) && (
            <button
              type="button"
              onClick={() => {
                setEmpFilter("all");
                setManualOnly(false);
              }}
              className="text-xs text-primary underline-offset-4 hover:underline"
            >
              Clear filters
            </button>
          )}
        </div>
      )}

      {/* ─── PTO approval panel (pending requests) ─────────── */}
      <PtoApprovalPanel requests={ptoEntries} />

      {/* ─── View toggle ───────────────────────────────────── */}
      <div className="flex gap-1 rounded-lg bg-muted p-1 w-fit">
        <button
          type="button"
          onClick={() => setView("summary")}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            view === "summary"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          By employee
        </button>
        <button
          type="button"
          onClick={() => setView("all")}
          className={cn(
            "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            view === "all"
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          All entries
        </button>
      </div>

      {filteredEntries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-5 py-14 text-center text-sm text-muted-foreground">
          <p>
            {entries.length === 0
              ? "No time entries in this period."
              : "No entries match the current filters."}
          </p>
          {entries.length === 0 && (
            <button
              type="button"
              onClick={openCreate}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-xs font-medium text-background transition-opacity hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" />
              Log hours manually
            </button>
          )}
        </div>
      ) : view === "summary" ? (
        <div className="space-y-2">
          {summaries.map((emp) => {
            const isExpanded = expandedEmp === emp.id;
            // FILTERED entries — the header's totals come from the same
            // set, and the select-all below feeds bulk delete: with the
            // unfiltered list, "manual entries only" + select-all queued
            // every shift the person had for deletion.
            const empVisits = filteredVisits.filter(
              (v) => v.employee_id === emp.id,
            );
            const empEntries = empVisits.flatMap((v) => v.entries);
            const hours = Math.floor(emp.totalMinutes / 60);
            const mins = emp.totalMinutes % 60;
            const empPto = ptoEntries.filter(
              (p) => p.employee_id === emp.id && p.status === "approved",
            );

            return (
              <div
                key={emp.id}
                className="rounded-xl border border-border bg-card overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedEmp(isExpanded ? null : emp.id)}
                  className="flex w-full items-center gap-4 px-4 py-3.5 text-left transition-colors hover:bg-muted/50"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
                    <User className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm">{emp.name}</span>
                      {emp.openShift && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                          Clocked in
                        </span>
                      )}
                      {emp.lateCount > 0 && (
                        <span className="text-[10px] text-red-500 font-medium">
                          {emp.lateCount} late
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                      <span>
                        {emp.shiftCount} shift{emp.shiftCount !== 1 ? "s" : ""}
                      </span>
                      {emp.breakMinutes > 0 && (
                        <span title="Time between clocking out and clocking back in on the same job">
                          {formatDurationMinutes(emp.breakMinutes)} break
                        </span>
                      )}
                      {emp.otherMinutes > 0 && (
                        <span>
                          {Math.round((emp.jobMinutes / 60) * 10) / 10}h jobs ·{" "}
                          <span className="text-violet-600 dark:text-violet-300">
                            {Math.round((emp.otherMinutes / 60) * 10) / 10}h
                            other
                          </span>
                        </span>
                      )}
                      <span>{formatCurrencyCents(emp.earnedCents)}</span>
                      {emp.ptoHours > 0 && (
                        <span className="text-amber-600 dark:text-amber-400">
                          {emp.ptoHours}h PTO
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-semibold tabular-nums">
                      {hours}h {mins > 0 ? `${mins}m` : ""}
                    </div>
                  </div>
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                </button>

                {isExpanded && (
                  <div className="border-t border-border">
                    {/* PTO rows */}
                    {empPto.length > 0 && (
                      <div className="border-b border-border bg-amber-50/50 dark:bg-amber-950/10 px-4 py-2">
                        <div className="text-xs font-medium text-amber-700 dark:text-amber-400 mb-1">
                          <Palmtree className="inline h-3 w-3 mr-1" />
                          Time off
                        </div>
                        {empPto.map((p) => (
                          <div
                            key={p.id}
                            className="text-xs text-muted-foreground"
                          >
                            {p.start_date} — {p.end_date} ({p.hours}h)
                            {p.reason ? ` · ${p.reason}` : ""}
                          </div>
                        ))}
                      </div>
                    )}
                    {/* Phones: cards. Tablet and up: the table. */}
                    <ul className="divide-y divide-border md:hidden">
                      {empVisits.map((v) => (
                        <VisitCard key={v.key} {...visitProps(v, false)} />
                      ))}
                    </ul>
                    {/* Shifts table */}
                    <div className="hidden overflow-x-auto md:block">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                            <th className="px-2 py-2 text-left font-medium w-6">
                              <input
                                type="checkbox"
                                aria-label="Select all entries for this employee"
                                onChange={(e) => {
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) {
                                      for (const r of empEntries)
                                        next.add(r.id);
                                    } else {
                                      for (const r of empEntries)
                                        next.delete(r.id);
                                    }
                                    return next;
                                  });
                                }}
                                checked={
                                  empEntries.length > 0 &&
                                  empEntries.every((r) => selectedIds.has(r.id))
                                }
                              />
                            </th>
                            <th className="px-4 py-2 text-left font-medium">
                              Clock in
                            </th>
                            <th className="px-4 py-2 text-left font-medium">
                              Clock out
                            </th>
                            <th className="px-4 py-2 text-left font-medium">
                              Actual
                            </th>
                            <th className="px-4 py-2 text-left font-medium hidden sm:table-cell">
                              Est.
                            </th>
                            <th className="px-4 py-2 text-left font-medium hidden sm:table-cell">
                              Client
                            </th>
                            <th className="px-4 py-2 text-left font-medium hidden md:table-cell">
                              Arrival
                            </th>
                            <th className="px-4 py-2 text-left font-medium hidden md:table-cell">
                              Speed
                            </th>
                            <th className="px-4 py-2 text-right font-medium">
                              Earned
                            </th>
                            <th className="w-10" />
                          </tr>
                        </thead>
                        <tbody>
                          {empVisits.map((v) => (
                            <VisitRows
                              key={v.key}
                              visit={v}
                              showEmployee={false}
                              orgTz={orgTz}
                              distanceUnit={distanceUnit}
                              expanded={openVisits.has(v.key)}
                              onToggleExpand={() => toggleVisit(v.key)}
                              selectedIds={selectedIds}
                              onToggleSelected={toggleSelected}
                              onSetSelected={setSelected}
                              onEdit={openEdit}
                              onConfirm={quickConfirm}
                              confirmPending={confirmPending}
                              onAttach={handleAttach}
                              attachPending={attachPending}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <ul className="divide-y divide-border md:hidden">
            {filteredVisits.map((v) => (
              <VisitCard key={v.key} {...visitProps(v, true)} />
            ))}
          </ul>
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border bg-muted/30 text-muted-foreground">
                  <th className="px-2 py-2.5 text-left font-medium w-6">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      onChange={(e) => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) {
                            for (const r of filteredEntries) next.add(r.id);
                          } else {
                            for (const r of filteredEntries) next.delete(r.id);
                          }
                          return next;
                        });
                      }}
                      checked={
                        filteredEntries.length > 0 &&
                        filteredEntries.every((r) => selectedIds.has(r.id))
                      }
                    />
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium">
                    Employee
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium">
                    Clock in
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium">
                    Clock out
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium">Actual</th>
                  <th className="px-4 py-2.5 text-left font-medium hidden sm:table-cell">
                    Est.
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium hidden sm:table-cell">
                    Client
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium hidden md:table-cell">
                    Arrival
                  </th>
                  <th className="px-4 py-2.5 text-left font-medium hidden md:table-cell">
                    Speed
                  </th>
                  <th className="px-4 py-2.5 text-right font-medium">Earned</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {filteredVisits.map((v) => (
                  <VisitRows
                    key={v.key}
                    visit={v}
                    showEmployee={true}
                    orgTz={orgTz}
                    distanceUnit={distanceUnit}
                    expanded={openVisits.has(v.key)}
                    onToggleExpand={() => toggleVisit(v.key)}
                    selectedIds={selectedIds}
                    onToggleSelected={toggleSelected}
                    onSetSelected={setSelected}
                    onEdit={openEdit}
                    onConfirm={quickConfirm}
                    confirmPending={confirmPending}
                    onAttach={handleAttach}
                    attachPending={attachPending}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <ManualEntryDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={dialogMode}
        editing={editingEntry}
        employees={employeeList}
        bookings={bookings}
        orgTz={orgTz}
      />
    </div>
  );
}
