import type { HelpArticle } from "./types";

export const article: HelpArticle = {
  slug: "first-steps",
  title: "Setting up your company",
  blurb: "The setup guide: seven guided steps to get running, then everything else a company sets up once, and a good order to do it in.",
  section: "Start here",
  paths: ["/app/setup"],
  keywords: ["onboarding", "get started", "setup", "set up", "new account", "first time", "checklist", "wizard", "setup guide", "walkthrough", "tour", "getting started", "import clients"],
  body: `
A new Sollos company opens on the **Setup guide**. It has two parts: seven short guided steps that get you running in about ten minutes, then a page of cards for everything else a company sets up once. This guide covers both, then the order that saves you redoing work.

The setup guide is for owners and admins. It's always at **Help → Setup guide**. While setup isn't finished, the sidebar also shows **Get started — Set up your workspace** at the top and the dashboard shows a *Finish setting up your workspace* banner. A brand-new company with no clients opens straight onto step one.

## The seven guided steps

Each step is one short screen, and it saves right there: you don't leave the guide. **Back** returns to the step before, **Skip for now** moves on without saving, and the bar at the top shows where you are (tap any segment to jump to that step). You can come back to any step later and it shows what you already have.

1. **Your company** — time zone, the currency you bill in, and your sales tax name and rate. The time zone is guessed from your device the first time; check it, because booking times are read in this zone and changing it later doesn't move jobs you already booked.
2. **Your brand** — your logo and brand colour, with a sample invoice showing how clients will see you. They go on invoices, estimates, booking emails and the client portal. No logo yet? Pick a colour and skip the logo; your company's initial stands in.
3. **Your services** — what you sell, each with a usual length and price. A new company starts with none: your services are yours to name. Tap a common one (Standard clean, Deep clean, Move-out clean and so on) to start a row, then change the name, length and price to suit. Every booking picks a service, so you need at least one before you can book.
4. **First client** — name, address, phone and email. Only the name is required. If you already have a list, **Import a spreadsheet** takes you to the importer.
5. **First job** — pick the client and service, a date and start time, the length and the price (or tick **This one is free**), and who's doing it, or **Decide later**. The length and price fill in from the service. If you haven't added a service or a client yet, this step sends you back to do that first.
6. **Your team** — a name, email and role for each person (**Cleaner**, **Manager** or **Admin**). Each gets an email with a link to join; cleaners land in the field app. Working alone? Press **It's just me for now**.
7. **What clients hear** — **The essentials** (booking confirmations, a reminder the day before, notices when a job moves or is cancelled, overdue-invoice reminders, a receipt on payment, a drafted invoice when a job is done, and a notice to cleaners put on a job), **I'll pick each one myself**, or **Nothing yet**. Sollos sends nothing to a client until you choose. See [Automations](help:automations).

After step seven you get two buttons: **Set up the rest** opens the overview, and **Go to the dashboard** finishes setup.

## The overview: set up the rest

**See everything** in the guide, or **Help → Setup guide**, opens the overview. The top lists the seven steps with which are done; each opens its step again. Below, **Set up the rest** has a card for each thing you set up once, in any order:

- **Get paid** — how clients pay you, card payments through Stripe or Square, your first invoice, and invoices that write and send themselves.
- **Your team's hours and pay** — pay periods.
- **Day-to-day work** — recurring clients, checklists, and importing your client list.
- **Reaching clients** — texting from your own number, the online booking page, and website forms.

Each card says what it's for and about how long it takes, shows **Done** once it is, and has a link to the page that sets it up and **Read the guide** for its help guide. Pages you open from a card show a banner — *You're setting up your workspace* — with a **Back to setup** button.

## Finishing setup

**Go to the dashboard** after step seven, or **Finish setup** at the bottom of the overview, marks setup finished for the whole company. That takes **Get started** out of the sidebar and the banner off the dashboard. The setup guide itself stays at **Help → Setup guide**, with everything you skipped still waiting.

## A good order to set things up

The guided steps are the minimum. Owners who do these, in roughly this order, avoid fixing things later. All of them are in **Settings** (owners and admins).

1. **Timezone** — new companies start on Eastern time (Toronto). If you're anywhere else, change it in [Settings → Time, money & holidays](/app/settings/currency) *before* booking anything: booking times and recurring schedules are read in this zone, and changing it later doesn't move bookings you already made.
2. **Time, money & holidays** — the time zone, how amounts display, the default sales tax on new invoices, and which region's statutory holidays mark the scheduler.
3. **Services** — the list you pick from when booking. A new company starts with none, so add what you sell; you can rename, edit or archive them later. Services drive reports, prices on new bookings, and which checklist a job gets.
4. **Branding** — logo and brand colour for invoices, client links, and your dashboard.
5. **Company profile** — your company's name, how you email clients, and the contact email and phone they see.
6. **Payment instructions** — what clients see when online payment isn't set up. To take card payments online, connect Stripe or Square under **Integrations** — see [Integrations](help:integrations) and [Getting paid](help:getting-paid).
7. **Your team** — in **Employees**, **Invite** sends someone a link to create their login (choose Employee, Manager, or Admin); **Add manually** adds someone who does the work but won't sign in. Decide roles with [Roles and permissions](help:roles-and-permissions); the rest is in [Employees](help:employees).
8. **Your clients** — add them one at a time, or use **Import CSV** on the Clients page to bring in a spreadsheet (duplicates are skipped). See [Clients](help:clients).
9. **Your first bookings** — one-off or recurring. See [Bookings](help:bookings) and [Recurring series](help:recurring-series).
10. **Invoicing** — **Settings → Invoicing** decides whether drafted invoices send themselves after a review window. See [Invoicing](help:invoicing) and, for clients billed every two weeks or monthly, [Billing cycles](help:billing-cycles).
11. **Pay periods** — **Settings → Payroll & timesheets** sets the pay-period calendar that Payroll and Timesheets follow. See [Timesheets and payroll](help:timesheets-and-payroll).
12. **Automations** — turn on the client messages and team alerts you want. See [Automations](help:automations). Texting from your own number is optional — see [Texting](help:texting).

Company-wide settings are covered together in [Company settings](help:company-settings).

## Common questions

**Where did Get started go?** Someone pressed **Go to the dashboard** at the end of the guide, or **Finish setup** on the overview. That marks setup finished for the company and takes the link out of the sidebar. The guide is still at **Help → Setup guide**.

**Why does Sollos keep opening the setup page?** A company that hasn't finished setup and has no clients opens on the setup guide. Add a client, or finish setup with **Go to the dashboard** at the end of the guide.

**"Invite your team" is ticked but I never invited anyone. Why?** It ticks when anyone besides you is on the team or an invitation exists — for example a co-owner or someone added manually.

**Will my clients get emails while I'm setting up?** Not from automations — every automation is off until you switch it on. Things you send yourself, such as pressing send on an invoice or estimate, do go out.

**Can an admin do the setup?** Yes. Owners and admins see the setup guide and can finish it. Managers don't see it.

**I booked jobs before fixing the time zone. Are they wrong?** Changing the time zone doesn't move existing bookings, so check the ones you made under the wrong zone and correct their times by hand.
`,
};
