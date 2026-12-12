/**
 * Every automation Sollos has, sorted by WHO IT REACHES: one page each under
 * Settings → Automations (Brian, 2026-12-02: "why is all my internal
 * automation organized under client messages?").
 *
 * The rule: anything Sollos does by itself lives under Automations, sorted by
 * who it reaches. Subject pages (Invoicing, Payroll, Recurring invoices,
 * Website & lead forms) link here instead of carrying switches. Two switches
 * that are features rather than automations (the team feed, dividing crew
 * hours) live on Settings → How the team works.
 *
 * Plain data, no page code, so the server actions can build each page's
 * "turn all of these on" list from it and the two can never disagree.
 * src/lib/automation-defaults.ts still decides who an automation reaches for
 * the engine; automation-pages.test.ts checks every page against it.
 */
import type { LucideIcon } from "lucide-react";
import {
  Archive,
  Banknote,
  BarChart3,
  Briefcase,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  Clock,
  FileText,
  GraduationCap,
  Inbox,
  Receipt,
  Star,
  Timer,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import type { AutomationKey } from "./actions";

export type AutomationDef = {
  key: AutomationKey;
  title: string;
  description: string;
  trigger: string;
  /** On unless the company turned it off: the one exception to opt-in
   *  (lead alerts fired before they had a switch). */
  defaultOn?: boolean;
  /** Runs even with the master switch off. */
  ignoresMaster?: boolean;
};

export type AutomationGroup = {
  id: string;
  label: string;
  /** What happens in this moment when its switches are on. */
  outcome: string;
  icon: LucideIcon;
  automations: AutomationDef[];
};

export type AutomationPageId = "clients" | "crew" | "office" | "done-for-you";

export type AutomationPage = {
  id: AutomationPageId;
  path: string;
  title: string;
  /** The tab label. */
  short: string;
  description: string;
  /** A "turn all of these on" button. Not on Clients (each message is a
   *  decision about what clients hear) or Done for you (voiding invoices
   *  changes money and deserves its own press). */
  bundle: boolean;
  groups: AutomationGroup[];
};

export const AUTOMATION_PAGES: AutomationPage[] = [
  {
    id: "clients",
    path: "/app/settings/automations/clients",
    title: "Messages to clients",
    short: "Clients",
    description: "Everything Sollos says to your clients by itself: confirmations, reminders, invoices, review asks. Who receives them is just below the messages.",
    bundle: false,
    groups: [
      {
        id: "winning",
        label: "Estimates",
        outcome: "A client who hasn't answered an estimate hears from you again.",
        icon: FileText,
        automations: [
          {
            key: "estimate_followup_email",
            title: "Estimate follow-up",
            description:
              "7 days after sending an estimate that hasn't been approved or declined, emails the client a 'still interested?' check-in. A second 'last chance' email fires at 14 days before the estimate auto-expires at day 30.",
            trigger: "Daily scan at 09:30 UTC",
          },
        ],
      },
      {
        id: "booked",
        label: "When a visit is booked or changes",
        outcome: "The client is told when a visit is booked, moved or cancelled.",
        icon: CalendarPlus,
        automations: [
          {
            key: "booking_confirmation_email",
            title: "Booking confirmation email",
            description:
              "Sends the client an email when a new booking is created or confirmed for them.",
            trigger: "Booking → Created",
          },
          {
            key: "booking_confirmation_sms",
            title: "Booking confirmation text",
            description:
              "Texts the client when a new booking is confirmed, with the service type, date, and a contact number. Requires Twilio + the client's SMS opt-in.",
            trigger: "Booking → Created",
          },
          {
            key: "booking_rescheduled_email",
            title: "Booking rescheduled email",
            description:
              "Emails the client when a booking's scheduled time changes, showing both the old and new slot.",
            trigger: "Booking → Rescheduled",
          },
          {
            key: "booking_rescheduled_sms",
            title: "Booking rescheduled text",
            description:
              "Texts the client the new time when a booking moves. Replaces the rescheduled email for clients who've opted in to texts — one notice, not both.",
            trigger: "Booking → Rescheduled",
          },
          {
            key: "booking_cancelled_email",
            title: "Booking cancelled email",
            description:
              "Emails the client when a booking's status flips to cancelled. The assigned employee is pushed separately so they don't show up.",
            trigger: "Booking → Cancelled",
          },
          {
            key: "booking_cancelled_sms",
            title: "Booking cancelled text",
            description:
              "Texts the client when their visit is cancelled. Replaces the cancellation email for opted-in clients — one notice, not both.",
            trigger: "Booking → Cancelled",
          },
        ],
      },
      {
        id: "before",
        label: "Before the visit",
        outcome: "A reminder the day before, and a text on the day if you want one.",
        icon: Clock,
        automations: [
          {
            key: "booking_reminder_client_email",
            title: "24-hour booking reminder to client",
            description:
              "Emails the client roughly 24 hours before their booking with a heads-up about the service, time, and address. Sent at most once per booking.",
            trigger: "Daily cron, ~18:00 UTC",
          },
          {
            key: "booking_reminder_client_sms",
            title: "24-hour booking reminder text",
            description:
              "Texts the client roughly 24 hours before their booking. Sent alongside the email reminder — the text gets the nudge noticed; the email carries the address and details.",
            trigger: "Daily cron, ~18:00 UTC",
          },
          {
            key: "same_day_reminder_sms",
            title: "Same-day reminder text",
            description:
              "Texts the client on the day: \"Hi, this is [your company] checking in. Your clean is scheduled for 10:00 AM today. See you then!\" Sent once per visit, and again only if the visit moves. Goes to clients who have opted in to texts and get booking updates by text.",
            trigger: "Before each confirmed visit",
          },
        ],
      },
      {
        id: "paid",
        label: "Getting paid",
        outcome: "Overdue invoices are chased; paid ones get a receipt.",
        icon: Receipt,
        automations: [
          {
            key: "invoice_overdue_reminder",
            title: "Overdue invoice reminder",
            description:
              "Sends the client a polite reminder once every 7 days while an invoice is past due. Stops automatically once the invoice is marked paid.",
            trigger: "Invoice → Overdue (daily cron)",
          },
          {
            key: "invoice_paid_receipt",
            title: "Receipt + review request on payment",
            description:
              "Sends the client a payment receipt and a link to leave a review after their invoice is marked paid.",
            trigger: "Invoice → Paid",
          },
        ],
      },
      {
        id: "growing",
        label: "Reviews and rebooking",
        outcome: "Happy clients are asked for a review; quiet ones are nudged to book again.",
        icon: Star,
        automations: [
          {
            key: "review_request_after_completion",
            title: "Internal review request",
            description:
              "Emails the client a Sollos-hosted review link after a completed booking — at most as often as the cadence below, and never within the same window as a review they already left. Clients can always volunteer a review from their portal (every finished visit has a link); the cadence only limits the ASKING. Powers the dashboard rating, per-employee scores, and bonus rules.",
            trigger: "Daily cron, ~10:00 UTC",
          },
          {
            key: "gbp_review_request",
            title: "Google review request",
            description:
              "Emails the client your Google review link 48 hours after their FIRST completed booking. If they haven't clicked, it reminds them on the gap you set below until the limit you set below. Stops the moment they click. Needs your Google review link, just below.",
            trigger: "Daily cron, ~11:00 UTC",
          },
          {
            key: "rebooking_prompt_email",
            title: "Rebooking prompt",
            description:
              "14+ days after a completed job, if the client has no future booking on the calendar, emails them a friendly 'ready for your next clean?' nudge — at most as often as the cadence below, per client.",
            trigger: "Daily scan at 15:00 UTC",
          },
        ],
      },
    ],
  },
  {
    id: "crew",
    path: "/app/settings/automations/crew",
    title: "Messages to your crew",
    short: "Crew",
    description: "What Sollos tells your cleaners by itself: new jobs, their schedule, nudges to show up and clock out, pay and training.",
    bundle: true,
    groups: [
      {
        id: "work",
        label: "New work",
        outcome: "A cleaner hears about a job the moment it's theirs, and again just before it starts.",
        icon: Briefcase,
        automations: [
          {
            key: "booking_assignment_notify",
            title: "Notify employee on booking assignment",
            description:
              "Sends a push notification to the assigned employee when a booking is assigned to them.",
            trigger: "Booking → Assigned",
          },
          {
            key: "booking_assignment_sms",
            title: "Job assignment text to employee",
            description:
              "Texts the assigned employee when a booking is assigned to them. Field crews check SMS more reliably than push — a no-show is worse than a spammy text.",
            trigger: "Booking → Assigned",
          },
          {
            key: "job_starting_soon_push",
            title: "Job starting soon push to employee",
            description:
              "Pushes the assigned cleaner shortly before a job's start time — a last-line 'you're up' nudge on top of the daily schedule email.",
            trigger: "Hourly scan",
          },
        ],
      },
      {
        id: "schedule",
        label: "Their schedule",
        outcome: "Each morning's jobs, and the week ahead on Sunday night.",
        icon: CalendarDays,
        automations: [
          {
            key: "employee_daily_schedule",
            title: "Employee daily schedule",
            description:
              "Morning email to each cleaner with every job on their plate today — time, client, address, duration, and per-job notes.",
            trigger: "Daily at 06:00 UTC",
          },
          {
            key: "employee_weekly_schedule",
            title: "Employee weekly schedule",
            description:
              "Sunday-night preview of the week ahead for each cleaner. Sets expectations before Monday morning.",
            trigger: "Sundays at 18:00 UTC",
          },
        ],
      },
      {
        id: "showing",
        label: "Showing up and clocking out",
        outcome: "Nudges before a shift, at its start, and when a clock-out is forgotten. Some of these tell the office too.",
        icon: Timer,
        automations: [
          {
            key: "shift_confirm_reminder",
            title: "Shift still unconfirmed",
            description:
              "Asks a cleaner to confirm a shift they haven't answered — once the day before, and again two hours before it starts. At that second nudge you're told too: \"Anna hasn't confirmed today's 3:00 PM at Amanda DeGroot\", so you can check with them or reassign while there's still time. Each nudge is sent once per shift.",
            trigger: "24 hours and 2 hours before an unconfirmed shift",
          },
          {
            key: "job_not_started_nudge",
            title: "Nobody clocked in yet",
            description:
              "Nudges the assigned cleaner when a job's start time has passed and nobody has clocked in — while showing up is still possible. Goes to the crew, not to you; someone running fifteen minutes late isn't news. Sent once per job.",
            trigger: "15 minutes after a job's start time",
          },
          {
            key: "shift_clock_out_reminder",
            title: "Forgotten clock-out reminders",
            description:
              "Reminds a cleaner who is still clocked in past their job's expected end, then repeats. Once your grace period is up, the shift is capped, flagged for review, and your managers are notified (plus a text to the owner). Hours are never silently reduced — you confirm or correct the flagged shift yourself. Set both intervals below.",
            trigger: "Every 30 minutes",
          },
        ],
      },
      {
        id: "pay",
        label: "Hours, time off and pay",
        outcome: "Overtime warnings, time-off decisions and pay receipts.",
        icon: Wallet,
        automations: [
          {
            key: "overtime_warning",
            title: "Overtime warning",
            description:
              "Friday email to any employee whose week-to-date hours are within 20% of the weekly hours set below (40 unless you change it).",
            trigger: "Fridays at 15:00 UTC",
          },
          {
            key: "pto_status_notify",
            title: "PTO request decision email",
            description:
              "Emails the employee when their time-off request is approved, declined, or cancelled.",
            trigger: "PTO → Approved / Declined / Cancelled",
          },
          {
            key: "payroll_paid_receipt",
            title: "Payroll paid receipt",
            description:
              "Emails each employee a receipt when a payroll run is marked paid, showing amount, hours, regular/bonus/PTO breakdown.",
            trigger: "Payroll Run → Marked Paid",
          },
        ],
      },
      {
        id: "training",
        label: "Training",
        outcome: "New training, and certifications about to expire.",
        icon: GraduationCap,
        automations: [
          {
            key: "training_assigned_notify",
            title: "Training assignment email",
            description:
              "Emails the employee when a new training module is assigned to them, with a direct link to start.",
            trigger: "Training → Assigned",
          },
          {
            key: "certification_expiry_reminder",
            title: "Certification expiry reminder",
            description:
              "Emails the employee 30 days and 7 days before a completed training certification expires, with a link to retake.",
            trigger: "Daily scan at 14:00 UTC",
          },
        ],
      },
    ],
  },
  {
    id: "office",
    path: "/app/settings/automations/office",
    title: "Alerts to the office",
    short: "Office",
    description: "What Sollos tells owners and admins by itself: new leads, problems with today's work, reviews, money and summaries.",
    bundle: true,
    groups: [
      {
        id: "leads",
        label: "New business",
        outcome: "New leads, and estimates nobody has answered.",
        icon: Inbox,
        automations: [
          {
            key: "lead_alert_email",
            title: "Email me when a lead comes in",
            description:
              "Every owner and admin, plus your organization's contact email (Settings → Company profile), gets the website inquiry, estimate request or social/chat lead with the person's name, phone, email and what they asked. On by default and not paused by the master switch — a missed lead costs more than a stray email.",
            trigger: "Website form → Sollos",
            defaultOn: true,
            ignoresMaster: true,
          },
          {
            key: "lead_alert_sms",
            title: "Text me when a lead comes in",
            description:
              "The same news as a short text from your own number to every owner's and admin's profile phone plus your organization's contact phone. Needs texting turned on (Settings → SMS / Texting) and counts against your included texts.",
            trigger: "Website form → Sollos",
          },
          {
            key: "stale_estimate_alert",
            title: "Stale-estimate alert to you",
            description:
              "Pings owners/admins (in-app + one aggregate push) when an estimate has sat in Sent for 7+ days with no decision, so follow-up doesn't slip.",
            trigger: "Daily scan at 09:00 UTC",
          },
        ],
      },
      {
        id: "today",
        label: "Today's work",
        outcome: "A job with nobody on it, and a job that ended with no clock-in.",
        icon: TriangleAlert,
        automations: [
          {
            key: "unassigned_booking_alert",
            title: "Unassigned booking alert",
            description:
              "Emails owners/admins when a booking is within 24 hours and still has no cleaner assigned. Silent on days where everything is staffed — no empty alerts.",
            trigger: "Daily scan at 22:00 UTC",
          },
          {
            key: "no_clock_in_alert",
            title: "Job finished with no clock-in",
            description:
              "Tells you when a job's whole window has passed with somebody assigned but no clock-in at all — no evidence the work happened. Arrives before auto-complete turns it into an invoice, so you can confirm or cancel it first. One alert covering every such job, sent once each. Silent if your team doesn't use clock-in.",
            trigger: "30 minutes after a job's expected end",
          },
        ],
      },
      {
        id: "reviews",
        label: "Reviews",
        outcome: "Every new review, and a louder alert for a low one.",
        icon: Star,
        automations: [
          {
            key: "review_submitted_notify",
            title: "Notify admin on new review",
            description:
              "Sends an in-app notification to owners and admins when a client submits a review.",
            trigger: "Review → Submitted",
          },
          {
            key: "low_review_alert",
            title: "Low review alert",
            description:
              "Emails owners/admins when a client leaves a review of 3 stars or less, with the full review text so you can respond quickly.",
            trigger: "Review → Submitted (rating ≤ 3)",
          },
        ],
      },
      {
        id: "money",
        label: "Money",
        outcome: "The invoices about to go out, and payouts reaching your bank.",
        icon: Banknote,
        automations: [
          {
            key: "invoice_review_digest",
            title: "Morning invoice review digest",
            description:
              "Emails owners/admins each morning with yesterday's completed jobs and any invoices auto-sending later today — your window to fix or hold anything before a client sees it. Silent on days with nothing to report.",
            trigger: "Daily, early morning",
          },
          {
            key: "stripe_payout_alert",
            title: "Stripe payout notification",
            description:
              "Emails owners when Stripe sends a payout to your bank account, with the amount and expected arrival date.",
            trigger: "Stripe → payout.paid webhook",
          },
        ],
      },
      {
        id: "summaries",
        label: "Summaries",
        outcome: "A weekly and a monthly recap, and news from Sollos.",
        icon: BarChart3,
        automations: [
          {
            key: "weekly_ops_digest",
            title: "Weekly operations digest",
            description:
              "Monday-morning recap of last week: revenue, jobs completed/cancelled, average rating, overdue invoices, and unassigned bookings in the week ahead.",
            trigger: "Mondays at 08:00 UTC",
          },
          {
            key: "monthly_ops_digest",
            title: "Monthly operations digest",
            description:
              "1st-of-month recap of the prior month: revenue, job counts, rating, top clients by revenue, top performer, and new clients added.",
            trigger: "1st of each month at 09:00 UTC",
          },
          {
            key: "product_changelog_email",
            title: "Sollos product updates",
            description:
              "Emails you a short summary of what's new in Sollos when we ship meaningful changes. At most weekly; nothing on a quiet week. On by default and not paused by the master switch. Each owner can unsubscribe from their own copy.",
            trigger: "Weekly, only when there's something to report",
            defaultOn: true,
            ignoresMaster: true,
          },
        ],
      },
    ],
  },
  {
    id: "done-for-you",
    path: "/app/settings/automations/done-for-you",
    title: "Done for you",
    short: "Done for you",
    description: "Bookkeeping Sollos does by itself. None of these send anything; they create, complete, expire or archive records. Each one's timing is under its switch.",
    bundle: false,
    groups: [
      {
        id: "estimates",
        label: "Estimates",
        outcome: "An approved estimate gets a placeholder booking; an unanswered one expires.",
        icon: FileText,
        automations: [
          {
            key: "auto_booking_on_estimate_approval",
            title: "Draft a booking when an estimate is approved",
            description:
              "When you mark an estimate approved, creates a PENDING placeholder booking linked to it (tomorrow 9 AM, unassigned) so scheduling the job can't be forgotten. You still pick the real date, time, and cleaner. No client messages are sent for the placeholder.",
            trigger: "Estimate → Approved",
          },
          {
            key: "auto_expire_stale_estimates",
            title: "Auto-expire stale estimates",
            description:
              "Flips estimates in Sent status with no answer to Expired once they pass the number of days set below (30 unless you change it), so your estimates list stays focused on live opportunities.",
            trigger: "Daily at 03:00 UTC",
          },
        ],
      },
      {
        id: "visits",
        label: "Visits",
        outcome: "Visits whose time has passed are marked completed.",
        icon: CheckCircle2,
        automations: [
          {
            key: "auto_complete_past_bookings",
            title: "Auto-complete past bookings",
            description:
              "Marks bookings still in Pending or Confirmed status as Completed once their scheduled time is further in the past than the hours set below (24 unless you change it). Prevents ghost jobs cluttering the list.",
            trigger: "Daily at 02:00 UTC",
          },
        ],
      },
      {
        id: "invoices",
        label: "Invoices",
        outcome: "Finished jobs and recurring schedules become draft invoices; very old unpaid ones are voided.",
        icon: Receipt,
        automations: [
          {
            key: "auto_invoice_on_job_complete",
            title: "Auto-draft invoice on job complete",
            description:
              "Creates a draft invoice for the client automatically when a booking is marked completed. Pair with auto-send (Settings → Invoicing) to also email it at a set time the next day — or review and send each one yourself.",
            trigger: "Booking → Completed",
          },
          {
            key: "auto_recurring_invoices",
            title: "Auto-generate recurring invoices",
            description:
              "Generates invoices on the schedules you set in Settings → Recurring invoices. Supports weekly, biweekly, monthly, and quarterly cadences.",
            trigger: "Daily at 06:30 UTC",
          },
          {
            key: "auto_void_overdue_invoices",
            title: "Auto-void long-overdue invoices",
            description:
              "Off means Sollos never voids an invoice by itself. On, it voids unpaid invoices once they are this far past due (1 year unless you change it just below), logs each one and emails owners and admins. Also stops overdue reminders to that client.",
            trigger: "Daily at 03:30 UTC",
          },
        ],
      },
      {
        id: "records",
        label: "Records",
        outcome: "Old finished records are archived so lists stay quick.",
        icon: Archive,
        automations: [
          {
            key: "auto_archive_old_records",
            title: "Auto-archive old records",
            description:
              "Archives finished bookings, invoices, and estimates older than the age set below (2 years unless you change it) so the default list views stay fast. Archived rows are hidden but not deleted.",
            trigger: "Daily at 04:30 UTC",
          },
        ],
      },
    ],
  },
];

/** The feature switches on Settings → How the team works. */
export const TEAM_FEATURES: AutomationDef[] = [
  {
    key: "feed_visible",
    title: "Show team feed",
    description:
      "When on, the Feed tab appears in both the admin and field apps with a shared activity stream. When off, the feed routes 404 and nav links are hidden.",
    trigger: "Feed feature toggle",
  },
  {
    key: "divide_crew_hours",
    title: "Divide team-job hours across the crew",
    description:
      "When two or more cleaners work a job together, show each of them their share of the hours (job length ÷ crew) in the field app. Does not change the visit window, pay, or the client's bill.",
    trigger: "Applies to any job with 2+ crew",
  },
  {
    key: "stamp_job_photos",
    title: "Stamp the date and time on job photos",
    description:
      "When on, every photo your team adds to a job gets the date and time printed in its corner, so the proof stays with the picture when it is downloaded or sent on. It uses the time the phone's camera recorded. Photos added before you turn this on are not changed, and a stamp can't be removed afterwards.",
    trigger: "When a job photo is added",
  },
  {
    key: "cleaners_update_supplies",
    title: "Cleaners can update supplies",
    description:
      "When on, your cleaners get a Supplies screen in their app. They can see every inventory item, change its count, or press Running low. Low-stock alerts then go out as usual, including to anyone outside the company you added to an item. When off, only owners, admins and managers change counts.",
    trigger: "Cleaner app",
  },
];

/**
 * What clients can see in their portal. A feature switch like the two above:
 * it sends nothing and doesn't answer to the automations master switch
 * (fetchClientVisitPhotos reads its own setting only). Shown on Messages to
 * clients, the page an owner opens to decide what clients get.
 */
export const CLIENT_FEATURES: AutomationDef[] = [
  {
    key: "client_job_photos",
    title: "Clients can see job photos",
    description:
      "When on, a client who signs in sees every photo your team added to their own visits (before, after and other), each with the date and time it was added. Clients can look but not add or delete. When off, photos stay with your team.",
    trigger: "Client portal",
  },
];

export function automationPage(id: AutomationPageId): AutomationPage {
  const page = AUTOMATION_PAGES.find((p) => p.id === id);
  if (!page) throw new Error(`No automation page "${id}"`);
  return page;
}

/** Every key on one page, in page order. */
export function pageKeys(id: AutomationPageId): AutomationKey[] {
  return automationPage(id).groups.flatMap((g) => g.automations.map((a) => a.key));
}

/** Which page an automation lives on, for links from subject pages. */
export function pageOf(key: AutomationKey): AutomationPage | null {
  return AUTOMATION_PAGES.find((p) => p.groups.some((g) => g.automations.some((a) => a.key === key))) ?? null;
}
