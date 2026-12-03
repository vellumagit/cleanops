"use client";

import { useMemo, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarPlus,
  Check,
  Loader2,
  MessageSquare,
  Palette,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormSelect } from "@/components/form-field";
import { cn } from "@/lib/utils";
import { completeOnboardingAction } from "./actions";
import { GUIDE_STEPS, type GuideStepKey } from "./guide-steps";
import { BrandFields } from "./brand-step";
import {
  chooseClientMessagesAction,
  saveCompanyBasicsAction,
  saveFirstBookingAction,
  saveFirstClientAction,
  saveServicesAction,
  sendInvitesAction,
  type GuideInviteRow,
  type GuideResult,
  type GuideServiceRow,
} from "./guide-actions";

/**
 * The guided half of setup: a handful of short screens, each saved here, in the
 * guide, instead of sending a new owner off to a full settings page and
 * hoping they find their way back.
 *
 * The step lives in the URL (?step=3) so Back works, a refresh keeps your
 * place, and the server re-reads what exists each time: the job step always
 * sees the service and client the earlier steps just made.
 */

export type GuideData = {
  orgName: string;
  firstName: string | null;
  myMembershipId: string;
  timezone: string;
  /** False until the owner has saved the company step at least once. */
  companyTouched: boolean;
  logoUrl: string | null;
  brandColor: string | null;
  currency: "CAD" | "USD";
  taxRate: string;
  taxLabel: string;
  timezones: Array<{ value: string; label: string }>;
  services: Array<{ id: string; name: string; minutes: number | null; priceCents: number | null }>;
  clientCount: number;
  clients: Array<{ id: string; name: string }>;
  bookingCount: number;
  members: Array<{ id: string; name: string }>;
  teamCount: number;
  inviteCount: number;
  messagesChosen: boolean;
  /** Tomorrow's date (YYYY-MM-DD) in the company's time zone. */
  tomorrow: string;
  done: Record<GuideStepKey, boolean>;
};

const SUGGESTED_SERVICES: GuideServiceRow[] = [
  { name: "Standard clean", category: "standard", minutes: "120", price: "" },
  { name: "Deep clean", category: "deep", minutes: "240", price: "" },
  { name: "Move-out clean", category: "move_out", minutes: "300", price: "" },
  { name: "Office clean", category: "other", minutes: "120", price: "" },
  { name: "Airbnb turnover", category: "other", minutes: "120", price: "" },
  { name: "Window cleaning", category: "other", minutes: "120", price: "" },
];

const noSubscription = () => () => {};

const LENGTHS = [30, 60, 90, 120, 150, 180, 210, 240, 300, 360, 420, 480];

function lengthLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

function money(cents: number | null, currency: string): string {
  if (cents == null || cents === 0) return "no price yet";
  return new Intl.NumberFormat("en-CA", { style: "currency", currency }).format(cents / 100);
}

export function SetupGuide({ step, data }: { step: number; data: GuideData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const total = GUIDE_STEPS.length;
  const finished = step > total;
  const current = finished ? null : GUIDE_STEPS[step - 1];

  const go = (n: number) => {
    setError(null);
    router.push(`/app/setup?step=${n}`);
  };
  const next = () => go(step + 1);

  /** Run a save; move on when it worked, show its words when it didn't. */
  const run = (save: () => Promise<GuideResult>, after: () => void = next) =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await save();
        if (res.ok) after();
        else setError(res.error);
      } catch {
        setError("That didn't save. Check your connection and try again.");
      }
    });

  if (finished) return <Finished data={data} />;

  return (
    <div className="mx-auto w-full max-w-2xl">
      {/* Progress */}
      <div className="mb-5">
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <span className="font-medium text-foreground">
            Step {step} of {total}
          </span>
          <Link href="/app/setup?view=all" className="underline-offset-2 hover:underline">
            See everything
          </Link>
        </div>
        <ol className="mt-2 flex gap-1.5" aria-label="Setup progress">
          {GUIDE_STEPS.map((s, i) => (
            <li key={s.key} className="flex-1">
              <button
                type="button"
                onClick={() => go(i + 1)}
                aria-label={`${s.label}${data.done[s.key] ? ", done" : ""}`}
                aria-current={i + 1 === step ? "step" : undefined}
                className={cn(
                  "block h-1.5 w-full rounded-full transition-colors",
                  i + 1 === step
                    ? "bg-indigo-500"
                    : data.done[s.key]
                      ? "bg-emerald-500"
                      : i + 1 < step
                        ? "bg-indigo-200 dark:bg-indigo-900"
                        : "bg-muted",
                )}
              />
            </li>
          ))}
        </ol>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-7">
        {current?.key === "company" && (
          <CompanyStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
        {current?.key === "brand" && <BrandStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />}
        {current?.key === "services" && (
          <ServicesStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
        {current?.key === "client" && (
          <ClientStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
        {current?.key === "job" && (
          <JobStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
        {current?.key === "team" && (
          <TeamStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
        {current?.key === "messages" && (
          <MessagesStep data={data} pending={pending} error={error} step={step} go={go} run={run} next={next} />
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────

type StepProps = {
  data: GuideData;
  pending: boolean;
  error: string | null;
  step: number;
  go: (n: number) => void;
  next: () => void;
  run: (save: () => Promise<GuideResult>, after?: () => void) => void;
};

function Heading({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex items-start gap-3">
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
        <Icon className="h-5 w-5" />
      </div>
      <div className="min-w-0">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-0.5 text-sm leading-6 text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}

function Footer({
  step,
  go,
  next,
  pending,
  error,
  primary,
  onPrimary,
  primaryDisabled,
  skipLabel = "Skip for now",
}: {
  step: number;
  go: (n: number) => void;
  next: () => void;
  pending: boolean;
  error: string | null;
  primary: string;
  onPrimary: () => void;
  primaryDisabled?: boolean;
  /** null hides Skip (when the main button already just moves on). */
  skipLabel?: string | null;
}) {
  return (
    <div className="mt-6">
      {error && (
        <p
          role="alert"
          className="mb-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {step > 1 ? (
          <Button type="button" variant="ghost" size="sm" onClick={() => go(step - 1)} disabled={pending}>
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {skipLabel && (
            <Button type="button" variant="ghost" size="sm" onClick={next} disabled={pending}>
              {skipLabel}
            </Button>
          )}
          <Button type="button" onClick={onPrimary} disabled={pending || primaryDisabled}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            {primary}
            {!pending && <ArrowRight className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}

function DoneNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-4 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
      <Check className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

// ── 1. Your company ──────────────────────────────────────────────────────

function CompanyStep({ data, ...p }: StepProps) {
  // null until the owner picks one from the list.
  const [chosenTz, setChosenTz] = useState<string | null>(null);
  const [currency, setCurrency] = useState<string>(data.currency);
  const [taxRate, setTaxRate] = useState(data.taxRate);
  const [taxLabel, setTaxLabel] = useState(data.taxLabel);

  // New companies are created on Toronto time. Until the owner has saved this
  // step, offer the zone their own device is in: an Alberta company booking
  // its first week an hour off is the mistake this screen exists to prevent.
  const deviceTz = useSyncExternalStore(
    noSubscription,
    () => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
      } catch {
        return null;
      }
    },
    () => null,
  );
  const guessed =
    chosenTz === null && !data.companyTouched && !!deviceTz && deviceTz !== data.timezone;
  const tz = chosenTz ?? (guessed && deviceTz ? deviceTz : data.timezone);

  const options = useMemo(() => {
    const list = [...data.timezones];
    for (const extra of [tz, data.timezone]) {
      if (extra && !list.some((o) => o.value === extra)) {
        list.unshift({ value: extra, label: extra.replace(/_/g, " ") });
      }
    }
    return list;
  }, [data.timezones, data.timezone, tz]);

  return (
    <>
      <Heading icon={Building2} title={`Welcome${data.firstName ? `, ${data.firstName}` : ""}. First, the basics.`}>
        Three things every booking and invoice for <strong className="text-foreground">{data.orgName}</strong>{" "}
        depends on. Get the time zone right before you book anything: changing it later doesn&rsquo;t
        move jobs you&rsquo;ve already made.
      </Heading>

      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="g-tz">Time zone</Label>
          <FormSelect
            id="g-tz"
            value={tz}
            onChange={(e) => setChosenTz(e.target.value)}
          >
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </FormSelect>
          <p className="text-xs text-muted-foreground">
            {guessed
              ? "Guessed from this device. Change it if your company is somewhere else."
              : "The zone your jobs happen in."}
          </p>
        </div>

        <div className="space-y-1.5">
          <Label>Currency you bill clients in</Label>
          <div className="flex gap-2">
            {(["CAD", "USD"] as const).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCurrency(c)}
                aria-pressed={currency === c}
                className={cn(
                  "rounded-md border px-4 py-2 text-sm transition-colors",
                  currency === c
                    ? "border-indigo-500 bg-indigo-500/10 font-medium text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted/50",
                )}
              >
                {c === "CAD" ? "Canadian dollars" : "US dollars"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="g-tax-label">Sales tax name</Label>
            <Input
              id="g-tax-label"
              value={taxLabel}
              onChange={(e) => setTaxLabel(e.target.value)}
              placeholder="GST, HST, Sales tax"
              maxLength={40}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="g-tax-rate">Rate (%)</Label>
            <Input
              id="g-tax-rate"
              value={taxRate}
              onChange={(e) => setTaxRate(e.target.value)}
              inputMode="decimal"
              placeholder="5"
            />
          </div>
          <p className="text-xs text-muted-foreground sm:col-span-2">
            Fills in on new invoices. Leave both blank if you don&rsquo;t charge tax.
          </p>
        </div>
      </div>

      <Footer
        {...p}
        primary="Save and continue"
        onPrimary={() =>
          p.run(() => saveCompanyBasicsAction({ timezone: tz, currency, taxRate, taxLabel }))
        }
      />
    </>
  );
}

// ── Your brand ──────────────────────────────────────────────────────────

function BrandStep({ data, ...p }: StepProps) {
  return (
    <>
      <Heading icon={Palette} title="Make it look like yours">
        Your logo and colour go on everything a client sees: invoices, estimates, booking emails
        and their portal. Two minutes here and the first thing you send already looks professional.
      </Heading>
      <BrandFields
        orgName={data.orgName}
        currentLogoUrl={data.logoUrl}
        currentBrandColor={data.brandColor}
        currency={data.currency}
      >
        {({ dirty, save }) => (
          <Footer
            {...p}
            primary={dirty ? "Save and continue" : "Continue"}
            skipLabel={dirty || !data.done.brand ? "Skip for now" : null}
            primaryDisabled={!dirty && !data.done.brand}
            onPrimary={() => (dirty ? p.run(save) : p.next())}
          />
        )}
      </BrandFields>
    </>
  );
}

// ── Your services ─────────────────────────────────────────────────────

function ServicesStep({ data, ...p }: StepProps) {
  const [rows, setRows] = useState<GuideServiceRow[]>(
    data.services.length === 0 ? [{ name: "", category: "other", minutes: "120", price: "" }] : [],
  );
  const taken = new Set([
    ...data.services.map((s) => s.name.toLowerCase()),
    ...rows.map((r) => r.name.trim().toLowerCase()),
  ]);
  const suggestions = SUGGESTED_SERVICES.filter((s) => !taken.has(s.name.toLowerCase()));
  const filled = rows.filter((r) => r.name.trim() !== "");

  const set = (i: number, patch: Partial<GuideServiceRow>) =>
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addSuggestion = (s: GuideServiceRow) =>
    setRows((prev) => {
      const blank = prev.findIndex((r) => r.name.trim() === "");
      if (blank >= 0) return prev.map((r, j) => (j === blank ? { ...s, price: r.price } : r));
      return [...prev, { ...s }];
    });

  return (
    <>
      <Heading icon={Tag} title="What do you sell?">
        Your services are yours to name. Each one has a usual length and price that fill in when you
        book it, and you can change either on any job. Every booking picks a service, so you need
        at least one.
      </Heading>

      {data.services.length > 0 && (
        <ul className="mb-4 divide-y divide-border rounded-lg border border-border">
          {data.services.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                <span className="truncate font-medium">{s.name}</span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {s.minutes ? lengthLabel(s.minutes) : "no length"} · {money(s.priceCents, data.currency)}
              </span>
            </li>
          ))}
        </ul>
      )}

      {suggestions.length > 0 && (
        <div className="mb-4">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">
            Tap to start from a common one, then make it yours:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button
                key={s.name}
                type="button"
                onClick={() => addSuggestion(s)}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-3 py-1 text-xs transition-colors hover:border-indigo-400 hover:bg-indigo-500/5"
              >
                <Plus className="h-3 w-3" />
                {s.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {rows.map((r, i) => (
          <div
            key={i}
            className="grid grid-cols-2 items-end gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_8rem_7rem_auto] sm:border-0 sm:p-0"
          >
            <div className="col-span-2 space-y-1 sm:col-span-1">
              <Label htmlFor={`g-s-name-${i}`} className={cn(i > 0 && "sm:hidden")}>Service</Label>
              <Input
                id={`g-s-name-${i}`}
                value={r.name}
                onChange={(e) => set(i, { name: e.target.value })}
                placeholder="e.g. Standard clean"
                maxLength={64}
                aria-label="Service name"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`g-s-len-${i}`} className={cn(i > 0 && "sm:hidden")}>Usual length</Label>
              <FormSelect
                id={`g-s-len-${i}`}
                value={r.minutes}
                onChange={(e) => set(i, { minutes: e.target.value })}
                aria-label="Usual length"
              >
                {LENGTHS.map((m) => (
                  <option key={m} value={m}>
                    {lengthLabel(m)}
                  </option>
                ))}
              </FormSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`g-s-price-${i}`} className={cn(i > 0 && "sm:hidden")}>Price ({data.currency})</Label>
              <Input
                id={`g-s-price-${i}`}
                value={r.price}
                onChange={(e) => set(i, { price: e.target.value })}
                inputMode="decimal"
                placeholder="optional"
                aria-label="Usual price"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
              aria-label={`Remove ${r.name || "this row"}`}
              className="col-span-2 h-8 justify-self-end sm:col-span-1 sm:h-9"
            >
              <Trash2 className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>
        ))}
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="mt-3"
        onClick={() => setRows((prev) => [...prev, { name: "", category: "other", minutes: "120", price: "" }])}
      >
        <Plus className="h-4 w-4" />
        Add another
      </Button>

      <Footer
        {...p}
        primary={filled.length > 0 ? `Save ${filled.length === 1 ? "service" : `${filled.length} services`} and continue` : "Continue"}
        skipLabel={filled.length > 0 || data.services.length === 0 ? "Skip for now" : null}
        onPrimary={() => {
          if (filled.length === 0) return p.next();
          p.run(async () => {
            const res = await saveServicesAction(filled);
            // Rows saved before a failure are in the list above now; keep
            // only the ones still to do.
            if (!res.ok && res.saved) setRows((prev) => prev.filter((r) => r.name.trim() !== "").slice(res.saved));
            return res;
          });
        }}
      />
    </>
  );
}

// ── 3. Your first client ─────────────────────────────────────────────────

function ClientStep({ data, ...p }: StepProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const has = data.clientCount > 0;

  return (
    <>
      <Heading icon={Users} title={has ? "Add another client?" : "Add your first client"}>
        A client is who you clean for and who you bill. Every job is attached to one. Name and
        address are enough to start; the rest can wait.
      </Heading>

      {has && (
        <DoneNote>
          You have {data.clientCount === 1 ? "1 client" : `${data.clientCount} clients`}
          {data.clients[0] ? `, most recently ${data.clients[0].name}` : ""}. Add another here, or
          continue.
        </DoneNote>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="g-c-name">Name</Label>
          <Input id="g-c-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dana Whitfield" maxLength={200} />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="g-c-address">Address</Label>
          <Input id="g-c-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Where you clean" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-c-phone">Phone</Label>
          <Input id="g-c-phone" type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(555) 123-4567" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-c-email">Email</Label>
          <Input id="g-c-email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
        </div>
      </div>

      <p className="mt-4 text-xs text-muted-foreground">
        Have a list already?{" "}
        <Link href="/app/clients/import?from=setup" className="font-medium text-foreground underline underline-offset-2">
          Import a spreadsheet
        </Link>{" "}
        instead, then come back with <strong>Back to setup</strong>.
      </p>

      <Footer
        {...p}
        primary={name.trim() ? "Save client and continue" : "Continue"}
        skipLabel={name.trim() || !has ? "Skip for now" : null}
        primaryDisabled={!name.trim() && !has}
        onPrimary={() => {
          if (!name.trim()) return p.next();
          p.run(() => saveFirstClientAction({ name, phone, email, address }));
        }}
      />
    </>
  );
}

// ── 4. Your first job ────────────────────────────────────────────────────

function JobStep({ data, ...p }: StepProps) {
  const first = data.services[0];
  const [clientId, setClientId] = useState(data.clients[0]?.id ?? "");
  const [serviceId, setServiceId] = useState(first?.id ?? "");
  const [date, setDate] = useState(data.tomorrow);
  const [time, setTime] = useState("09:00");
  const [minutes, setMinutes] = useState(String(first?.minutes ?? 120));
  const [price, setPrice] = useState(first?.priceCents ? (first.priceCents / 100).toFixed(2) : "");
  const [free, setFree] = useState(false);
  const [assignedTo, setAssignedTo] = useState("");

  const pickService = (id: string) => {
    setServiceId(id);
    const s = data.services.find((x) => x.id === id);
    if (!s) return;
    if (s.minutes) setMinutes(String(s.minutes));
    setPrice(s.priceCents ? (s.priceCents / 100).toFixed(2) : "");
  };

  const missing =
    data.services.length === 0 ? "services" : data.clients.length === 0 ? "client" : null;

  if (missing) {
    const back = GUIDE_STEPS.findIndex((s) => s.key === (missing === "services" ? "services" : "client")) + 1;
    return (
      <>
        <Heading icon={CalendarPlus} title="Book your first job">
          A job needs a client and a service, and {missing === "services" ? "you haven't added a service" : "you haven't added a client"} yet.
        </Heading>
        <Button type="button" variant="outline" onClick={() => p.go(back)}>
          <ArrowLeft className="h-4 w-4" />
          {missing === "services" ? "Add a service first" : "Add a client first"}
        </Button>
        <Footer {...p} primary="Continue without a job" skipLabel={null} onPrimary={p.next} />
      </>
    );
  }

  const lengthOptions = LENGTHS.includes(Number(minutes)) ? LENGTHS : [...LENGTHS, Number(minutes)].sort((a, b) => a - b);

  return (
    <>
      <Heading icon={CalendarPlus} title={data.bookingCount > 0 ? "Book another job?" : "Book your first job"}>
        One visit: who, what, when, and what it costs. Whoever you put on it sees it on their phone.
        Put a real one in, or a practice one you can delete later.
      </Heading>

      {data.bookingCount > 0 && (
        <DoneNote>
          You have {data.bookingCount === 1 ? "1 job" : `${data.bookingCount} jobs`} booked. Add another here, or continue.
        </DoneNote>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="g-j-client">Client</Label>
          <FormSelect id="g-j-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            {data.clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </FormSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-j-service">Service</Label>
          <FormSelect id="g-j-service" value={serviceId} onChange={(e) => pickService(e.target.value)}>
            {data.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </FormSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-j-date">Date</Label>
          <Input id="g-j-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-j-time">Start time</Label>
          <Input id="g-j-time" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-j-len">Length</Label>
          <FormSelect id="g-j-len" value={minutes} onChange={(e) => setMinutes(e.target.value)}>
            {lengthOptions.map((m) => (
              <option key={m} value={m}>
                {lengthLabel(m)}
              </option>
            ))}
          </FormSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="g-j-price">Price ({data.currency})</Label>
          <Input
            id="g-j-price"
            value={free ? "" : price}
            onChange={(e) => setPrice(e.target.value)}
            inputMode="decimal"
            placeholder={free ? "Free" : "What the client pays"}
            disabled={free}
          />
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
            This one is free
          </label>
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="g-j-who">Who&rsquo;s doing it?</Label>
          <FormSelect id="g-j-who" value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
            <option value="">Decide later</option>
            {data.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id === data.myMembershipId ? `Me (${m.name})` : m.name}
              </option>
            ))}
          </FormSelect>
          {data.members.length <= 1 && (
            <p className="text-xs text-muted-foreground">
              Your cleaners appear here once they&rsquo;ve joined. Inviting them is the next step.
            </p>
          )}
        </div>
      </div>

      <Footer
        {...p}
        primary="Book it and continue"
        primaryDisabled={!date || !time}
        onPrimary={() =>
          p.run(() =>
            saveFirstBookingAction({
              clientId,
              serviceId,
              when: `${date}T${time}`,
              minutes,
              price,
              free,
              assignedTo,
            }),
          )
        }
      />
    </>
  );
}

// ── 5. Your team ─────────────────────────────────────────────────────────

function TeamStep({ data, ...p }: StepProps) {
  const blank: GuideInviteRow = { name: "", email: "", role: "employee" };
  const [rows, setRows] = useState<GuideInviteRow[]>([{ ...blank }]);
  const [notice, setNotice] = useState<string | null>(null);
  const filled = rows.filter((r) => r.name.trim() !== "" || r.email.trim() !== "");
  const others = data.teamCount - 1;

  const set = (i: number, patch: Partial<GuideInviteRow>) =>
    setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <>
      <Heading icon={UserPlus} title="Bring in your team">
        Each person gets an email with a link to join. Cleaners land in the field app: their jobs,
        clocking in and out, checklists and photos. Nothing to install from an app store.
      </Heading>

      {(others > 0 || data.inviteCount > 0) && (
        <DoneNote>
          {others > 0 && `${others === 1 ? "1 other person is" : `${others} other people are`} on your team. `}
          {data.inviteCount > 0 &&
            `${data.inviteCount === 1 ? "1 invitation is" : `${data.inviteCount} invitations are`} waiting to be accepted.`}
        </DoneNote>
      )}
      {notice && (
        <p className="mb-4 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
          {notice}
        </p>
      )}

      <div className="space-y-2">
        {rows.map((r, i) => (
          <div key={i} className="grid gap-2 rounded-lg border border-border p-3 sm:grid-cols-[1fr_1.3fr_8.5rem] sm:border-0 sm:p-0">
            <div className="space-y-1">
              {i === 0 && <Label htmlFor={`g-t-name-${i}`}>Name</Label>}
              <Input id={`g-t-name-${i}`} value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Anna Kovalenko" aria-label="Name" maxLength={100} />
            </div>
            <div className="space-y-1">
              {i === 0 && <Label htmlFor={`g-t-email-${i}`}>Email</Label>}
              <Input id={`g-t-email-${i}`} type="email" inputMode="email" value={r.email} onChange={(e) => set(i, { email: e.target.value })} placeholder="anna@example.com" aria-label="Email" />
            </div>
            <div className="space-y-1">
              {i === 0 && <Label htmlFor={`g-t-role-${i}`}>Role</Label>}
              <FormSelect id={`g-t-role-${i}`} value={r.role} onChange={(e) => set(i, { role: e.target.value })} aria-label="Role">
                <option value="employee">Cleaner</option>
                <option value="manager">Manager</option>
                <option value="admin">Admin</option>
              </FormSelect>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" onClick={() => setRows((prev) => [...prev, { ...blank }])}>
          <Plus className="h-4 w-4" />
          Add another
        </Button>
        <p className="text-xs text-muted-foreground">
          Cleaners use the field app. Managers run the office day to day. Admins can change
          everything.
        </p>
      </div>

      <Footer
        {...p}
        primary={filled.length > 0 ? `Send ${filled.length === 1 ? "invite" : `${filled.length} invites`} and continue` : "Continue"}
        skipLabel={filled.length > 0 ? "Skip for now" : "It's just me for now"}
        primaryDisabled={filled.length === 0 && others <= 0 && data.inviteCount === 0}
        onPrimary={() => {
          if (filled.length === 0) return p.next();
          p.run(async () => {
            const res = await sendInvitesAction(filled);
            if (!res.ok && res.sent) setRows((prev) => prev.filter((r) => r.name.trim() !== "" || r.email.trim() !== "").slice(res.sent));
            if (res.ok && res.emailProblem) {
              // Saved, but at least one email didn't go: stay here and say so.
              setRows([{ ...blank }]);
              setNotice(
                "The invitations are saved, but at least one email didn't send. Open Employees to copy each person's invite link and send it yourself.",
              );
              return { ok: false, error: "" } as GuideResult;
            }
            return res;
          });
        }}
      />
    </>
  );
}

// ── 6. What clients hear ─────────────────────────────────────────────────

function MessagesStep({ data, ...p }: StepProps) {
  const [choice, setChoice] = useState<"essentials" | "custom" | "none">(
    data.messagesChosen ? "none" : "essentials",
  );
  const all = [
    {
      value: "essentials" as const,
      title: "The essentials",
      tag: "Most companies start here",
      body: "Booking confirmations, a reminder the day before, a notice when a job moves or is cancelled, overdue-invoice reminders, and a receipt when they pay. It also drafts an invoice when a job is done, and tells your cleaners when they're put on a job.",
    },
    {
      value: "custom" as const,
      title: "I'll pick each one myself",
      tag: null,
      body: "Turns automations on with nothing selected. You choose message by message in Settings.",
    },
    {
      value: "none" as const,
      // Once automations are set up, neither button here switches anything
      // off, so the third choice says what it does: nothing.
      title: data.messagesChosen ? "Leave it as it is" : "Nothing yet",
      tag: null,
      body: data.messagesChosen
        ? "Keeps exactly the switches you have now."
        : "Sollos sends nothing on its own. You can turn messages on whenever you're ready.",
    },
  ];
  const options = data.messagesChosen ? all.filter((o) => o.value !== "custom") : all;

  return (
    <>
      <Heading icon={MessageSquare} title="What should clients hear from you?">
        Sollos sends nothing to a client until you say so. Whatever you choose here, each client
        only gets messages by the channel they prefer, and you can change every switch later.
      </Heading>

      {data.messagesChosen && (
        <DoneNote>
          Automations are already set up for {data.orgName}. Picking the essentials only turns more
          on; it never switches off something you chose.
        </DoneNote>
      )}

      <div className="space-y-2" role="radiogroup" aria-label="What clients hear">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={choice === o.value}
            onClick={() => setChoice(o.value)}
            className={cn(
              "flex w-full items-start gap-3 rounded-xl border p-4 text-left transition-colors",
              choice === o.value
                ? "border-indigo-500 bg-indigo-500/5"
                : "border-border hover:bg-muted/40",
            )}
          >
            <span
              className={cn(
                "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border",
                choice === o.value ? "border-indigo-500" : "border-muted-foreground/40",
              )}
            >
              {choice === o.value && <span className="h-2 w-2 rounded-full bg-indigo-500" />}
            </span>
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {o.title}
                {o.tag && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                    {o.tag}
                  </span>
                )}
              </span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">{o.body}</span>
            </span>
          </button>
        ))}
      </div>

      <Footer
        {...p}
        primary="Finish"
        skipLabel={null}
        onPrimary={() => {
          if (choice === "none") return p.next();
          p.run(() => chooseClientMessagesAction(choice));
        }}
      />
    </>
  );
}

// ── Finished ─────────────────────────────────────────────────────────────

function Finished({ data }: { data: GuideData }) {
  const [pending, startTransition] = useTransition();
  const left = GUIDE_STEPS.filter((s) => !data.done[s.key]);

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="rounded-2xl border border-border bg-card p-6 text-center shadow-sm sm:p-9">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-500 text-white shadow-lg shadow-indigo-500/25">
          <Sparkles className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-xl font-semibold tracking-tight">
          {left.length === 0 ? `${data.orgName} is up and running` : "That's the guided part"}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          {left.length === 0
            ? "You can book jobs, your team can work them, and clients hear what you chose. The rest of setup is there when you want it: getting paid, payroll, texting, your website."
            : `You skipped ${left.map((s) => s.label.toLowerCase()).join(", ")}. They're waiting on the setup page whenever you're ready, with the rest of what Sollos can do.`}
        </p>
        <div className="mt-6 flex flex-col items-center justify-center gap-2 sm:flex-row">
          <Link
            href="/app/setup?view=all"
            className="inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90"
          >
            Set up the rest
            <ArrowRight className="h-4 w-4" />
          </Link>
          <Button
            type="button"
            variant="outline"
            className="h-10"
            disabled={pending}
            onClick={() => startTransition(() => completeOnboardingAction())}
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin" />}
            Go to the dashboard
          </Button>
        </div>
        <p className="mt-4 text-xs text-muted-foreground">
          The setup guide stays in <strong className="text-foreground">Help</strong>, so you can come
          back to it any time.
        </p>
      </div>
    </div>
  );
}
