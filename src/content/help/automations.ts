import type { HelpArticle } from "./types";

export const article: HelpArticle = {
  slug: "automations",
  title: "Automations",
  blurb: "Every automatic message and job: to clients, to your crew, to the office, and what Sollos does for you — plus the master switch, presets, who receives client messages, and timing.",
  section: "Settings & connections",
  paths: [
    "/app/settings/automations",
    "/app/settings/automations/clients",
    "/app/settings/automations/crew",
    "/app/settings/automations/office",
    "/app/settings/automations/done-for-you",
    "/app/settings/team",
    "/app/settings/team-alerts",
    "/app/settings/thresholds",
  ],
  keywords: ["reminders", "automatic emails", "workflow", "auto", "master switch", "preset", "digest", "thresholds", "auto-complete", "auto-void", "auto-archive", "expire estimates", "overtime warning"],
  body: `
Automations are Sollos doing the remembering: confirmations, reminders, review asks, invoice drafts, team alerts, housekeeping. There's a **fixed set** of them, each with an on/off switch — no automation builder, no custom triggers, no editable email templates. You choose from the list; Sollos runs them on schedule.

**Everything starts off.** A new company sends nothing automatically until you turn on the master switch and the automations you want — so nobody gets emailed while you're still importing clients. The one exception is the email alert for new website leads (below). Automation settings are for **owners and admins**.

They all live under **Settings → Automations**, sorted by who they reach. Tabs across the top move between the pages:

- **Overview** — the master switch, quiet mode, the presets, and how many switches are on on each page.
- **Messages to clients** — everything a client hears from you, and who receives client messages.
- **Messages to your crew** — new jobs, schedules, nudges to show up and clock out, pay and training.
- **Alerts to the office** — new leads, problems with today's work, reviews, money and summaries.
- **Done for you** — the bookkeeping: drafting, completing, expiring, voiding and archiving. Sends nothing.

The subject pages (**Invoicing**, **Recurring invoices**, **Payroll & timesheets**, **Website & lead forms**) show which automations act on them, whether each is on, and a link to its switch — see [On the subject pages](help:automations#on-the-subject-pages). Two switches that are features rather than automations, the team feed and dividing crew hours, are on **Settings → How the team works**.

## The master switch

The banner at the top of the **Automations** overview says **Automations are on** or **Automations are off**. It covers every automation page; when it's off, each page says so at the top, with a link back to the switch.

- **Off** — nothing runs at all: no automated emails, texts, invoice drafts, reminders or housekeeping, wherever the switch lives. Invoice auto-send stops too, and drafts waiting to go out are held. Press **Turn automations on**.
- **On** — only the automations you've switched on run. **Turn all off** is your one-click "stop everything".

The master switch doesn't touch buttons you press yourself: sending an invoice or estimate, offering a shift, requesting SMS opt-in.

**Turning it back on starts fresh.** Nothing is saved up while it's off, so there's no pile of messages waiting. Reminders and schedules only look ahead, and review requests (ours and the Google one) leave alone any visit from before you switched on. What does carry over is money and housekeeping: invoice drafts that were held go out on their usual schedule, overdue reminders pick up their weekly rhythm, and past jobs are closed.

The master switch stops automations, not alerts about today's work. Someone who hasn't clocked in, a no-show to decide on, a shift left running: those still reach the office, because a business that's running needs them.

### Quiet mode

Below the master switch, **Quiet mode** stops everything the account would send: emails, texts and phone alerts, to clients and to your team, including the ones you send by hand. The one thing that still goes is a sign-in link a client asks for themselves. It's meant for a demo or test account between uses. Visits, invoices and the bell inside the app carry on as usual, so turning it off leaves nothing to catch up on. While it's on, a blue bar across the top of every page says so.

Don't turn it on for a business you run: nobody would be told anything, not even that someone hasn't shown up.

## Presets

Three starting points sit on the **Automations** overview. Presets only ever turn things **on** — they never switch off something you enabled — and each one also turns the master switch on. They reach across the pages: the larger ones also tell your crew and the office, and do some bookkeeping.

- **The essentials** (recommended) — booking confirmation, rescheduled and cancelled emails, the 24-hour reminder email, the push to an employee when they're assigned a job, auto-drafting an invoice when a job is completed, overdue invoice reminders, and the receipt on payment.
- **Full service** — the essentials plus estimate follow-ups, internal review requests, Google review requests, rebooking prompts, the weekly and monthly operations digests, employee daily and weekly schedules, auto-complete past bookings, and the unassigned booking alert.
- **I'll pick myself** — **Start empty** turns the master switch on and enables nothing; choose below.

**Messages to your crew** and **Alerts to the office** each have **Turn all of these on**, which turns on every switch on that page and nothing else. Neither page reaches a client. **Messages to clients** and **Done for you** have no such button on purpose: each client message is a decision about what your clients hear, and voiding invoices changes money.

## How the pages are laid out

Each page groups its switches by moment (on Messages to clients: estimates, when a visit is booked or changes, before the visit, getting paid, reviews and rebooking). Every group says how many of its switches are on.

The grey tag beside each switch says when it fires. Where it shows a clock time, that time is in UTC, not your local time. Anything that times or completes a switch (how many days, how long before, your Google review link) appears just under it once it's on.

## Who actually receives a client message

Turning a switch on never spams anyone by itself. Every client message passes a chain:

1. The **switch** on Messages to clients turns the message type on (and the master switch must be on).
2. **Default client notifications** — your house rule: **Email only**, **Text only**, **Email + text**, or **No notifications**.
3. The **client's own settings** win over the house default. In the per-client manager at the bottom of **Messages to clients** (or on the client's page) you can set a client to follow the default, choose a channel per category — **Booking updates**, **Billing**, **Reviews & rebooking** — or mark them **Do not contact**. **Quick setup** offers **Everything**, **Essentials only**, **Nothing** and **Follow default**. Tick **Advanced automations** to mute individual messages for one client.
4. **Texts** additionally need texting turned on and the client's SMS opt-in (they replied YES; STOP always wins). No opt-in, no text — ever. See [Texting (SMS)](help:texting).

Review and rebooking messages are **email-only**: a client set to **Text** for that category gets nothing, and **Both** sends just the email. With **Text only** as your house default, review asks and rebooking nudges never reach clients who follow the default.

A company that wants nothing sent to unconfigured clients sets the house default to **No notifications** and switches clients on one by one.

**Do not contact** means Sollos doesn't message that client. It doesn't stop their account working: their jobs still auto-complete and their invoices are still drafted.

## Every switch on Messages to clients

**Estimates**

- **Estimate follow-up** — emails the client a "still interested?" check-in 7 days after you sent an estimate that hasn't been approved or declined, and a "last chance" email at 14 days.

**When a visit is booked or changes**

- **Booking confirmation email** — to the client when a booking is created or confirmed for them.
- **Booking confirmation text** — the same by text: service, date and a contact number.
- **Booking rescheduled email** — to the client when a booking's time changes, showing the old and new slot.
- **Booking rescheduled text** — the new time by text. For clients opted in to texts this replaces the email — one notice, not both.
- **Booking cancelled email** — to the client when a booking is cancelled. (The assigned cleaner gets a push separately, so they don't turn up.)
- **Booking cancelled text** — by text; replaces the email for opted-in clients.

**Before the visit**

- **24-hour booking reminder to client** — email roughly 24 hours before the visit with the service, time and address. Once per booking.
- **24-hour booking reminder text** — sent alongside the email: the text gets noticed, the email carries the details.
- **Same-day reminder text** — a short text a couple of hours before the visit: *"Hi, this is [your company] checking in. Your clean is scheduled for 10:00 AM today. See you then!"* Choose how long before (1 to 4 hours, normally 2) and the earliest time it may go out (normally 8:00 AM); nothing is sent after 9:00 PM. A text due too early waits until then, so a 9:00 AM visit is texted at 8:00. It's skipped when that leaves less than 40 minutes, so an 8:00 AM visit gets the day-before reminder only. Sent once per visit, and again only if the visit moves. Skipped for a visit booked after the text would have gone out. To leave one client out, open them under **Per-client control**, tick **Advanced automations** and mute **Same-day reminder text**.

**Getting paid**

- **Overdue invoice reminder** — a polite reminder to the client every 7 days while an invoice is past due. Stops once it's paid.
- **Receipt + review request on payment** — a receipt and a review link when an invoice is marked paid.

**Reviews and rebooking**

- **Internal review request** — emails a review link (hosted by Sollos) after a completed booking, at most as often as its cadence (below). These reviews feed the dashboard rating, per-employee scores and bonus rules. Under the switch, **Wait at least** sets how long after the visit ends before asking (default 120 minutes).
- **Google review request** — emails your Google review link 48 hours after a client's *first* completed booking; if they haven't clicked, a reminder a week later, then on the gap you set (**Then remind every**, default 30 days) until the limit you set (**Stop after**, default 5 reminders). Stops the moment they click. Your **Google review link** is saved just under this switch; nothing is sent without it.
- **Rebooking prompt** — a "ready for your next clean?" email 14 or more days after a completed job, only when the client has nothing booked, at most as often as its cadence.

## Every switch on Messages to your crew

**New work**

- **Notify employee on booking assignment** — a push to the cleaner when a booking is assigned to them.
- **Job assignment text to employee** — the same by text, from your texting number.
- **Job starting soon push to employee** — a push to the assigned cleaner shortly before the job starts.

**Their schedule**

- **Employee daily schedule** — a morning email to each cleaner listing today's jobs: time, client, address, length and notes.
- **Employee weekly schedule** — a Sunday preview of each cleaner's week ahead.

**Showing up and clocking out**

- **Shift still unconfirmed** — asks a cleaner to confirm a shift they haven't answered, the day before and again 2 hours before it starts; at the second nudge you're told too, so you can check or reassign.
- **Nobody clocked in yet** — nudges the assigned cleaner 15 minutes after start time if nobody has clocked in. Goes to the crew, not to you.
- **Forgotten clock-out reminders** — reminds a cleaner still clocked in past the job's expected end, repeating at **Remind every**; at **Cap the shift & alert after**, the shift is capped, flagged for review and managers are notified, plus a text to the owner. Hours are never silently reduced — you confirm or correct the flagged shift.

Shift still unconfirmed and Forgotten clock-out reminders start with the cleaner and then tell the office too.

**Hours, time off and pay**

- **Overtime warning** — a Friday email to any employee within 20% of the weekly hours set under the switch (default 40).
- **PTO request decision email** — to the employee when their time-off request is approved, declined or cancelled.
- **Payroll paid receipt** — to each employee when a payroll run is marked paid.

**Training**

- **Training assignment email** — to an employee when a training module is assigned, with a link to start.
- **Certification expiry reminder** — to an employee 30 and 7 days before a completed certification expires.

## Every switch on Alerts to the office

**New business**

- **Email me when a lead comes in** — every owner and admin, plus your contact email, get each website inquiry or estimate request. **On by default, and not paused by the master switch** — a missed lead costs more than a stray email.
- **Text me when a lead comes in** — the same as a short text to owners' and admins' profile phones and your contact phone. Needs texting on; counts toward your included texts.
- **Stale-estimate alert to you** — tells owners and admins (in the app, plus one push) when an estimate has sat in *Sent* for 7+ days with no decision.

**Today's work**

- **Unassigned booking alert** — emails owners and admins when a booking within 24 hours still has no cleaner. Silent when everything is staffed.
- **Job finished with no clock-in** — tells you 30 minutes after a job's expected end when someone was assigned but nobody clocked in at all, before auto-complete turns it into an invoice. Silent if your team doesn't use clock-in.

**Reviews**

- **Notify admin on new review** — an in-app notification to owners and admins when a client leaves a review.
- **Low review alert** — emails owners and admins the full text of any review of 3 stars or less.

**Money**

- **Morning invoice review digest** — emails owners and admins each morning with yesterday's completed jobs and any invoices auto-sending later that day. Silent on quiet days.
- **Stripe payout notification** — emails owners when Stripe sends a payout to your bank, with the amount and arrival date.

**Summaries**

- **Weekly operations digest** — Monday email to owners and admins: last week's revenue, jobs completed and cancelled, average rating, overdue invoices, unassigned bookings ahead.
- **Monthly operations digest** — on the 1st: last month's revenue, job counts, rating, top clients, top performer, new clients.
- **Sollos product updates** — a short email about what's new in Sollos, at most weekly and only when there's news. Each owner can unsubscribe from their own copy.

Which of these reach *you* is your own choice, under **What alerts you**; these switches decide whether Sollos sends them at all.

## Every switch on Done for you

None of these send anything; they change records inside Sollos.

**Estimates**

- **Draft a booking when an estimate is approved** — creates a *pending*, unassigned placeholder booking (tomorrow, 9 AM) linked to the estimate, so scheduling can't be forgotten. You still pick the real date, time and cleaner. Nothing is sent to the client for it.
- **Auto-expire stale estimates** — flips estimates in *Sent* with no activity to *Expired*. Set the number of days under the switch (default 30).

**Visits**

- **Auto-complete past bookings** — marks bookings still *Pending* or *Confirmed* as *Completed* once they're far enough in the past (default 24 hours; set under the switch).

**Invoices**

- **Auto-draft invoice on job complete** — creates a draft invoice when a booking is marked completed.
- **Auto-generate recurring invoices** — on the weekly, biweekly, monthly or quarterly schedules set up on **Settings → Recurring invoices**. See [Billing cycles](help:billing-cycles).
- **Auto-void long-overdue invoices** — off means Sollos never voids anything by itself. On, it voids unpaid invoices once they're past due by the number of days set under the switch (default 1 year), logs each, emails owners and admins, and stops overdue reminders for them.

**Records**

- **Auto-archive old records** — hides finished bookings, invoices and estimates older than the age set under the switch (default 2 years) from the default lists. Nothing is deleted.

## How the team works

**Settings → How the team works** holds features you can switch on. All start off, and none depends on the master switch.

- **Show team feed** — shows the **Feed** in the office and field app. Off hides it.
- **Divide team-job hours across the crew** — on a job with two or more cleaners, the field app shows each their share of the hours. Doesn't change the visit window, pay or the client's bill.
- **Stamp the date and time on job photos** — prints the date and time in the corner of every photo the team adds to a job from then on, so the proof stays with the picture when it's downloaded or sent on. Earlier photos aren't changed, and a stamp can't be removed. See [Bookings](help:bookings#photos).
- **Cleaners can update supplies** — gives cleaners a **Supplies** screen in the field app where they change a count or press **Running low**. See [Inventory](help:inventory#cleaners-updating-supplies).

One more switch of this kind sits at the bottom of [Messages to clients](/app/settings/automations/clients), under **What clients can see**:

- **Clients can see job photos** — a client who signs in to the portal sees the photos your team added to their own visits, each with the date and time it was added. They can look, not add or delete. Off keeps photos with your team. See [The client portal](help:client-portal#a-visit).

## On the subject pages

**Invoicing**, **Recurring invoices**, **Payroll & timesheets** and **Website & lead forms** each show an **Automations for this** box: the automations that act on that subject, whether each is on, and a link to the page with its switch. The switches themselves are only under Settings → Automations, so there's one place to change each.

## Asking rarely: the cadence knobs

Two automations have an **At most** dropdown beside their switch, because asking too often is worse than not asking:

- **Internal review request** — **After every clean (30-day minimum gap)**, **4× a year**, **2× a year**, or **Once a year**, per client. A client who already left a review inside that window isn't asked again. Clients can always *volunteer* a review from their portal — every finished visit has a link — so asking can be rare without reviews being rare.
- **Rebooking prompt** — **Monthly (30-day minimum gap)**, **4× a year**, **2× a year**, or **Once a year**. It only targets clients with no future booking, 14+ days after their last clean, and never someone whose last visit was more than 6 months ago.

**Google review requests** are separate and even more restrained: one ask after the first completed job, one reminder a week later, then on the gap you set up to the limit you set — and it stops the instant they click.

## Invoice auto-send lives elsewhere

Auto-sending drafted invoices is set up at [Settings → Invoicing](/app/settings/invoicing), not here: a send time, and a rhythm (the day after the job, after a set number of hours, or one day each week). It covers per-job invoices; clients on a weekly, biweekly or monthly billing cycle keep their own schedule. Every draft still has hold and send-now escape hatches. It obeys the master switch. Details in [Billing cycles](help:billing-cycles).

## Timing settings

Eight automations have a number that sets their timing. Each one sits just under its own switch and appears once the switch is on. Change the number and press **Save** beside it. (These used to share a page called Automation thresholds; its old address now opens the Automations overview.)

**Leaving a number blank turns that timer off** for your company even while the switch is on — except overtime and the three review timings, which always need a number.

- **Auto-expire stale estimates** → **Expire after** *N* days with no answer. On Done for you. Default 30.
- **Auto-complete past bookings** → **Mark completed** *N* hours after the scheduled time. On Done for you. Default 24.
- **Auto-archive old records** → **Archive after** *N* days (at least 180). On Done for you. Default 730 (2 years).
- **Auto-void long-overdue invoices** → **Void when** *N* days past due (at least 30). On Done for you. Default 365.
- **Overtime warning** → **Overtime starts at** *N* hours a week; anyone within 20% of it gets the Friday email. On Messages to your crew. Default 40.
- **Internal review request** → **Wait at least** *N* minutes after the visit ends (30 to 1,440). On Messages to clients. Default 120. The ask goes out with the next daily run once this has passed.
- **Google review request** → **Then remind every** *N* days (7 to 180, default 30) and **Stop after** *N* reminders (0 to 24, default 5). On Messages to clients.

## The fine print that keeps you safe

- Marketing-style emails (rebooking prompts, Google review asks) carry their own one-click unsubscribe. Unsubscribing stops only those — never booking confirmations or invoices.
- Buttons you press yourself — sending an invoice or estimate, offering a shift ([Shift offers](help:shift-offers)), requesting SMS opt-in — work whatever the automation switches say.
- A $0 invoice is never auto-sent.

## Common questions

**I turned on the booking confirmation but my client didn't get it. Why?** Check the master switch is on, then the client: their own settings may say **Do not contact** or have booking updates off, your house default may be **No notifications**, or they have no email on file. The per-client manager shows a warning when a choice can't be delivered.

**How do I stop every automatic email at once?** Press **Turn all off** at the top of the **Automations** overview. Everything stops — including invoice auto-send — except the new-lead email alert, which has its own switch on **Alerts to the office**.

**Does using a preset turn off what I already set up?** No. Presets only turn things on.

**Can I edit the wording of the emails?** No. The messages are a fixed set; your logo and brand colour come from **Settings → Branding**, and your business name from **Settings → Company profile**.

**Why are the times on the page in UTC?** The tags show when each job runs on Sollos's clock. Emails that depend on "today" — like a cleaner's daily schedule — still use your company's time zone to decide which jobs to include.

**My bookings keep turning to Completed by themselves. Why?** **Auto-complete past bookings** is on. It completes *Pending* or *Confirmed* bookings 24 hours (or your threshold) after their scheduled time. Turn it off on **Done for you**, or change the hours under its switch.

**Where did Automation thresholds go?** Each timing setting now sits under the switch it times — see [Timing settings](help:automations#timing-settings).

**What's the difference between Alerts to the office and What alerts you?** The switches on Alerts to the office decide whether Sollos sends an office alert at all, for the whole company. **What alerts you** (in your notifications) is each person's own choice of which of those reach their phone and email.

**How do I stop clients being asked for reviews so often?** Set the **At most** dropdown beside **Internal review request** to 4×, 2× or once a year.

**Where's the switch for the morning invoice digest?** On **Alerts to the office**, under Money. Settings → Invoicing shows whether it's on and links there.

**Where did Client messages and Team alerts & housekeeping go?** Their switches are now on the four Automations pages, sorted by who they reach; the old addresses open the Automations overview.
`,
};
