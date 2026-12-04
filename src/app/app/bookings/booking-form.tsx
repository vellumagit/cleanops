"use client";

import { useState, useActionState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { Repeat, CalendarPlus } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { DateInput } from "@/components/when-preview";
import { Textarea } from "@/components/ui/textarea";
import { buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FormError, FormField, FormSelect } from "@/components/form-field";
import { Tip } from "@/components/tip";
import { SubmitButton } from "@/components/submit-button";
import { DurationInput } from "@/components/duration-input";
import { DayGlanceField } from "./day-glance-field";
import { CrewPicker } from "./crew-picker";
import { useCrewAvailability } from "./use-crew-availability";
import { initialCrewState, type CrewState } from "./crew-state";
import { ReturnToField } from "@/components/return-to-field";
import { AddressAutocomplete } from "@/components/address-autocomplete";
import { RECURRENCE_OPTIONS } from "@/lib/recurrence";
import { EARLY_START_GRACE_MINUTES } from "@/lib/booking-status";
import {
  createBookingAction,
  createRecurringBookingAction,
  updateBookingAction,
  type BookingFormState,
} from "./actions";

const empty: BookingFormState = {};

export type BookingFormDefaults = {
  client_id?: string;
  assigned_to?: string | null;
  /** Additional crew members on this booking (excludes the primary).
   *  Used to seed the multi-select when editing. */
  additional_assignees?: string[];
  scheduled_at_local?: string;
  /** Raw UTC ISO string from the DB — used for "this and future" propagation. */
  scheduled_at_utc?: string;
  duration_minutes?: number;
  /** Legacy enum value (e.g. "standard"). Kept for back-compat — the
   *  form prefers `service_type_id` when present and only falls back
   *  to enum-based defaults when the FK isn't set. */
  service_type?: string;
  /** New FK pointing at the org's service_types row. Source of truth
   *  for the dropdown selection. */
  service_type_id?: string | null;
  status?: string;
  total_dollars?: string;
  address?: string | null;
  property_id?: string | null;
  notes?: string | null;
  /** Portal booking-request id when the form was opened via "Create
   *  booking" on Requests — the create action marks it scheduled. */
  from_request?: string;
  /** Estimate id when opened via "Book this job" on an estimate — the
   *  create action stamps bookings.estimate_id so the link shows. */
  estimate_id?: string;
  series_id?: string | null;
  /** Series schedule fields — passed when editing a recurring booking so the
   *  "Edit recurring schedule" section can be pre-filled. */
  series_pattern?: string;
  /** HH:MM 24-hour time */
  series_start_time?: string;
  /** YYYY-MM-DD anchor date for the new schedule (defaults to current booking's date) */
  series_starts_at?: string;
  series_ends_at?: string | null;
  series_custom_days?: number[];
  series_monthly_nth?: number | null;
  series_monthly_dow?: number | null;
  /** Pre-existing split segments when editing a booking that has splits. */
  /** Segments as stored. `start_offset_minutes` is absent on anything saved
   *  before 2026-10-02; resolveSegmentWindows fills those in end-to-end on
   *  load, so the edit form opens showing the windows the booking already
   *  has. Deliberately looser than the form's own SplitSegment. */
  splits?: Array<{
    id?: string;
    assigned_to: string;
    duration_minutes: number;
    start_offset_minutes?: number;
  }>;
  /** Show each cleaner their share (duration ÷ crew) in the field app. */
  divide_hours_evenly?: boolean;
  is_free?: boolean;
  /** The row's hourly rate, if it has one — so the price rule knows. */
  hourly_rate_cents?: number;
};

type Option = {
  id: string;
  label: string;
  /** Cleaner has an accommodation / health note on file — surfaces a flag in
   * the crew pickers so the assigner checks the employee file first. */
  hasAccommodations?: boolean;
};

/** A service this org offers — loaded from service_types. The form
 *  uses the row's `id` as the dropdown value but actually submits the
 *  enum `category` as `service_type` so the legacy column stays
 *  populated. Plus a hidden `service_type_id` and `service_type_label`
 *  go along so downstream tables get the FK and the display name. */
export type ServiceOption = {
  id: string;
  label: string;
  category: string;
  description: string | null;
  default_duration_minutes: number | null;
  default_price_cents: number | null;
};

/** Order categories the same way they were grouped in the old hardcoded
 *  dropdown (Cleaning → Appointments → Other) so the move to a dynamic
 *  list doesn't feel like a reshuffle. */
const CATEGORY_ORDER: Record<string, number> = {
  standard: 0,
  deep: 1,
  move_out: 2,
  recurring: 3,
  meeting: 10,
  consultation: 11,
  walkthrough: 12,
  other: 99,
};

const CATEGORY_GROUP: Record<string, string> = {
  standard: "Cleaning",
  deep: "Cleaning",
  move_out: "Cleaning",
  recurring: "Cleaning",
  meeting: "Appointments",
  consultation: "Appointments",
  walkthrough: "Appointments",
  other: "Other",
};

function prettyCategory(group: string): string {
  return group;
}

function groupServicesByCategory(
  services: ServiceOption[],
): Array<[string, ServiceOption[]]> {
  const groups = new Map<string, ServiceOption[]>();
  for (const s of services) {
    const group = CATEGORY_GROUP[s.category] ?? "Other";
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(s);
  }
  const groupOrder = ["Cleaning", "Appointments", "Other"];
  return groupOrder
    .filter((g) => groups.has(g))
    .map(
      (g) =>
        [g, groups.get(g)!.sort(byCategoryThenSortOrder)] as [
          string,
          ServiceOption[],
        ],
    );
}

function byCategoryThenSortOrder(a: ServiceOption, b: ServiceOption): number {
  const ca = CATEGORY_ORDER[a.category] ?? 50;
  const cb = CATEGORY_ORDER[b.category] ?? 50;
  if (ca !== cb) return ca - cb;
  return 0;
}

/** Client option carries the fields we auto-fill into the form. */
export type PropertyOption = {
  id: string;
  label: string;
  address: string | null;
};

export type ClientOption = Option & {
  address: string | null;
  notes: string | null;
  /**
   * The places this client has. Empty or single for almost everyone, several
   * for an Airbnb host or a landlord. Shipped with the client list rather
   * than fetched on selection so picking a client cannot leave the property
   * dropdown briefly empty and tempt someone into typing the address again —
   * which is the habit this whole feature exists to end.
   */
  properties?: PropertyOption[];
  /** Pre-assigned cleaner on this client. When set and the primary
   *  assignee is still empty on this form, picking this client will
   *  auto-fill the assignee dropdown — saves a click for clients who
   *  always want the same cleaner. */
  preferred_cleaner_id: string | null;
};

const DAY_LABELS = [
  { value: 0, label: "Sun" },
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
];

export function BookingForm({
  mode,
  id,
  defaults,
  clients,
  employees,
  services,
  currency = "CAD",
  divideHoursDefault = false,
  onSuccess,
  formerCrew = [],
  formerCrewDropped = false,
}: {
  mode: "create" | "edit";
  id?: string;
  defaults?: BookingFormDefaults;
  clients: ClientOption[];
  /** People on this job who are no longer active (edit only). `employees`
   *  holds active people, so without these the picker couldn't show them. */
  formerCrew?: Option[];
  /** The job is still to come, so they were left out of `defaults` and the
   *  picker says so. False on a past job, where they stay and are shown. */
  formerCrewDropped?: boolean;
  employees: Option[];
  services: ServiceOption[];
  currency?: "CAD" | "USD";
  /** Org-level "divide team-job hours" automation is ON — the per-booking
   *  toggle is then redundant (every team job divides), so we show a note. */
  divideHoursDefault?: boolean;
  /** When provided, the form runs in "embedded" mode: submitting signals
   *  done via state instead of a page redirect, then calls onSuccess so
   *  the parent can close the Sheet. */
  onSuccess?: () => void;
}) {
  // Cancel should land where Save lands — both read the same ?_return, so
  // abandoning an edit opened from the scheduler returns to that week rather
  // than dumping you on the bookings list.
  const returnTo = useSearchParams().get("_return");
  const cancelHref = returnTo || "/app/bookings";

  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrencePattern, setRecurrencePattern] = useState("weekly");
  const [selectedDays, setSelectedDays] = useState<number[]>([]);
  const [monthlyNth, setMonthlyNth] = useState<string>("2");
  const [monthlyDow, setMonthlyDow] = useState<string>("2");
  // Who is on the job, and optionally when each of them is there — one
  // picker, everyone equal. Replaced a "Primary assignee" dropdown, an
  // "Additional crew" pill list and a per-row person picker inside the
  // per-cleaner times editor. See ./crew-state.ts.
  const [crewState, setCrewState] = useState<CrewState>(() =>
    initialCrewState({
      assignedTo: defaults?.assigned_to,
      additional: defaults?.additional_assignees,
      splits: defaults?.splits,
    }),
  );
  // Default to indefinite. New series are almost always open-ended —
  // cleaning retainers with explicit end dates are the exception.
  const [endsIndefinite, setEndsIndefinite] = useState(true);
  // Controlled value for ends_at. Switching from uncontrolled `defaultValue`
  // avoids a subtle React bug where toggling the `disabled` prop on a date
  // input can leave the DOM value out of sync with what actually gets submitted.
  const [endsAtValue, setEndsAtValue] = useState("");
  // ── Series schedule state (edit mode only) ──────────────────────────────
  // These are shown when editing a recurring booking with "this_and_future"
  // scope so the owner can change the recurrence rule, not just field values.
  const [seriesPattern, setSeriesPattern] = useState(
    defaults?.series_pattern ?? "weekly",
  );
  const [seriesStartTime, setSeriesStartTime] = useState(
    defaults?.series_start_time ?? "09:00",
  );
  const [seriesStartsAt, setSeriesStartsAt] = useState(
    defaults?.series_starts_at ?? "",
  );
  const [seriesEndsIndefinite, setSeriesEndsIndefinite] = useState(
    !defaults?.series_ends_at,
  );
  const [seriesEndsAtValue, setSeriesEndsAtValue] = useState(
    defaults?.series_ends_at ?? "",
  );
  const [seriesCustomDays, setSeriesCustomDays] = useState<number[]>(
    defaults?.series_custom_days ?? [],
  );
  const [seriesMonthlyNth, setSeriesMonthlyNth] = useState(
    String(defaults?.series_monthly_nth ?? "2"),
  );
  const [seriesMonthlyDow, setSeriesMonthlyDow] = useState(
    String(defaults?.series_monthly_dow ?? "2"),
  );

  function toggleSeriesDay(day: number) {
    setSeriesCustomDays((prev) =>
      prev.includes(day)
        ? prev.filter((d) => d !== day)
        : [...prev, day].sort(),
    );
  }

  // ── Service selection ─────────────────────────────────────────────────────
  // The dropdown's value is a service_types.id. We pick the initial
  // selection in this priority order:
  //   1. Explicit defaults.service_type_id (edit mode of a booking
  //      that already has the FK)
  //   2. First active service whose category matches the legacy enum
  //      defaults.service_type (edit mode pre-migration, or a booking
  //      whose row was archived)
  //   3. First active service with category "recurring" for recurring
  //      bookings, else first "standard", else just the first row
  function pickInitialServiceId(): string {
    if (services.length === 0) return "";
    if (defaults?.service_type_id) {
      const m = services.find((s) => s.id === defaults.service_type_id);
      if (m) return m.id;
    }
    if (defaults?.service_type) {
      const m = services.find((s) => s.category === defaults.service_type);
      if (m) return m.id;
    }
    const wantedCategory = isRecurring ? "recurring" : "standard";
    const cat = services.find((s) => s.category === wantedCategory);
    return (cat ?? services[0]).id;
  }
  const [serviceTypeId, setServiceTypeId] = useState<string>(
    pickInitialServiceId(),
  );
  // A new booking opens with a service already picked, and that service's
  // price and length belong in Total and Duration from the first paint. They
  // used to arrive from an effect after mount; same only-if-blank rule as
  // handleServiceChange, and edit mode is left alone as before.
  const [initialService] = useState(() =>
    mode === "create" ? services.find((s) => s.id === pickInitialServiceId()) : undefined,
  );
  const selectedService = services.find((s) => s.id === serviceTypeId);

  const [divideHours, setDivideHours] = useState<boolean>(
    defaults?.divide_hours_evenly ?? false,
  );

  const defaultMinutes = defaults?.duration_minutes ?? 0;

  // Single-booking action
  const singleAction =
    mode === "create"
      ? createBookingAction
      : updateBookingAction.bind(null, id ?? "");
  const [singleState, singleFormAction] = useActionState(singleAction, empty);

  // Recurring action (only for create mode)
  const [recurringState, recurringFormAction] = useActionState(
    createRecurringBookingAction,
    empty,
  );

  const state = isRecurring ? recurringState : singleState;
  const formAction = isRecurring ? recurringFormAction : singleFormAction;
  const v = state.values ?? {};

  // Mirrored into state so the Status options can react to it. See
  // `statusOptions` below — a job far enough out simply isn't offered
  // "Completed", rather than being offered it and rejected on save.
  const [scheduledAtLocal, setScheduledAtLocal] = useState(
    v.scheduled_at ?? defaults?.scheduled_at_local ?? "",
  );

  // React resets the form after every action, and a <select> goes back to
  // the option it was FIRST rendered with: a changed defaultValue is not
  // applied to one already on the page, and a controlled value is not put
  // back after the reset. So after a question ("off that day", "already
  // booked then") the client went blank and a Pending visit read Confirmed
  // again, and answering it saved with no client, or quietly as Confirmed.
  // The client and status selects are remounted on each answer (answerNo,
  // below), starting from what was posted.
  const [currentStatus, setCurrentStatus] = useState<string>(
    v.status ?? defaults?.status ?? "confirmed",
  );

  /*
   * Which statuses this job can hold, given when it happens.
   *
   * This control is a bare native <select>, and on Windows Chrome a focused
   * closed select changes value on the mouse wheel — inside a sheet you have
   * to wheel-scroll to reach the submit button. Simplifying the status list
   * (1081c28) moved "Completed" from four notches below the default to two,
   * and made native typeahead "c" walk from Confirmed to Completed instead of
   * being a no-op. That is how booking a766d848 was created two days early
   * already marked complete, which hid the shift from Jim entirely.
   *
   * The server rejects it now, but a rejection is an error message someone has
   * to read. An option that isn't in the DOM can't be reached by wheel, arrow
   * key or typeahead at all. So the rule from src/lib/booking-status.ts is
   * mirrored here: past and imminent jobs keep the full list — back-filling
   * history is legitimate and common — and jobs further out than the
   * early-start grace drop the two statuses they cannot legitimately hold.
   *
   * The booking's own current status always stays, so editing a completed job
   * never silently rewrites it; moving that job into the future is the server
   * guard's business, and it explains itself.
   */
  const scheduledMs = new Date(scheduledAtLocal).getTime();
  // "Now" as of when the form opened. Reading the clock on every render made
  // the option list depend on when React happened to re-render; the server's
  // own check is what decides, and it reads the clock when the form is saved.
  const [openedAtMs] = useState(() => Date.now());
  const beyondGrace =
    Number.isFinite(scheduledMs) &&
    scheduledMs > openedAtMs + EARLY_START_GRACE_MINUTES * 60_000;
  const statusOptions = [
    { value: "pending", label: "Pending" },
    { value: "confirmed", label: "Confirmed" },
    { value: "in_progress", label: "In progress" },
    { value: "completed", label: "Completed" },
    { value: "cancelled", label: "Cancelled" },
  ].filter(
    (o) =>
      !beyondGrace ||
      o.value === currentStatus ||
      (o.value !== "completed" && o.value !== "in_progress"),
  );

  // When embedded (onSuccess is set), watch for the server action returning
  // _done=1 (meaning it skipped redirect) and call onSuccess to close the Sheet.
  useEffect(() => {
    if (onSuccess && (state.values as Record<string, unknown>)?._done === "1") {
      onSuccess();
    }
  }, [state.values, onSuccess]);

  // Controlled values for the fields that auto-populate from client +
  // service selection. We only pre-fill when the field is empty so we
  // never overwrite something the user already typed. Initializers use
  // `defaults` (not `v`) so that on remount we seed from the edit record;
  // validation-error re-submits preserve whatever was typed via the
  // handlers below.
  const [addressValue, setAddressValue] = useState<string>(
    defaults?.address ?? "",
  );
  const [notesValue, setNotesValue] = useState<string>(defaults?.notes ?? "");
  const [propertyId, setPropertyId] = useState<string>(() => {
    if (defaults?.property_id) return defaults.property_id;
    // A client with exactly one property has nothing to choose — select it,
    // the same rule handleClientChange applies. Doing it here too means a
    // pre-filled edit form (where no client-change event ever fires) heals
    // a legacy booking that predates properties on its next ordinary save.
    const preset = clients.find((c) => c.id === defaults?.client_id);
    const props = preset?.properties ?? [];
    return props.length === 1 ? props[0].id : "";
  });
  // The client picked (see currentStatus above for why it is kept here),
  // and whose properties the property picker offers.
  const [selectedClientId, setSelectedClientId] = useState<string>(
    defaults?.client_id ?? "",
  );
  // Each answer from the server puts back what was posted (React's own
  // reset would not, for these two).
  const [answered, setAnswered] = useState(state);
  const [answerNo, setAnswerNo] = useState(0);
  if (answered !== state) {
    setAnswered(state);
    setAnswerNo((n) => n + 1);
    const back = state.values as { status?: string; client_id?: string } | undefined;
    if (back?.status) setCurrentStatus(back.status);
    if (back?.client_id !== undefined) setSelectedClientId(back.client_id);
  }
  const selectedClientProperties =
    clients.find((c) => c.id === selectedClientId)?.properties ?? [];
  const [totalValue, setTotalValue] = useState<string>(
    () =>
      (defaults?.total_dollars ?? "") ||
      (initialService?.default_price_cents != null && initialService.default_price_cents > 0
        ? (initialService.default_price_cents / 100).toFixed(2)
        : ""),
  );
  // A comp clean. Kept beside Total rather than buried in a menu, because the
  // moment you need it is the moment you are typing a price you don't want.
  const [isFree, setIsFree] = useState<boolean>(defaults?.is_free ?? false);
  // DurationInput is uncontrolled internally — to pre-fill after mount
  // we swap its `key` so it remounts with a new defaultMinutes. Only
  // kicked when a service prefill lands AND duration is still empty.
  const [durationSeed, setDurationSeed] = useState<number>(
    () =>
      defaultMinutes ||
      (initialService?.default_duration_minutes != null && initialService.default_duration_minutes > 0
        ? initialService.default_duration_minutes
        : 0),
  );
  const [durationKey, setDurationKey] = useState<number>(0);
  // The length as it stands in the (uncontrolled) Duration field, reported
  // by the field itself. Only used to ask who is free for this visit.
  const [liveMinutes, setLiveMinutes] = useState<number>(durationSeed);
  // Not for a recurring series: one answer can't speak for every visit.
  const crewAvailability = useCrewAvailability({
    enabled: !isRecurring,
    scheduledAtLocal,
    durationMinutes: liveMinutes,
    excludeBookingId: id,
    crewIds: crewState.crew,
    dividesHours: divideHours,
  });
  // Tracks whether the user has typed in the duration input themselves.
  // DurationInput is uncontrolled so the parent doesn't see its value;
  // we set this ref via the onUserInput callback. The service
  // prefill path gates on this so they don't silently overwrite what
  // the user just typed. Reset to false when we deliberately remount
  // DurationInput via durationKey.
  const durationTouched = useRef<boolean>(false);

  /**
   * Pre-fill rule: only set the target field if it's currently empty.
   * That way picking a client populates a blank address but never
   * clobbers something the user typed, and switching clients mid-edit
   * won't erase their work.
   */
  function handleClientChange(clientId: string) {
    setSelectedClientId(clientId);
    const c = clients.find((x) => x.id === clientId);
    if (!c) return;
    // One property means there is nothing to choose — select it and fill the
    // address from it. More than one and we deliberately leave the picker
    // empty so somebody has to say WHICH, rather than silently booking the
    // first unit in the list.
    const props = c.properties ?? [];
    if (props.length === 1) {
      setPropertyId(props[0].id);
      if (!addressValue && props[0].address) setAddressValue(props[0].address);
    } else {
      setPropertyId("");
    }
    if (!addressValue && c.address) setAddressValue(c.address);
    if (!notesValue && c.notes) setNotesValue(c.notes);
    // Pre-fill the crew with the client's preferred cleaner when nobody is
    // picked yet. Same "only-if-empty" rule as everything else — switching
    // clients never clobbers a deliberate pick.
    if (crewState.crew.length === 0 && c.preferred_cleaner_id) {
      // Belt-and-braces: only auto-pick if the preferred cleaner is
      // actually in the employees list (they may have been
      // deactivated since the client was last edited).
      const preferred = c.preferred_cleaner_id;
      const exists = employees.some((e) => e.id === preferred);
      if (exists) setCrewState((s) => ({ ...s, crew: [preferred] }));
    }
  }

  /**
   * Service selection pre-fill — only fills blank fields, never clobbers
   * something the user typed. (Packages used to share this job with a
   * whichever-was-touched-last rule; retired 2026-08-29, services are the
   * one source of defaults now.)
   *
   * Called from the service dropdown's onChange — not on initial mount
   * — so editing an existing booking never triggers an unexpected
   * prefill.
   */
  function handleServiceChange(serviceId: string) {
    const s = services.find((x) => x.id === serviceId);
    if (!s) return;
    if (
      !totalValue &&
      s.default_price_cents !== null &&
      s.default_price_cents > 0
    ) {
      setTotalValue((s.default_price_cents / 100).toFixed(2));
    }
    if (
      !durationTouched.current &&
      durationSeed === 0 &&
      s.default_duration_minutes !== null &&
      s.default_duration_minutes > 0
    ) {
      setDurationSeed(s.default_duration_minutes);
      setDurationKey((k) => k + 1);
    }
  }

  const isEditingSeries = mode === "edit" && !!defaults?.series_id;

  const [updateScope, setUpdateScope] = useState<
    "this_only" | "this_and_future"
  >("this_only");

  // ── Notify-the-client interception ───────────────────────────────────
  // A save that would notify the client (email or text, per their channel
  // preference) pauses for one explicit choice.
  const formRef = useRef<HTMLFormElement>(null);
  const notifyInputRef = useRef<HTMLInputElement>(null);
  const formErrorRef = useRef<HTMLDivElement>(null);
  const notifyDecidedRef = useRef(false);
  const [notifyDialogOpen, setNotifyDialogOpen] = useState(false);

  // ── Book anyway ──────────────────────────────────────────────────────
  // A save refused because someone on the crew is already on another job
  // then comes back, for an owner, admin or manager, with a key naming those
  // clashes. "Book anyway" posts it; a plain Save does not, so keeping an
  // overlap is always a press of its own (actions.ts, approvedClashes).
  const overlapKey = (state.values as { confirm_overlap?: string } | undefined)?.confirm_overlap ?? "";
  //
  // The answer waits in a ref and is written into the field as the form
  // is sent (onSubmit). Written straight into the field it was lost
  // whenever the save stopped to ask "notify the client?": a hidden
  // field's value is its default value, so the redraw that opens that
  // question put it back to empty, and the press arrived with no key.
  // Svitlana moved Amanda SJ's visit onto Leslie Saumer's time on
  // 2026-12-04 and was refused again on every press.
  const overlapInputRef = useRef<HTMLInputElement>(null);
  const overlapAnswerRef = useRef("");
  function bookAnyway() {
    overlapAnswerRef.current = overlapKey;
    formRef.current?.requestSubmit();
  }
  useEffect(() => {
    // Each answer from the server re-arms it: only the press posts the key.
    overlapAnswerRef.current = "";
    if (overlapInputRef.current) overlapInputRef.current.value = "";
  }, [state]);

  // ── Later visits changed by hand ─────────────────────────────────────
  // A "this and all future" save that would put hand-changed visits back
  // in line with the series comes back with a question and a key naming
  // those visits (series-hand-set.ts). Each button posts its answer with
  // the key; a plain Save posts neither, and is asked again.
  const handSetKeyValue = (state.values as { series_hand_set?: string } | undefined)?.series_hand_set ?? "";
  const handSetInputRef = useRef<HTMLInputElement>(null);
  const handSetAnswerRef = useRef("");
  function answerHandSet(answer: "keep" | "replace") {
    handSetAnswerRef.current = `${answer}|${handSetKeyValue}`;
    formRef.current?.requestSubmit();
  }
  useEffect(() => {
    handSetAnswerRef.current = "";
    if (handSetInputRef.current) handSetInputRef.current.value = "";
  }, [state]);

  const timeChanged =
    mode === "edit" &&
    Boolean(defaults?.scheduled_at_local) &&
    scheduledAtLocal !== defaults?.scheduled_at_local;
  const seriesScheduleChanged =
    isEditingSeries &&
    updateScope === "this_and_future" &&
    (seriesPattern !== (defaults?.series_pattern ?? "weekly") ||
      seriesStartTime !== (defaults?.series_start_time ?? "09:00") ||
      seriesStartsAt !== (defaults?.series_starts_at ?? "") ||
      (seriesEndsIndefinite ? "" : seriesEndsAtValue) !==
        (defaults?.series_ends_at ?? "") ||
      seriesCustomDays.join(",") !==
        (defaults?.series_custom_days ?? []).join(",") ||
      // The nth/day-of-week pair was editable and never compared, so moving a
      // monthly series from the 1st Saturday to the 2nd — which rewrites every
      // visit the client has — counted as no schedule change at all. The
      // question was skipped and notify_client stayed at its "1" default, so
      // the client got messaged with nobody asked. Both fields only render
      // for monthly_nth, and both initialise from the same fallback they are
      // compared against, so a non-monthly series can't trip this.
      seriesMonthlyNth !== String(defaults?.series_monthly_nth ?? "2") ||
      seriesMonthlyDow !== String(defaults?.series_monthly_dow ?? "2"));
  // Pending bookings never notify (the client hasn't heard about the job
  // at all yet), matching the server's own gate.
  const wouldNotifyClient =
    defaults?.status !== "pending" && (timeChanged || seriesScheduleChanged);

  function saveWithNotifyChoice(choice: "1" | "0") {
    if (notifyInputRef.current) notifyInputRef.current.value = choice;
    notifyDecidedRef.current = true;
    setNotifyDialogOpen(false);
    formRef.current?.requestSubmit();
  }

  // A failed save (validation error) re-arms the question — the next
  // attempt may carry a different time than the one they decided on.
  useEffect(() => {
    if (state.errors) notifyDecidedRef.current = false;
  }, [state.errors]);

  useEffect(() => {
    const message = state.errors?._form;
    if (!message) return;
    toast.error(message);
    formErrorRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "center",
    });
  }, [state]);

  function toggleDay(day: number) {
    setSelectedDays((prev) =>
      prev.includes(day)
        ? prev.filter((d) => d !== day)
        : [...prev, day].sort(),
    );
  }

  /** Shared duration input rendered in both one-time and recurring blocks. */
  const durationInput = (
    <FormField
      label="Duration"
      htmlFor="duration_minutes"
      required
      error={state.errors?.duration_minutes}
    >
      <DurationInput
        key={durationKey}
        name="duration_minutes"
        defaultMinutes={durationSeed}
        required
        onUserInput={() => {
          durationTouched.current = true;
        }}
        onMinutesChange={setLiveMinutes}
      />
    </FormField>
  );

  return (
    <form
      ref={formRef}
      action={formAction}
      className="space-y-5"
      // The one interception in this form: a save that would NOTIFY the
      // client (time moved, or the recurring schedule rewritten) stops
      // for one question — notify them, or save quietly. Brian's demo
      // taught us why: an unexpected client message mid-save is a trust
      // problem, in both directions.
      onSubmit={(e) => {
        // The answers to "Book anyway" and "changed by hand" go in as the
        // form is sent, whichever button or question sent it.
        if (overlapInputRef.current) overlapInputRef.current.value = overlapAnswerRef.current;
        if (handSetInputRef.current) handSetInputRef.current.value = handSetAnswerRef.current;
        if (mode !== "edit") return;
        if (notifyDecidedRef.current) return;
        if (!wouldNotifyClient) {
          // Nobody was asked, so nobody gets messaged. If the server reads
          // the save as a reschedule anyway (its check and this one ever
          // disagree), it stays quiet rather than texting the client
          // unannounced.
          if (notifyInputRef.current) notifyInputRef.current.value = "0";
          return;
        }
        e.preventDefault();
        setNotifyDialogOpen(true);
      }}
    >
      <input
        ref={notifyInputRef}
        type="hidden"
        name="notify_client"
        defaultValue="1"
      />
      <ReturnToField />
      {/* Signal the server action to return a done-state instead of
          redirecting when we're embedded inside a Sheet / drawer. */}
      {onSuccess && <input type="hidden" name="_source" value="calendar" />}
      {mode === "create" && defaults?.from_request && (
        <input type="hidden" name="from_request" value={defaults.from_request} />
      )}
      {mode === "create" && defaults?.estimate_id && (
        <input type="hidden" name="estimate_id" value={defaults.estimate_id} />
      )}
      <div ref={formErrorRef}>
        <FormError message={state.errors?._form} />
        {overlapKey && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={bookAnyway}
              data-testid="book-anyway"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Book anyway
            </button>
            <span className="text-xs text-muted-foreground">
              Saves it with the overlap. Both jobs show as double-booked until one is moved.
            </span>
          </div>
        )}
      </div>
      <input ref={overlapInputRef} type="hidden" name="confirm_overlap" defaultValue="" />
      {handSetKeyValue && (
        <div className="-mt-2 flex flex-wrap items-center gap-2" data-testid="hand-set-question">
          <button
            type="button"
            onClick={() => answerHandSet("keep")}
            data-testid="hand-set-keep"
            className={buttonVariants({ variant: "default", size: "sm" })}
          >
            Keep them as they are
          </button>
          <button
            type="button"
            onClick={() => answerHandSet("replace")}
            data-testid="hand-set-replace"
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            Change them too
          </button>
          <span className="text-xs text-muted-foreground">
            Every other later visit takes this save either way.
          </span>
        </div>
      )}
      <input ref={handSetInputRef} type="hidden" name="series_hand_set" defaultValue="" />
      {/* Set by a save that came back asking "they're off that day, book
          anyway?". Posting it back is the yes. */}
      <input
        type="hidden"
        name="confirm_time_off"
        value={(v as { confirm_time_off?: string }).confirm_time_off ?? ""}
      />

      {/* Hidden scope + series fields for recurring edits */}
      {isEditingSeries && (
        <>
          <input type="hidden" name="update_scope" value={updateScope} />
          <input
            type="hidden"
            name="series_id"
            value={defaults?.series_id ?? ""}
          />
          <input
            type="hidden"
            name="series_scheduled_at"
            value={defaults?.scheduled_at_utc ?? ""}
          />
        </>
      )}

      {/* Recurring series edit banner */}
      {isEditingSeries && (
        <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <Repeat className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            This is a <strong>recurring booking</strong>. Changes can apply to
            just this occurrence or to all future bookings in the series.
          </span>
        </div>
      )}

      {/* Recurring toggle — only on create */}
      {mode === "create" && (
        <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/30 p-3">
          <button
            type="button"
            onClick={() => setIsRecurring(false)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              !isRecurring
                ? "bg-background text-foreground shadow-sm border border-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            One-time
          </button>
          <button
            type="button"
            onClick={() => setIsRecurring(true)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
              isRecurring
                ? "bg-background text-foreground shadow-sm border border-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
            Recurring
          </button>
        </div>
      )}

      {/* Series indicator on edit */}
      {isEditingSeries && (
        <div className="flex items-center gap-2 rounded-md bg-blue-500/10 border border-blue-500/20 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
          <Repeat className="h-3.5 w-3.5 shrink-0" />
          This booking is part of a recurring schedule. Editing it only changes
          this single occurrence.
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField
          label={
            <>
              Client <Tip k="select-typeahead" />
            </>
          }
          htmlFor="client_id"
          required
          error={state.errors?.client_id}
        >
          <FormSelect
            id="client_id"
            name="client_id"
            required
            key={`client-${answerNo}`}
            defaultValue={selectedClientId}
            onChange={(e) => handleClientChange(e.target.value)}
          >
            <option value="">Select a client…</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </FormSelect>
        </FormField>

      </div>

      {/* Recurrence settings — only when recurring + create */}
      {isRecurring && mode === "create" && (
        <div className="space-y-4 rounded-lg border border-border bg-muted/20 p-4">
          <h3 className="text-sm font-semibold flex items-center gap-1.5">
            <Repeat className="h-4 w-4" />
            Recurrence schedule
          </h3>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Frequency" htmlFor="recurrence_pattern" required>
              <FormSelect
                id="recurrence_pattern"
                name="recurrence_pattern"
                defaultValue={recurrencePattern}
                onChange={(e) => setRecurrencePattern(e.target.value)}
              >
                {RECURRENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </FormSelect>
              {/* Description of the currently-selected pattern. */}
              <p className="mt-1.5 text-xs text-muted-foreground leading-relaxed">
                {
                  RECURRENCE_OPTIONS.find((o) => o.value === recurrencePattern)
                    ?.description
                }
              </p>
            </FormField>

            <FormField label="Time" htmlFor="start_time" required>
              <Input
                id="start_time"
                name="start_time"
                type="time"
                required
                defaultValue={v.start_time ?? "09:00"}
              />
            </FormField>
          </div>

          {/* Monthly-Nth picker */}
          {recurrencePattern === "monthly_nth" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Which occurrence"
                htmlFor="monthly_nth"
                required
              >
                <FormSelect
                  id="monthly_nth"
                  name="monthly_nth"
                  value={monthlyNth}
                  onChange={(e) => setMonthlyNth(e.target.value)}
                >
                  <option value="1">1st</option>
                  <option value="2">2nd</option>
                  <option value="3">3rd</option>
                  <option value="4">4th</option>
                  <option value="5">Last</option>
                </FormSelect>
              </FormField>
              <FormField label="Weekday" htmlFor="monthly_dow" required>
                <FormSelect
                  id="monthly_dow"
                  name="monthly_dow"
                  value={monthlyDow}
                  onChange={(e) => setMonthlyDow(e.target.value)}
                >
                  {DAY_LABELS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label === "Sun"
                        ? "Sunday"
                        : d.label === "Mon"
                          ? "Monday"
                          : d.label === "Tue"
                            ? "Tuesday"
                            : d.label === "Wed"
                              ? "Wednesday"
                              : d.label === "Thu"
                                ? "Thursday"
                                : d.label === "Fri"
                                  ? "Friday"
                                  : "Saturday"}
                    </option>
                  ))}
                </FormSelect>
              </FormField>
            </div>
          )}

          {/* Custom days picker */}
          {recurrencePattern === "custom_weekly" && (
            <div>
              <label className="mb-1.5 block text-sm font-medium">
                Days of the week <span className="text-red-500">*</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {DAY_LABELS.map((day) => (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => toggleDay(day.value)}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors border ${
                      selectedDays.includes(day.value)
                        ? "bg-foreground text-background border-foreground"
                        : "bg-background text-muted-foreground border-border hover:border-foreground/50"
                    }`}
                  >
                    {day.label}
                  </button>
                ))}
              </div>
              <input
                type="hidden"
                name="custom_days"
                value={selectedDays.join(",")}
              />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Start date" htmlFor="starts_at" required>
              <DateInput
                id="starts_at"
                name="starts_at"
                required
                defaultValue={v.starts_at ?? ""}
              />
            </FormField>

            <FormField label="Ends" htmlFor="ends_at">
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={endsIndefinite}
                    onChange={(e) => setEndsIndefinite(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <span>Continue indefinitely</span>
                </label>
                {/* Quick preset buttons */}
                {!endsIndefinite && (
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "1 year", months: 12 },
                      { label: "2 years", months: 24 },
                      { label: "5 years", months: 60 },
                    ].map(({ label, months }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setMonth(d.getMonth() + months);
                          setEndsAtValue(d.toISOString().slice(0, 10));
                        }}
                        className="rounded-full border border-input bg-muted px-2.5 py-0.5 text-xs hover:bg-accent"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <DateInput
                  id="ends_at"
                  name="ends_at"
                  value={endsIndefinite ? "" : endsAtValue}
                  onChange={(e) => setEndsAtValue(e.target.value)}
                  disabled={endsIndefinite}
                  required={!endsIndefinite}
                  className={endsIndefinite ? "opacity-50" : ""}
                />
              </div>
            </FormField>
          </div>

          <p className="text-xs text-muted-foreground leading-relaxed">
            Sollos generates about 2 months of bookings ahead and auto-extends
            each night. There&rsquo;s no cap — the series keeps going forever
            unless you set an end date or pause it.
          </p>

          {/* Hidden: generate_ahead is the cron's batch size.
              52 = 1 year of weekly, 2 years of biweekly, 4+ years monthly. */}
          <input type="hidden" name="generate_ahead" value="52" />
        </div>
      )}

      {/* Schedule — only for one-time bookings */}
      {!isRecurring && (
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField
            label="Scheduled at"
            htmlFor="scheduled_at"
            required
            error={state.errors?.scheduled_at}
          >
            <Input
              id="scheduled_at"
              name="scheduled_at"
              type="datetime-local"
              required
              value={scheduledAtLocal}
              onChange={(e) => setScheduledAtLocal(e.target.value)}
            />
            {/* Names the weekday and lists what is already on that day —
                a datetime-local on a phone tells you neither. */}
            <DayGlanceField value={scheduledAtLocal} excludeBookingId={id} />
          </FormField>

          {durationInput}
        </div>
      )}

      {/* Duration — for recurring (time is in recurrence section) */}
      {isRecurring && durationInput}

      <div className="grid gap-5 sm:grid-cols-3">
        <FormField
          label="Service"
          htmlFor="service_type_select"
          required
          error={state.errors?.service_type}
          hint={
            services.length === 0 ? (
              <>
                No services configured.{" "}
                <Link
                  href="/app/settings/services"
                  className="underline underline-offset-2"
                >
                  Add one
                </Link>{" "}
                first.
              </>
            ) : undefined
          }
        >
          <FormSelect
            id="service_type_select"
            value={serviceTypeId}
            onChange={(e) => {
              setServiceTypeId(e.target.value);
              handleServiceChange(e.target.value);
            }}
          >
            {groupServicesByCategory(services).map(([category, items]) => (
              <optgroup key={category} label={prettyCategory(category)}>
                {items.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </FormSelect>
          {/* Three things flow to the server on submit:
              - service_type        — the enum (still NOT NULL on the table)
              - service_type_id     — the FK to service_types
              - service_type_label  — denormalized display name

              IMMUTABILITY: on edit, we send the ORIGINAL enum that the
              booking was created with, not the current category of the
              selected service. Otherwise re-categorizing a service in
              Settings → Services would silently rewrite the enum on
              every existing booking that used it (next time someone
              saved an unrelated edit), breaking reports and calendar
              coloring for historical jobs. The server actions also
              drop service_type from the UPDATE payload as belt-and-
              braces, but the hidden input matters too for the
              "this and future" + recurring expansion paths that copy
              the form value forward. */}
          <input
            type="hidden"
            name="service_type"
            value={
              mode === "edit"
                ? (defaults?.service_type ??
                  selectedService?.category ??
                  "other")
                : (selectedService?.category ?? "other")
            }
          />
          <input
            type="hidden"
            name="service_type_id"
            value={selectedService?.id ?? ""}
          />
          <input
            type="hidden"
            name="service_type_label"
            value={selectedService?.label ?? ""}
          />
        </FormField>

        {!isRecurring && (
          <FormField
            label="Status"
            htmlFor="status"
            required
            error={state.errors?.status}
            hint={
              currentStatus === "pending"
                ? "Pending = penciled in, not agreed yet. It shows amber everywhere and is never auto-completed or invoiced until you confirm it."
                : undefined
            }
          >
            <FormSelect
              key={`status-${answerNo}`}
              id="status"
              name="status"
              defaultValue={currentStatus}
              onChange={(e) => setCurrentStatus(e.target.value)}
            >
              {statusOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </FormSelect>
          </FormField>
        )}

      </div>

      <CrewPicker
        people={employees}
        formerPeople={formerCrew}
        formerDropped={formerCrewDropped}
        state={crewState}
        onChange={setCrewState}
        allowTimes={!isRecurring}
        scheduledAtLocal={scheduledAtLocal}
        jobMinutes={defaultMinutes}
        availability={crewAvailability}
        error={state.errors?.assigned_to}
      />

      {/* Divide hours evenly — only meaningful for a team of 2+ working the
          same hours (not per-person times). Purely a field-app display: each
          cleaner sees their share (duration ÷ crew). Does not change the
          window, payroll (clock-based), or the client's bill. */}
      {!(crewState.timesOn && !isRecurring) &&
        crewState.crew.length >= 2 &&
        (divideHoursDefault ? (
          <p className="rounded-lg border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
            {/* Preserve this booking's own flag while the org-wide setting
                hides the checkbox — otherwise editing the booking would
                silently clear it, which would matter if the org setting is
                later turned off. */}
            <input
              type="hidden"
              name="divide_hours_evenly"
              value={divideHours ? "on" : ""}
            />
            <span className="font-medium text-foreground">
              Hours are divided evenly across the crew
            </span>{" "}
            for all team jobs (Settings → How the team works). Each cleaner will see their share (job length ÷ crew)
            in the field app.
          </p>
        ) : (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-4">
            <input
              type="checkbox"
              name="divide_hours_evenly"
              checked={divideHours}
              onChange={(e) => setDivideHours(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-input"
            />
            <span>
              <span className="text-sm font-medium">
                Divide the hours evenly across the crew
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Each cleaner sees their share in the field app — a 4h job with 2
                cleaners shows as ~2h each. Doesn&rsquo;t change the visit
                window, their pay (from clock-in/out), or the client&rsquo;s
                bill.
              </span>
            </span>
          </label>
        ))}

      {/* The "Hourly rate" field that used to sit beside Total is gone.
          It was the CLIENT'S time-and-materials price, but the pay code
          treated it as a per-booking wage override — a $35/hr-billed job
          paid the cleaner $35. One box, two meanings; Brian: "remove it
          entirely." Price a job with Total; wages live on the person. */}
      {/* Validation only: an hourly-priced job (estimate conversion, API)
          counts as priced even with no Total. The actions never write it. */}
      <input
        type="hidden"
        name="hourly_rate_cents"
        value={defaults?.hourly_rate_cents ?? 0}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <FormField
          label={`Total (${currency})`}
          htmlFor="total_cents"
          required
          error={state.errors?.total_cents}
          hint={
            isFree
              ? "Free clean — nothing will be billed"
              : isRecurring
                ? "Per visit"
                : "What the client will be billed"
          }
        >
          <Input
            id="total_cents"
            name="total_cents"
            inputMode="decimal"
            required
            value={isFree ? "0" : totalValue}
            // readOnly, not disabled: a disabled input is not submitted, and
            // total_cents is required — ticking the box would have failed
            // validation on a field the user can no longer edit.
            readOnly={isFree}
            onChange={(e) => setTotalValue(e.target.value)}
          />
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              name="is_free"
              className="h-3.5 w-3.5"
              checked={isFree}
              onChange={(e) => setIsFree(e.target.checked)}
            />
            <span>
              This one&apos;s free
              <span className="ml-1 text-muted-foreground/70">
                — no price warning on it
              </span>
            </span>
          </label>
        </FormField>
      </div>

      {/*
        Only shown when the client actually has more than one place. A single
        property is not a choice, and rendering a one-option dropdown on every
        ordinary booking is the kind of noise that gets ignored — including on
        the rare booking where it matters.
      */}
      {/* Shown from ONE property up, not two. It used to hide for a single
          property and auto-select invisibly — correct data, invisible magic —
          and Svitlana read the silence as "it doesn't show up". A picker with
          one option is mild noise; a feature the owner can't see working is
          a support call. */}
      {selectedClientProperties.length >= 1 ? (
        <FormField label="Property" htmlFor="property_id">
          <FormSelect
            id="property_id"
            name="property_id"
            value={propertyId}
            onChange={(e) => {
              const id = e.target.value;
              setPropertyId(id);
              // Switching property always rewrites the address — unlike the
              // client prefill, which only fills a blank. Picking the downtown
              // loft and leaving the suburb address behind is precisely how a
              // cleaner ends up at the wrong door.
              const p = selectedClientProperties.find((x) => x.id === id);
              if (p?.address) setAddressValue(p.address);
            }}
          >
            <option value="">Choose a property…</option>
            {selectedClientProperties.map((p) => (
              <option key={p.id} value={p.id}>
                {p.address ? p.label + " — " + p.address : p.label}
              </option>
            ))}
          </FormSelect>
        </FormField>
      ) : (
        // No visible choice — but the value must STILL be submitted. The
        // single-property auto-selection above is worthless if it never
        // reaches FormData: the server reads an absent field as null, which
        // both (a) kept the sole property — 100% of clients after the
        // backfill — off every booking they made, leaving door codes off the
        // field screen, and (b) severed an existing link on every edit.
        <input type="hidden" name="property_id" value={propertyId} />
      )}

      <FormField
        label="Address"
        htmlFor="address"
        error={state.errors?.address}
      >
        <AddressAutocomplete
          id="address"
          name="address"
          value={addressValue}
          onChange={setAddressValue}
        />
      </FormField>

      <FormField
        label="Notes for this booking"
        htmlFor="notes"
        error={state.errors?.notes}
      >
        <Textarea
          id="notes"
          name="notes"
          rows={4}
          value={notesValue}
          onChange={(e) => setNotesValue(e.target.value)}
        />
      </FormField>

      {/* Scope selector — only when editing a recurring booking */}
      {isEditingSeries && (
        <fieldset className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-2">
          <legend className="px-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Apply changes to
          </legend>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="_scope_ui"
              value="this_only"
              checked={updateScope === "this_only"}
              onChange={() => setUpdateScope("this_only")}
              className="accent-primary"
            />
            <span className="text-sm">
              <span className="font-medium">Just this booking</span>
              <span className="ml-1.5 text-muted-foreground">
                — only this occurrence is updated
              </span>
            </span>
          </label>
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="_scope_ui"
              value="this_and_future"
              checked={updateScope === "this_and_future"}
              onChange={() => setUpdateScope("this_and_future")}
              className="accent-primary"
            />
            <span className="text-sm">
              <span className="font-medium">This and all future bookings</span>
              <span className="ml-1.5 text-muted-foreground">
                — updates this and every upcoming occurrence
              </span>
            </span>
          </label>
        </fieldset>
      )}

      {/* ── Edit recurring schedule ─────────────────────────────────────────
          Shown only when editing a recurring booking AND the user chose
          "this and all future bookings". Lets the owner change the frequency,
          time-of-day, days, or end-date without creating a brand-new series.
          The server action detects `series_update_schedule=1`, deletes future
          pending/confirmed occurrences, and regenerates from the new rule.   */}
      {isEditingSeries && updateScope === "this_and_future" && (
        <div className="space-y-4 rounded-lg border border-blue-200 bg-blue-50/40 dark:border-blue-900 dark:bg-blue-950/20 p-4">
          <div className="flex items-center gap-1.5">
            <Repeat className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-sm font-semibold text-foreground">
              Edit recurring schedule
            </h3>
          </div>
          <p className="text-xs text-muted-foreground -mt-2">
            Changing the schedule will cancel future occurrences and regenerate
            them from the new rule.
          </p>

          {/* Signal the server to apply schedule changes */}
          <input type="hidden" name="series_update_schedule" value="1" />

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Frequency" htmlFor="series_pattern" required>
              <FormSelect
                id="series_pattern"
                name="series_pattern"
                value={seriesPattern}
                onChange={(e) => setSeriesPattern(e.target.value)}
              >
                {RECURRENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </FormSelect>
              <p className="mt-1 text-[11px] text-muted-foreground leading-snug">
                {
                  RECURRENCE_OPTIONS.find((o) => o.value === seriesPattern)
                    ?.description
                }
              </p>
            </FormField>

            <FormField label="Time" htmlFor="series_start_time" required>
              <Input
                id="series_start_time"
                name="series_start_time"
                type="time"
                required
                value={seriesStartTime}
                onChange={(e) => setSeriesStartTime(e.target.value)}
              />
            </FormField>
          </div>

          {/* Monthly-Nth picker */}
          {seriesPattern === "monthly_nth" && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                label="Which occurrence"
                htmlFor="series_monthly_nth"
                required
              >
                <FormSelect
                  id="series_monthly_nth"
                  name="series_monthly_nth"
                  value={seriesMonthlyNth}
                  onChange={(e) => setSeriesMonthlyNth(e.target.value)}
                >
                  <option value="1">1st</option>
                  <option value="2">2nd</option>
                  <option value="3">3rd</option>
                  <option value="4">4th</option>
                  <option value="5">Last</option>
                </FormSelect>
              </FormField>
              <FormField label="Weekday" htmlFor="series_monthly_dow" required>
                <FormSelect
                  id="series_monthly_dow"
                  name="series_monthly_dow"
                  value={seriesMonthlyDow}
                  onChange={(e) => setSeriesMonthlyDow(e.target.value)}
                >
                  {DAY_LABELS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label === "Sun"
                        ? "Sunday"
                        : d.label === "Mon"
                          ? "Monday"
                          : d.label === "Tue"
                            ? "Tuesday"
                            : d.label === "Wed"
                              ? "Wednesday"
                              : d.label === "Thu"
                                ? "Thursday"
                                : d.label === "Fri"
                                  ? "Friday"
                                  : "Saturday"}
                    </option>
                  ))}
                </FormSelect>
              </FormField>
            </div>
          )}

          {/* Custom days picker */}
          {seriesPattern === "custom_weekly" && (
            <div>
              <label className="mb-1.5 block text-sm font-medium">
                Days of the week <span className="text-red-500">*</span>
              </label>
              <div className="flex flex-wrap gap-2">
                {DAY_LABELS.map((day) => (
                  <button
                    key={day.value}
                    type="button"
                    onClick={() => toggleSeriesDay(day.value)}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium transition-colors border ${
                      seriesCustomDays.includes(day.value)
                        ? "bg-foreground text-background border-foreground"
                        : "bg-background text-muted-foreground border-border hover:border-foreground/50"
                    }`}
                  >
                    {day.label}
                  </button>
                ))}
              </div>
              <input
                type="hidden"
                name="series_custom_days"
                value={seriesCustomDays.join(",")}
              />
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Regenerate from"
              htmlFor="series_starts_at"
              required
              hint="New occurrences are generated from this date forward"
            >
              <DateInput
                id="series_starts_at"
                name="series_starts_at"
                required
                value={seriesStartsAt}
                onChange={(e) => setSeriesStartsAt(e.target.value)}
              />
            </FormField>

            <FormField label="Series ends" htmlFor="series_ends_at">
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={seriesEndsIndefinite}
                    onChange={(e) => setSeriesEndsIndefinite(e.target.checked)}
                    className="h-4 w-4 rounded border-input"
                  />
                  <span>Continue indefinitely</span>
                </label>
                {/* Quick preset buttons */}
                {!seriesEndsIndefinite && (
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "1 year", months: 12 },
                      { label: "2 years", months: 24 },
                      { label: "5 years", months: 60 },
                    ].map(({ label, months }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          const d = new Date();
                          d.setMonth(d.getMonth() + months);
                          setSeriesEndsAtValue(d.toISOString().slice(0, 10));
                        }}
                        className="rounded-full border border-input bg-muted px-2.5 py-0.5 text-xs hover:bg-accent"
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <DateInput
                  id="series_ends_at"
                  name="series_ends_at"
                  value={seriesEndsIndefinite ? "" : seriesEndsAtValue}
                  onChange={(e) => setSeriesEndsAtValue(e.target.value)}
                  disabled={seriesEndsIndefinite}
                  required={!seriesEndsIndefinite}
                  className={seriesEndsIndefinite ? "opacity-50" : ""}
                />
              </div>
            </FormField>
          </div>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        {/* In embedded mode (calendar sheet) there's no page to navigate
            back to — the sheet's own close button serves as Cancel. */}
        {!onSuccess && (
          <Link
            href={cancelHref}
            className={buttonVariants({ variant: "ghost" })}
          >
            Cancel
          </Link>
        )}
        {overlapKey && (
          <button
            type="button"
            onClick={bookAnyway}
            className={buttonVariants({ variant: "outline" })}
          >
            Book anyway
          </button>
        )}
        <SubmitButton
          pendingLabel={isRecurring ? "Creating…" : "Saving…"}
          disabled={services.length === 0}
        >
          {mode === "create"
            ? isRecurring
              ? "Create recurring booking"
              : "Create booking"
            : updateScope === "this_and_future"
              ? "Save this & future bookings"
              : "Save changes"}
        </SubmitButton>
      </div>

      <Dialog
        open={notifyDialogOpen}
        onOpenChange={(next) => {
          // Closed without choosing: nothing is sent, and the answers that
          // were waiting to go with it are dropped, so a plain Save
          // afterwards is not a Book anyway.
          if (!next) {
            overlapAnswerRef.current = "";
            handSetAnswerRef.current = "";
          }
          setNotifyDialogOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tell the client about this change?</DialogTitle>
            <DialogDescription>
              {seriesScheduleChanged && !timeChanged
                ? "This rewrites their upcoming visits. Sollos can notify them of the new schedule — email or text, whichever they prefer — or save quietly so you can tell them yourself."
                : "This moves the visit time. Sollos can notify them of the new time — email or text, whichever they prefer — or save quietly so you can tell them yourself."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => saveWithNotifyChoice("0")}
              className={buttonVariants({ variant: "outline" })}
            >
              Save without notifying
            </button>
            <button
              type="button"
              onClick={() => saveWithNotifyChoice("1")}
              className={buttonVariants()}
            >
              Save &amp; notify client
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </form>
  );
}
