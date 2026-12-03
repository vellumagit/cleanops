import Link from "next/link";
import {
  ArrowRight,
  Banknote,
  BookOpen,
  Check,
  ClipboardCheck,
  Clock,
  CreditCard,
  FileSpreadsheet,
  Globe,
  MessageSquareText,
  Palette,
  Receipt,
  Repeat,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { GUIDE_STEPS, type GuideStepKey } from "./guide-steps";
import { FinishSetupButton } from "./finish-setup-button";

/**
 * The whole of setup on one page: the six guided steps with where each
 * stands, then everything else a company sets up once, as cards. Each card
 * says what the thing is for, about how long it takes, whether it's done,
 * and links to the page that does it and the guide that explains it.
 *
 * This page stays reachable after setup is finished (Help links to it). The
 * old checklist disappeared for good the first time someone pressed Skip.
 */

export type HubStatus = {
  done: Record<GuideStepKey, boolean>;
  setupFinished: boolean;
  branding: boolean;
  paymentInstructions: boolean;
  cardPayments: boolean;
  invoicing: boolean;
  firstInvoice: boolean;
  payPeriods: boolean;
  texting: boolean;
  websiteForms: boolean;
  onlineBooking: boolean;
  checklists: boolean;
  recurring: boolean;
  manyClients: boolean;
};

const STEP_BLURB: Record<GuideStepKey, string> = {
  company: "Time zone, currency and sales tax.",
  services: "What you sell, with its usual length and price.",
  client: "Who you clean for and bill.",
  job: "One visit on the schedule.",
  team: "Invite your cleaners and office staff.",
  messages: "Confirmations, reminders and receipts.",
};

type Card = {
  key: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  body: string;
  time: string;
  href: string;
  cta: string;
  guide: string;
  done: boolean;
  /** What the status chip says when it's done. */
  doneLabel?: string;
};

type Group = { title: string; blurb: string; cards: Card[] };

function groups(s: HubStatus): Group[] {
  return [
    {
      title: "Look professional and get paid",
      blurb: "Do these before a client sees an invoice.",
      cards: [
        {
          key: "branding",
          icon: Palette,
          title: "Logo and brand colour",
          body: "Shown on invoices, estimates, booking emails and the client portal.",
          time: "2 min",
          href: "/app/settings/branding?from=setup",
          cta: "Add branding",
          guide: "company-settings#branding",
          done: s.branding,
        },
        {
          key: "pay",
          icon: Banknote,
          title: "How clients pay you",
          body: "E-transfer, cheque or bank details, printed on every invoice. Tips are set here too.",
          time: "2 min",
          href: "/app/settings/payment-methods?from=setup",
          cta: "Add payment instructions",
          guide: "getting-paid",
          done: s.paymentInstructions,
        },
        {
          key: "cards",
          icon: CreditCard,
          title: "Card payments",
          body: "Connect Stripe or Square and every invoice gets a Pay button.",
          time: "10 min",
          href: "/app/settings/integrations?from=setup",
          cta: "Connect Stripe or Square",
          guide: "getting-paid",
          done: s.cardPayments,
          doneLabel: "Connected",
        },
        {
          key: "invoice",
          icon: Receipt,
          title: "Your first invoice",
          body: "Run it once end to end: pick a finished job, check it, send it.",
          time: "2 min",
          href: "/app/invoices/new?from=setup",
          cta: "Create an invoice",
          guide: "invoicing",
          done: s.firstInvoice,
        },
        {
          key: "invoicing",
          icon: Wallet,
          title: "Invoices that write and send themselves",
          body: "Draft an invoice when a job is done, and send it for you after a review window.",
          time: "5 min",
          href: "/app/settings/invoicing?from=setup",
          cta: "Set up invoicing",
          guide: "billing-cycles#settings-invoicing",
          done: s.invoicing,
          doneLabel: "On",
        },
      ],
    },
    {
      title: "Your team's hours and pay",
      blurb: "Needed before your first pay day.",
      cards: [
        {
          key: "payroll",
          icon: Clock,
          title: "Pay periods",
          body: "Weekly, every two weeks, twice a month or monthly. Sollos prepares each period for you to check. Each person's pay rate is on their page in Employees.",
          time: "3 min",
          href: "/app/settings/payroll?from=setup",
          cta: "Set your pay schedule",
          guide: "timesheets-and-payroll",
          done: s.payPeriods,
        },
      ],
    },
    {
      title: "Day-to-day work",
      blurb: "What makes the schedule run itself.",
      cards: [
        {
          key: "recurring",
          icon: Repeat,
          title: "Recurring clients",
          body: "Weekly, two-weekly or monthly cleans, booked ahead automatically with the same crew.",
          time: "2 min each",
          href: "/app/bookings/new?from=setup",
          cta: "Book a recurring clean",
          guide: "recurring-series",
          done: s.recurring,
        },
        {
          key: "checklists",
          icon: ClipboardCheck,
          title: "Checklists",
          body: "What a clean includes, room by room. Attach one to a service and every job gets it.",
          time: "5 min",
          href: "/app/checklists?from=setup",
          cta: "Build a checklist",
          guide: "checklists",
          done: s.checklists,
        },
        {
          key: "import",
          icon: FileSpreadsheet,
          title: "Bring in your client list",
          body: "Import a spreadsheet from another tool. Duplicates are skipped.",
          time: "5 min",
          href: "/app/clients/import?from=setup",
          cta: "Import clients",
          guide: "clients",
          done: s.manyClients,
        },
      ],
    },
    {
      title: "Reaching clients",
      blurb: "Optional. Add these when you're ready to grow.",
      cards: [
        {
          key: "texting",
          icon: MessageSquareText,
          title: "Texting from your own number",
          body: "Confirmations and reminders by text, to clients who opt in.",
          time: "10 min, then a wait for approval",
          href: "/app/settings/sms?from=setup",
          cta: "Set up texting",
          guide: "texting",
          done: s.texting,
          doneLabel: "On",
        },
        {
          key: "booking",
          icon: Globe,
          title: "Online booking page",
          body: "A page where clients pick a service and a time themselves.",
          time: "10 min",
          href: "/app/settings/online-booking?from=setup",
          cta: "Set up online booking",
          guide: "website-forms",
          done: s.onlineBooking,
          doneLabel: "Published",
        },
        {
          key: "forms",
          icon: Globe,
          title: "Website forms",
          body: "Send your website's contact and quote forms straight into Leads.",
          time: "10 min, with your web person",
          href: "/app/settings/intake-forms?from=setup",
          cta: "Connect a form",
          guide: "website-forms",
          done: s.websiteForms,
        },
      ],
    },
  ];
}

export function SetupHub({
  status,
  orgName,
}: {
  status: HubStatus;
  orgName: string;
}) {
  const firstUndone = GUIDE_STEPS.findIndex((s) => !status.done[s.key]);
  const coreDone = GUIDE_STEPS.filter((s) => status.done[s.key]).length;
  const all = groups(status);
  const cards = all.flatMap((g) => g.cards);
  const restDone = cards.filter((c) => c.done).length;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-8">
      {/* Part 1 */}
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">Get running</h2>
            <p className="text-xs text-muted-foreground">
              The six things {orgName} needs before the first job. About ten minutes.
            </p>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {coreDone} of {GUIDE_STEPS.length} done
          </span>
        </div>
        <ol className="grid gap-2 sm:grid-cols-2">
          {GUIDE_STEPS.map((s, i) => {
            const done = status.done[s.key];
            const Icon = s.icon;
            return (
              <li key={s.key}>
                <Link
                  href={`/app/setup?step=${i + 1}`}
                  className={cn(
                    "flex h-full items-center gap-3 rounded-xl border p-3 transition-colors hover:bg-muted/40",
                    done ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-card",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                      done ? "bg-emerald-600 text-white" : "bg-muted text-muted-foreground",
                    )}
                  >
                    {done ? <Check className="h-4 w-4" strokeWidth={3} /> : <Icon className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">
                      {i + 1}. {s.label}
                    </span>
                    <span className="block text-xs text-muted-foreground">{STEP_BLURB[s.key]}</span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-muted-foreground">
                    {done ? "Change" : "Do it"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        {firstUndone >= 0 && (
          <Link
            href={`/app/setup?step=${firstUndone + 1}`}
            className="mt-3 inline-flex h-10 items-center gap-2 rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground shadow transition-colors hover:bg-primary/90"
          >
            {coreDone === 0 ? "Start the guide" : `Continue: ${GUIDE_STEPS[firstUndone].label.toLowerCase()}`}
            <ArrowRight className="h-4 w-4" />
          </Link>
        )}
      </section>

      {/* Part 2 */}
      <section className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-2 border-t border-border pt-6">
          <div>
            <h2 className="text-sm font-semibold">Set up the rest</h2>
            <p className="text-xs text-muted-foreground">
              In any order, whenever you need them. Each one links to its guide.
            </p>
          </div>
          <span className="text-xs tabular-nums text-muted-foreground">
            {restDone} of {cards.length} done
          </span>
        </div>

        {all.map((g) => (
          <div key={g.title}>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {g.title}
            </h3>
            <p className="mb-2 text-xs text-muted-foreground">{g.blurb}</p>
            <ul className="grid gap-2 sm:grid-cols-2">
              {g.cards.map((c) => {
                const Icon = c.icon;
                return (
                  <li
                    key={c.key}
                    className={cn(
                      "flex h-full flex-col rounded-xl border p-4",
                      c.done ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-card",
                    )}
                  >
                    <div className="flex items-start gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        <Icon className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <p className="text-sm font-medium">{c.title}</p>
                          {c.done ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                              <Check className="h-3 w-3" strokeWidth={3} />
                              {c.doneLabel ?? "Done"}
                            </span>
                          ) : (
                            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">
                              {c.time}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">{c.body}</p>
                      </div>
                    </div>
                    <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 pl-12 pt-3 text-xs">
                      <Link href={c.href} className="inline-flex items-center gap-1 font-medium text-foreground underline-offset-2 hover:underline">
                        {c.done ? "Open" : c.cta}
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                      <Link
                        href={`/app/help/${c.guide}`}
                        className="inline-flex items-center gap-1 text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        <BookOpen className="h-3 w-3" />
                        Read the guide
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </section>

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 p-4">
        <p className="text-xs leading-5 text-muted-foreground">
          {status.setupFinished ? (
            <>
              This page lives in <strong className="text-foreground">Help</strong>. Everything on it
              is also in <strong className="text-foreground">Settings</strong>.
            </>
          ) : (
            <>
              Done for now? Finishing takes <strong className="text-foreground">Get started</strong>{" "}
              out of the sidebar. This page stays in <strong className="text-foreground">Help</strong>.
            </>
          )}
        </p>
        {status.setupFinished ? (
          <Link href="/app" className="text-xs font-medium underline underline-offset-2">
            Back to the dashboard
          </Link>
        ) : (
          <FinishSetupButton />
        )}
      </section>
    </div>
  );
}
