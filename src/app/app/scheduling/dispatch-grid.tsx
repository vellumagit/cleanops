"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useUrlSelection } from "@/components/use-url-selection";
import { useRouter } from "next/navigation";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  type DraggableSyntheticListeners,
} from "@dnd-kit/core";
import { toast } from "sonner";
import { GripVertical, Plus, ChevronDown, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatusBadge, bookingStatusTone } from "@/components/status-badge";
import { humanizeEnum } from "@/lib/format";
import { rescheduleBookingAction } from "./actions";
import { showRefusedDrop } from "./refused-drop";
import { orderCrewByWorkload } from "./crew-order";
import type {
  AvailabilityByEmployee,
  ScheduleBooking,
  ScheduleEmployee,
} from "./data";
import { windowLengthLabel, windowMinutes } from "./job-window";
import {
  availabilityWindowsFor,
  formatAvailabilityWindows,
} from "./availability-windows";
import { BookingQuickView } from "./booking-quick-view";
import { toneForBooking, toneForEmployee, type ColorBy } from "./color";
import { computeSplitCue, type SplitCue } from "./split-cue";
import type { BookingWarning } from "@/app/app/bookings/booking-warnings";
import { WarningDot, WarningProvider } from "./warning-dot";
import { dragIdFor, readDragInfo } from "./drag-crew";
import { dateKey, formatHourLabel, minutesOfDay, pad2 } from "./time-axis";
import { minutesBeforeMidnight } from "@/lib/calendar-placement";

/**
 * Dispatch view: single-day, time-of-day axis, employee columns.
 *
 *   Y-axis: 00:00 → 23:59 in 30-min slots (SLOT_PX pixels each)
 *   X-axis: one column per employee
 *   Bookings: absolutely positioned within the employee column based on
 *             their start time; height = duration. Click to open quick
 *             view, drag by the grip to move time / employee.
 *   Empty slots: clicking jumps to /app/bookings/new with the (employee,
 *                datetime) pre-filled so a new booking lands exactly
 *                where the owner clicked.
 *   Conflicts: bookings that overlap another booking on the SAME
 *              employee get a red border. Informational — the server
 *              still blocks hard conflict drops, but same-employee
 *              overlaps that arrived by other means (import, edit,
 *              cron) surface visually.
 */

const SLOT_MINUTES = 30;
const SLOT_PX = 40; // 30 min = 40px → hour = 80px
const SLOTS_PER_DAY = 48; // 24h × 2
const DAY_HEIGHT_PX = SLOTS_PER_DAY * SLOT_PX;

export function DispatchGrid({
  /** YYYY-MM-DD for the day this view renders. */
  date,
  bookings,
  employees,
  canEdit,
  /** Owner/admin/manager. Wider than canEdit (which gates drag-reschedule),
   *  matching setBookingStatusAction and the bookings list. */
  canEditStatus = false,
  tz,
  offDays = {},
  availability = {},
  holidays = {},
  colorBy = "employee",
  warnings = {},
}: {
  date: string;
  bookings: ScheduleBooking[];
  employees: ScheduleEmployee[];
  canEdit: boolean;
  canEditStatus?: boolean;
  tz: string;
  /** Employee → YYYY-MM-DD list they're off. If the current `date` is
   *  in an employee's list, their whole column is visually shaded +
   *  flagged in the header so the owner sees at a glance. */
  offDays?: Record<string, string[]>;
  /** Declared working windows per employee — shown in the column
   *  header so the dispatcher sees submitted availability at a glance. */
  availability?: AvailabilityByEmployee;
  /** YMD → statutory holiday name(s), from the org's holiday region. */
  holidays?: Record<string, string>;
  /** Card accent color rule. Header dots always reflect employee idx
   *  regardless — switching by service/client/status only changes the
   *  card left border. */
  colorBy?: ColorBy;
  /** booking id → warnings, computed once by the shell. */
  warnings?: Record<string, BookingWarning[]> | Map<string, BookingWarning[]>;
}) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [activeId, setActiveId] = useState<string | null>(null);
  // In the URL, not component state: an open panel is somewhere you can
  // go Back from, and somewhere you can send a link to.
  const [quickViewId, setQuickViewId] = useUrlSelection("booking");
  const scrollRef = useRef<HTMLDivElement>(null);
  const didInitialScroll = useRef(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  const bookingById = useMemo(
    () => new Map(bookings.map((b) => [b.id, b])),
    [bookings],
  );

  // Set of employee ids who are off on the currently-viewed date. We
  // flatten once up front so the per-column render is O(1).
  const offEmployeeIds = useMemo(() => {
    const s = new Set<string>();
    for (const [empId, dates] of Object.entries(offDays)) {
      if (dates.includes(date)) s.add(empId);
    }
    return s;
  }, [offDays, date]);

  // Bucket bookings by employee, filtered to the day we're rendering.
  // Iterate every assignee (primary + additional crew from
  // booking_assignees) so shared jobs appear in each of their columns,
  // not just the primary's.
  const bookingsByEmployee = useMemo(() => {
    const map = new Map<string, ScheduleBooking[]>();
    for (const b of bookings) {
      if (dateKey(new Date(b.scheduled_at), tz) !== date) continue;
      const assignees = b.all_assignee_ids?.length
        ? b.all_assignee_ids
        : b.assigned_to
          ? [b.assigned_to]
          : [];
      for (const empId of assignees) {
        const arr = map.get(empId) ?? [];
        arr.push(b);
        map.set(empId, arr);
      }
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    }
    return map;
  }, [bookings, date, tz]);

  // membership_id → display name, for split-shift handoff labels on cards.
  const nameById = useMemo(
    () => new Map(employees.map((e) => [e.id, e.name])),
    [employees],
  );

  // The red border reads off the same warnings the dot and the bookings list
  // use. This view used to re-derive overlaps itself, which is how the two
  // surfaces ended up disagreeing about the same morning — and the shared
  // engine sees the whole week, so a job overlapping one on an adjacent day
  // is caught too.
  const conflictIds = useMemo(() => {
    const flagged = new Set<string>();
    const entries =
      warnings instanceof Map ? warnings.entries() : Object.entries(warnings);
    for (const [id, list] of entries) {
      if (list.some((w) => w.code === "double_booked")) flagged.add(id);
    }
    return flagged;
  }, [warnings]);

  // Auto-scroll to ~6 AM on mount (cleaning shifts start early). Or to
  // 2h before the current time when viewing today.
  useEffect(() => {
    if (didInitialScroll.current) return;
    const el = scrollRef.current;
    if (!el) return;
    const today = dateKey(new Date(), tz);
    const anchorHour =
      date === today ? Math.max(0, new Date().getHours() - 1) : 6;
    el.scrollTop = anchorHour * 2 * SLOT_PX;
    didInitialScroll.current = true;
  }, [date, tz]);

  function handleDragStart(event: DragStartEvent) {
    setActiveId(readDragInfo(event.active).bookingId);
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    const { active, over } = event;
    if (!over) return;
    // Whose card moved, not just which booking — see drag-crew.ts.
    const { bookingId, fromMember } = readDragInfo(active);
    const target = parseDroppableId(String(over.id));
    if (!target) return;

    const booking = bookingById.get(bookingId);
    if (!booking) return;

    if (target.kind === "unassigned") {
      if (fromMember == null) return; // already there
      startTransition(async () => {
        const result = await rescheduleBookingAction(
          bookingId,
          null,
          date,
          undefined,
          fromMember,
        );
        if (result.ok) {
          toast.success("Moved to unassigned");
          router.refresh();
        } else {
          toast.error(result.error);
        }
      });
      return;
    }

    // Slot drop: (employee, HH:MM). No-op when it's already there.
    const currentMin = minutesOfDay(booking.scheduled_at, tz);
    const currentHH = `${pad2(Math.floor(currentMin / 60))}:${pad2(currentMin % 60)}`;
    // Against the lane the card came FROM: a team job is in every crew
    // member's column, not just the first person's.
    if (
      fromMember === target.employeeId &&
      currentHH === target.time &&
      dateKey(new Date(booking.scheduled_at), tz) === date
    ) {
      return;
    }

    const drop = (confirmOverlap?: string) =>
      startTransition(async () => {
        const result = await rescheduleBookingAction(
          bookingId,
          target.employeeId,
          date,
          target.time,
          fromMember,
          confirmOverlap,
        );
        if (result.ok) {
          if (result.notice) toast.warning(result.notice);
          else toast.success(confirmOverlap ? "Rescheduled, double-booked" : "Rescheduled");
          router.refresh();
        } else {
          showRefusedDrop(result, drop);
        }
      });
    drop();
  }

  function handleSlotClick(employeeId: string, minutesFromMidnight: number) {
    if (!canEdit) return;
    const h = Math.floor(minutesFromMidnight / 60);
    const m = minutesFromMidnight % 60;
    const hhmm = `${pad2(h)}:${pad2(m)}`;
    // A WALL CLOCK, with no timezone on it — the owner pointed at the 2 PM
    // row and the form must say 2 PM. It used to carry a "Z", which made the
    // new-booking page read it as a UTC instant and re-render it in the org's
    // timezone: click 2 PM in Edmonton, get a form pre-filled 8:00 AM.
    const wallClock = `${date}T${hhmm}`;
    router.push(
      `/app/bookings/new?assigned_to=${employeeId}&scheduled_at=${encodeURIComponent(wallClock)}`,
    );
  }

  const activeBooking = activeId ? (bookingById.get(activeId) ?? null) : null;

  // Same problem as the week grid, rotated 90°: one COLUMN per active member
  // at minmax(140px, 1fr) is ~2,240px of sideways scroll on a 16-person crew,
  // for a day where two or three people work. Columns holding work come
  // first; the rest hide behind one control. See crew-order.ts.
  const crew = useMemo(
    () => orderCrewByWorkload(employees, bookings),
    [employees, bookings],
  );

  const [idleOpen, setIdleOpen] = useState(false);

  // An idle column is a drop target — dragging a job onto someone who isn't
  // working yet is how an unassigned shift gets filled — so a drag in flight
  // forces them visible and they hide again on drop.
  const idleVisible = idleOpen || activeId !== null;

  // Everything below renders from this list, not `employees`: both grid
  // templates and both column maps have to agree on the count or the header
  // drifts out of line with the body.
  const shownEmployees =
    crew.partitioned && !idleVisible
      ? crew.working
      : [...crew.working, ...crew.idle];

  return (
    <WarningProvider warnings={warnings}>
      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {/* Statutory holiday for the viewed day — a label, not a block. */}
          {holidays[date] && (
            <div className="border-b border-border bg-violet-500/10 px-3 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300">
              {holidays[date]}
            </div>
          )}
          {/* Hidden-column disclosure. It sits ABOVE the scroller rather than
              being a column of its own: a trailing "+12" column would be off
              the right edge on exactly the narrow screens this exists to fix,
              so the control would be hidden behind the scroll it is meant to
              remove. */}
          {crew.partitioned && (
            <button
              type="button"
              onClick={() => setIdleOpen((o) => !o)}
              aria-expanded={idleVisible}
              className="flex w-full items-center gap-1.5 border-b border-border bg-muted/30 px-3 py-2 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              {idleVisible ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              )}
              {idleVisible
                ? `Hide ${crew.idle.length} with nothing scheduled`
                : `${crew.idle.length} others — nothing scheduled today`}
              {!idleVisible && canEdit && (
                <span className="ml-1 font-normal text-muted-foreground/70">
                  · drag a job here to assign one
                </span>
              )}
            </button>
          )}
          {/* ONE scroller for both axes. The header used to live OUTSIDE the
              scroll container inside an overflow-hidden card: the body could
              scroll sideways while the names stayed frozen, so on any screen
              too narrow for every column (a phone at 3 employees, a laptop at
              8) column 3's jobs rendered under column 1's name. Sticky header
              + sticky time gutter keep both readable on either axis. The
              w-max/min-w-full wrapper makes both grids resolve their columns
              over the same width so header and body can never drift. */}
          <div ref={scrollRef} className="max-h-[72vh] overflow-auto">
            <div className="w-max min-w-full">
              {/* Header row — employee names, sticky above the time grid */}
              <div
                className="sticky top-0 z-30 grid border-b border-border bg-card"
                style={{
                  gridTemplateColumns: `60px repeat(${Math.max(shownEmployees.length, 1)}, minmax(140px, 1fr))`,
                }}
              >
                <div className="sticky left-0 z-40 border-r border-border bg-card px-2 py-2 text-[10px] uppercase tracking-wide text-muted-foreground">
                  Time
                </div>
                {employees.length === 0 ? (
                  <div className="px-4 py-2 text-sm text-muted-foreground">
                    No active employees.
                  </div>
                ) : (
                  shownEmployees.map((emp, idx) => {
                    const isOff = offEmployeeIds.has(emp.id);
                    const windows = isOff
                      ? []
                      : availabilityWindowsFor(availability[emp.id], date);
                    return (
                      <div
                        key={emp.id}
                        className={cn(
                          "border-r border-border px-3 py-2 last:border-r-0",
                          isOff && "bg-muted",
                        )}
                      >
                        {/* max-w keeps a long name or a two-window availability
                            string from inflating this column's max-content
                            width under the w-max wrapper. */}
                        <div className="flex max-w-[220px] items-center gap-2">
                          <span
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: toneForEmployee(idx) }}
                          />
                          <span
                            className={cn(
                              "truncate text-sm font-medium",
                              isOff && "text-muted-foreground line-through",
                            )}
                          >
                            {emp.name}
                          </span>
                        </div>
                        <p className="mt-0.5 max-w-[220px] truncate text-[10px] text-muted-foreground">
                          {isOff
                            ? "Off today"
                            : `${bookingsByEmployee.get(emp.id)?.length ?? 0} jobs`}
                          {windows.length > 0 && (
                            <span
                              className="text-emerald-700 dark:text-emerald-400"
                              title="Availability submitted by the employee"
                            >
                              {" · "}
                              {formatAvailabilityWindows(windows)}
                            </span>
                          )}
                        </p>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Time grid */}
              <div
                className="relative grid"
                style={{
                  gridTemplateColumns: `60px repeat(${Math.max(shownEmployees.length, 1)}, minmax(140px, 1fr))`,
                  height: DAY_HEIGHT_PX,
                }}
              >
                {/* Time gutter — sticky through horizontal scroll so the hour
                    labels never leave the screen */}
                <div className="sticky left-0 z-20 border-r border-border bg-card">
                  {Array.from({ length: 24 }, (_, hour) => (
                    <div
                      key={hour}
                      className="absolute right-1.5 text-[10px] leading-none text-muted-foreground"
                      style={{ top: hour * 2 * SLOT_PX }}
                    >
                      {hour === 0 ? (
                        <span className="block pt-0.5">
                          {formatHourLabel(hour)}
                        </span>
                      ) : (
                        <span className="block -translate-y-1/2 rounded bg-card px-1">
                          {formatHourLabel(hour)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {/* Employee columns */}
                {shownEmployees.map((emp, idx) => (
                  <EmployeeColumn
                    key={emp.id}
                    employee={emp}
                    laneIdx={idx}
                    bookings={bookingsByEmployee.get(emp.id) ?? []}
                    conflictIds={conflictIds}
                    canEdit={canEdit}
                    tz={tz}
                    date={date}
                    isOff={offEmployeeIds.has(emp.id)}
                    onQuickView={setQuickViewId}
                    onSlotClick={handleSlotClick}
                    colorBy={colorBy}
                    nameById={nameById}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        <DragOverlay>
          {activeBooking ? (
            <div className="rounded-md border border-border bg-background px-2 py-1.5 text-xs shadow-lg ring-2 ring-primary">
              <div className="font-semibold">{activeBooking.client_name}</div>
              <div className="text-muted-foreground">
                {windowLengthLabel(activeBooking)}
              </div>
            </div>
          ) : null}
        </DragOverlay>

        <BookingQuickView
          booking={quickViewId ? (bookingById.get(quickViewId) ?? null) : null}
          employees={employees}
          open={!!quickViewId}
          onOpenChange={(o) => !o && setQuickViewId(null)}
          tz={tz}
          canEditStatus={canEditStatus}
        />
      </DndContext>
    </WarningProvider>
  );
}

type DropTarget =
  { kind: "cell"; employeeId: string; time: string } | { kind: "unassigned" };

function parseDroppableId(id: string): DropTarget | null {
  if (id === "unassigned") return { kind: "unassigned" };
  if (id.startsWith("slot:")) {
    const [, employeeId, time] = id.split(":");
    const [h, m] = time?.split("-") ?? [];
    if (employeeId && h && m) {
      return { kind: "cell", employeeId, time: `${h}:${m}` };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Employee column — droppable slots + absolutely-positioned booking cards
// ---------------------------------------------------------------------------

function EmployeeColumn({
  employee,
  laneIdx,
  bookings,
  conflictIds,
  canEdit,
  tz,
  date,
  isOff,
  onQuickView,
  onSlotClick,
  colorBy,
  nameById,
}: {
  employee: ScheduleEmployee;
  laneIdx: number;
  bookings: ScheduleBooking[];
  conflictIds: Set<string>;
  canEdit: boolean;
  tz: string;
  date: string;
  /** Employee is off today — whole column gets a striped background
   *  + the header says "Off today". Slots are still droppable (server
   *  is the source of truth on whether the drop is allowed). */
  isOff: boolean;
  onQuickView: (id: string) => void;
  onSlotClick: (employeeId: string, minutes: number) => void;
  colorBy: ColorBy;
  /** membership_id → display name, for split-shift handoff labels. */
  nameById: Map<string, string>;
}) {
  return (
    <div
      className={cn(
        "relative border-r border-border last:border-r-0",
        isOff &&
          "bg-[repeating-linear-gradient(45deg,transparent,transparent_10px,rgba(0,0,0,0.04)_10px,rgba(0,0,0,0.04)_20px)] dark:bg-[repeating-linear-gradient(45deg,transparent,transparent_10px,rgba(255,255,255,0.04)_10px,rgba(255,255,255,0.04)_20px)]",
      )}
    >
      {/* Slot grid — lines every 30 min, thicker every hour */}
      {Array.from({ length: SLOTS_PER_DAY }, (_, slotIdx) => {
        const minutes = slotIdx * SLOT_MINUTES;
        const h = Math.floor(minutes / 60);
        const m = minutes % 60;
        return (
          <DroppableSlot
            key={slotIdx}
            employeeId={employee.id}
            time={`${pad2(h)}-${pad2(m)}`}
            canEdit={canEdit}
            isHourStart={m === 0}
            onClick={() => onSlotClick(employee.id, minutes)}
          />
        );
      })}

      {/* Absolutely-positioned booking cards. Rendered after slots so
          they sit on top in the DOM and catch clicks before the slot
          beneath them. */}
      {bookings.map((b) => {
        // SCHEDULER GRID = OWNER VIEW. Always show the BOOKING's overall
        // time + duration in every assigned employee's lane. The
        // segment-specific times (this employee starts at X, that one
        // takes over at Y) live in the popup's CREW section — that's
        // where granularity belongs. Earlier the grid placed each card
        // at the employee's segment start, which surprised owners who
        // expected "this is a 9am job" to always show as 9am.
        const startMin = minutesOfDay(b.scheduled_at, tz);
        const top = (startMin / SLOT_MINUTES) * SLOT_PX;
        // A visit that runs past midnight stops at the bottom of the day
        // and says when it ends. It used to carry on into blank space below
        // the last hour.
        // The crew's shared window, not the hours entered: six hours with two
        // cleaners is a three-hour block (job-window.ts).
        const shownMinutes = windowMinutes(b);
        const onThisDay = minutesBeforeMidnight(startMin, shownMinutes);
        const runsPastMidnight = onThisDay < shownMinutes;
        const height = runsPastMidnight
          ? (onThisDay / SLOT_MINUTES) * SLOT_PX
          : Math.max(
              (shownMinutes / SLOT_MINUTES) * SLOT_PX,
              SLOT_PX, // at least 1 slot so short jobs are clickable
            );
        return (
          <PositionedBooking
            key={b.id}
            fromMember={employee.id}
            booking={b}
            top={top}
            height={height}
            tz={tz}
            tone={toneForBooking(b, colorBy, laneIdx)}
            canEdit={canEdit}
            hasConflict={conflictIds.has(b.id)}
            onQuickView={onQuickView}
            splitCue={computeSplitCue(b, employee.id, nameById)}
            endsNextDay={runsPastMidnight}
          />
        );
      })}

      {/* Unused but keeps `date` on the hook dependency if we later want
          per-column empty-state UI. */}
      {bookings.length === 0 && (
        <div
          className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0"
          aria-hidden
        >
          {date}
        </div>
      )}
    </div>
  );
}

function DroppableSlot({
  employeeId,
  time,
  canEdit,
  isHourStart,
  onClick,
}: {
  employeeId: string;
  time: string; // "HH-MM"
  canEdit: boolean;
  isHourStart: boolean;
  onClick: () => void;
}) {
  const id = `slot:${employeeId}:${time}`;
  const { setNodeRef, isOver } = useDroppable({ id, disabled: !canEdit });

  return (
    <div
      ref={setNodeRef}
      onClick={canEdit ? onClick : undefined}
      className={cn(
        "group relative",
        isHourStart ? "border-t border-border" : "border-t border-border/30",
        canEdit && "cursor-pointer hover:bg-muted/40",
        isOver && "bg-primary/10 ring-2 ring-inset ring-primary/50",
      )}
      style={{ height: SLOT_PX }}
    >
      {canEdit && (
        // pointer-coarse: touch screens have no hover, so the tap-to-create
        // affordance must be faintly visible there or it doesn't exist.
        <Plus
          className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 text-muted-foreground/0 transition-opacity group-hover:text-muted-foreground/60 pointer-coarse:text-muted-foreground/40"
          aria-hidden
        />
      )}
    </div>
  );
}

function PositionedBooking({
  booking,
  top,
  height,
  tz,
  tone,
  canEdit,
  hasConflict,
  onQuickView,
  splitCue,
  endsNextDay = false,
  fromMember,
}: {
  /** Whose column this copy of the card sits in. */
  fromMember: string;
  booking: ScheduleBooking;
  top: number;
  height: number;
  /** Org IANA timezone — used to format the start-time label so a
   *  dispatcher in a different tz sees the time the org sees, not their
   *  local clock. */
  tz: string;
  tone: string;
  canEdit: boolean;
  hasConflict: boolean;
  onQuickView: (id: string) => void;
  /** Split-shift sequence cue for this lane's employee, or null. */
  splitCue?: SplitCue | null;
  /** The visit runs past midnight; the card stops at the bottom of the day. */
  endsNextDay?: boolean;
}) {
  // One id per copy of the card, carrying its column — see drag-crew.ts.
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: dragIdFor(booking.id, fromMember),
    data: { bookingId: booking.id, fromMember },
    disabled: !canEdit,
  });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      onClick={(e) => {
        // Clicking the body (not the grip) opens the quick view.
        e.stopPropagation();
        onQuickView(booking.id);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onQuickView(booking.id);
        }
      }}
      className={cn(
        "absolute left-1 right-1 overflow-hidden rounded-md border-l-4 bg-background px-2 py-1 text-xs shadow-sm transition-colors",
        "cursor-pointer hover:ring-1 hover:ring-foreground/30",
        isDragging && "opacity-30",
        hasConflict &&
          "ring-2 ring-rose-500/70 ring-offset-1 ring-offset-background",
      )}
      style={{
        top,
        height,
        borderLeftColor: tone,
        zIndex: 2,
      }}
      title={[
        `${booking.client_name} · ${humanizeEnum(booking.service_type)}`,
        booking.notes,
        booking.client_notes,
      ]
        .filter(Boolean)
        .join("\n\n")}
    >
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-semibold leading-tight">
            <WarningDot bookingId={booking.id} />
            <span className="truncate">{booking.client_name}</span>
          </div>
          <div className="truncate text-[10px] leading-tight text-muted-foreground">
            {new Date(booking.scheduled_at).toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
              timeZone: tz,
            })}{" "}
            · {windowLengthLabel(booking)}
            {endsNextDay &&
              ` · ends ${new Date(
                new Date(booking.scheduled_at).getTime() + windowMinutes(booking) * 60_000,
              ).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz })} next day`}
          </div>
          {height >= SLOT_PX * 2 && (
            <div className="mt-1 flex items-center gap-1 flex-wrap">
              <StatusBadge tone={bookingStatusTone(booking.status)}>
                {humanizeEnum(booking.status)}
              </StatusBadge>
              {/* See week-grid.tsx for the rationale on this cue. */}
              {splitCue && (
                <span
                  className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                  title={
                    (splitCue.concurrent
                      ? "Shared shift — cleaner "
                      : "Split shift — segment ") +
                    splitCue.index +
                    " of " +
                    splitCue.total +
                    // "after"/"then" describe a hand-off. When the windows
                    // overlap these people are on site together, and that
                    // wording would say the opposite of what is happening.
                    (splitCue.concurrent
                      ? [splitCue.prevName, splitCue.nextName]
                          .filter(Boolean)
                          .map((n) => ` · with ${n}`)
                          .join("")
                      : (splitCue.prevName
                          ? ` · after ${splitCue.prevName}`
                          : "") +
                        (splitCue.nextName
                          ? ` · then ${splitCue.nextName}`
                          : ""))
                  }
                >
                  {splitCue.concurrent ? "Shared" : "Split"} {splitCue.index}/
                  {splitCue.total}
                  {splitCue.concurrent ? (
                    (splitCue.nextName ?? splitCue.prevName) ? (
                      <span className="truncate font-medium normal-case">
                        with {splitCue.nextName ?? splitCue.prevName}
                      </span>
                    ) : null
                  ) : splitCue.nextName ? (
                    <span className="truncate font-medium normal-case">
                      → {splitCue.nextName}
                    </span>
                  ) : splitCue.prevName ? (
                    <span className="truncate font-medium normal-case">
                      after {splitCue.prevName}
                    </span>
                  ) : null}
                </span>
              )}
              {(booking.all_assignee_ids?.length ?? 0) > 1 && (
                <span
                  className="inline-flex items-center rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium text-muted-foreground"
                  title="Multi-crew booking"
                >
                  👥 {booking.all_assignee_ids!.length}
                </span>
              )}
            </div>
          )}
        </div>
        {canEdit && (
          // touch-none: without it the browser claims the pan gesture and
          // fires pointercancel, so a touch drag always lost to scrolling.
          <button
            type="button"
            aria-label="Drag to reschedule"
            onClick={(e) => e.stopPropagation()}
            {...(listeners as DraggableSyntheticListeners)}
            className="shrink-0 touch-none rounded p-1 text-muted-foreground cursor-grab active:cursor-grabbing hover:bg-muted"
          >
            <GripVertical className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
