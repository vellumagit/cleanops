import type { HelpArticle } from "./types";

export const article: HelpArticle = {
  slug: "client-portal",
  title: "The client portal",
  blurb: "How clients get in with just their email, inviting them, what each portal page lets them do, and what you see when they use it.",
  section: "Website & portal",
  paths: [
    "/app/settings/online-booking",
    "/client/(portal)",
    "/client/(portal)/jobs",
    "/client/(portal)/jobs/[id]",
    "/client/(portal)/invoices",
    "/client/(portal)/request",
  ],
  keywords: ["customer login", "self-service", "client app", "client account", "portal invite", "skip a visit", "pay online", "client sign in", "booking page", "online booking", "booking link", "request a clean"],
  body: `
The client portal is the client's own sign-in to Sollos. They see their visits and invoices, leave a note for the cleaner, skip a visit, pay, and ask for a new booking. It saves you phone calls: the small things reach you as tidy requests instead of interruptions.

## How a client gets in

Any client with an email address on file can get in, with no setup and no password:

**From something you sent them (the easy way).** Every invoice page and every visit page opened from a booking email has a **See all my cleans and invoices** button. They press it, and Sollos emails a message from your company with one button, **Open my cleans**. They press that and they're in. There's nothing to type, and no address to remember.

**From the sign-in page.** They go to **sollos3.com/clients**, or press **Client sign-in** at the top of sollos3.com, and type the email you have for them. The same email arrives with the same button.

The button works once, for an hour. Next time they ask for a new one the same way.

Sign-in emails go out even when your account is in quiet mode, because the client asked for them.

If the email they type isn't the one on their profile, nothing arrives. That is on purpose: the page gives the same answer either way, so nobody can use it to find out who your clients are. If a client says no email came, check the address on their profile.

## Your booking page

Your own page for clients, on a link you choose, such as sollos3.com/book/your-company. It carries your logo, colour and words, and has two big buttons: **Ask for a clean** and **See my cleans**. Put the link on your website, your cards and your messages.

You have no page until you make one. Owners and admins set it up in **Settings → Clients → Online booking**:

1. **Choose your link** and press **Make my page, as a draft**. Your company's name is suggested; change it if you like.
2. Write a **Headline** and **A few words about you**.
3. Under **Services on your page**, tick the services a visitor should see. For each, choose **Show the price**, **Show as "From $X"**, or **Don't show a price**. Prices come from Settings → Services.
4. Press **Save**, then **Preview** to look at it. A draft opens only for you and your office. To anyone else the link shows "not found".
5. Press **Publish** when you're happy.

**Take it down** hides the page again and keeps everything you set up. Changing the **Link name** changes your link, and the old one stops working, so update it anywhere you shared it.

### Putting it on your website

Under **Put it on your website** on the same settings page are two things to copy into your own website. In most website builders they go in a block called "HTML", "Embed" or "Code".

- **A button**: a "Book a clean" button in your colour that opens your booking page. It's only a link, so it works on every website.
- **The whole page, on your website**: your booking page appears inside your own page, and grows to fit it. Visitors ask for a clean or book a time without leaving your site. **See my cleans** opens in a new tab, because signing in can't happen inside another website. If your website builder won't accept it, use the button.

You paste either one once. Anything you change here later shows up on your website by itself. While your page is a draft, both show "not found".

### When you can be booked

Below the page's own settings, **When you can be booked** sets the times your page can offer. It feeds the preview underneath, so you can check it against your calendar before you let anyone pick a time.

- **Can a visitor pick a time?** Starts at **No, requests only**. See *Letting visitors pick a time* below.
- **Opening hours**: tick the days you take bookings and set the hours. A new page has none saved, so it is closed every day until you press **Save hours and people**. Weekdays nine to five are filled in as a start.
- **Notice you need**: in hours. 24 means nobody can book for sooner than this time tomorrow.
- **How far ahead**: in days.
- **Gap between jobs**: minutes kept clear before and after a cleaner's other jobs, for travel.
- **Changes and cancellations**: in hours, 48 to start. Up to this long before a visit a client can cancel it themselves (and move it, if visitors can book straight away). Closer than this, a cancel comes to your Requests page first.
- **Start times every**: 15 minutes, 30 minutes, or an hour.
- **Who takes online bookings**: only the people you tick are ever offered. Nobody is ticked to start with.

Each service in **Services on your page** also shows its length and takes a number of cleaners. The length comes from Settings → Services and is the hours for one person. If your crews share a job's hours, a two-hour job for two cleaners is offered as one hour on site.

**What a visitor would see** lists the open start times for one service over seven days. Pick the **Service** and a **From** date and press **Show**. A time is listed when enough ticked people are free: not on approved time off, inside the hours they gave, and not on another job (with your gap either side). Hover a time to see who is free. A statutory holiday is closed if you have a holiday region set. A day with no times says why, such as **Closed.**, **Too soon: inside the notice you ask for.** or **No open times: nobody is free.**

### Letting visitors pick a time

**Can a visitor pick a time?** has three settings:

- **No, requests only**: your page has **Ask for a clean** and nothing else. This is where every page starts.
- **Yes, and I confirm each one**: a visitor picks a time and the visit is saved as **Pending**. The time is held, so nobody else can take it, and the visitor is emailed that it isn't confirmed yet.
- **Yes, booked straight away**: the visit is saved as **Confirmed** and the visitor gets a confirmation. You can set how many a week go through this way: see *A limit on bookings a week* below.

With either "Yes", your page leads with one big **Book a clean** button. Beneath it are two smaller ones: **Request a date**, which opens the request form for someone who can't see a time that suits, and **See my cleans**. Book a clean asks one thing a screen: what they'd like, which day, what time, then the address and their name and email. Only services that are ticked to show and have a length can be booked this way. If nobody is ticked to take online bookings, or no hours are saved, there are no times to pick.

What a booking does:

- It is an ordinary visit on your calendar, marked **Booked online**, with the service's length and price from Settings → Services.
- **Nobody is put on it.** You choose who does it. It stays on your dashboard as **booked online, needs a cleaner**, with a **Put a cleaner on it** button, until someone is on it.
- A time is only offered while enough of your ticked cleaners are free then, and a visit nobody is on yet still holds a person's time. So two free cleaners means two visitors can have ten o'clock, and a third can't, even before you've put anyone on them.
- Owners, admins and managers get a **New online booking** notification and an email, or **Online booking to confirm** when you confirm each one. They're in the Schedule group of your [notification choices](/app/notifications/choices): with Schedule switched off there, you still see them in the bell but get no email or phone alert.
- Someone new is added to your **Leads** and becomes a client once the visit is confirmed. If the email is already on a client's profile, the visit goes on that client's record. The page tells the visitor nothing about that client.
- What the visitor typed under "Anything we should know?" shows to the crew as the client's note for that visit.
- A confirmed visitor always gets a confirmation email with a button to see or change the visit: your own confirmation if you have it switched on, a plain one from your company if you don't.

**To confirm a held booking**, open it and set its status to **Confirmed**. The visitor gets the confirmation then. **To decline it**, set it to **Cancelled**, which gives the time back.

### A limit on bookings a week

With **Yes, booked straight away**, **Bookings a week without asking you** sets how many visits a week your page can book on its own. Say 10: the first 10 booked online for a week go straight on your calendar. From then on, a booking for that week is held and waits for you to confirm, as if you confirmed each one. Other weeks carry on as normal. Leave it empty for no limit.

- A week is Monday to Sunday, and it's the week of the visit, not the day it was booked.
- It counts visits booked online for that week, from your page or a client's own account, whether they're confirmed or still waiting for you. Cancelled ones don't count, and neither do visits your office books.
- Visitors see **We confirm this one by email** on the days it applies to, before they pick a time.
- A client can't move a visit that was booked online into a week that has reached the limit. Moving it within its own week is fine.
- **What a visitor would see** shows how many are booked for each week it lists.

It sits on top of your cleaners' free time: a time is still only offered when enough of the people you ticked are free.

If two people press the same time at the same moment and there's only room for one, whoever pressed first gets it and the other is shown the times still open.

**Ask for a clean** (called **Request a date** on a page that takes bookings) is a short form: what they'd like, a day and time of day that suit them, the address, and their name, email and phone. It asks; it doesn't book. When someone sends it:

- It lands on your [Requests](/app/bookings/requests) page, and owners, admins, and managers get a "New booking request" notification. The owner is emailed too.
- Someone new is added to your **Leads**. If the email is already on a client's profile, the request goes on that client's record.
- The visitor gets a short email from your company saying the request arrived and that nothing is booked yet.

## Inviting a client

An invite is a way to send a client the link yourself. It is not needed for them to get in. Owners and admins invite clients from the client's profile:

1. Make sure the client has an email address on file.
2. On their profile, press **Invite to portal**. The same button is on the **Client portal** card on their edit page.
3. Sollos emails them an **Open my cleans** link and shows you the link in a **Portal invite sent** window, with **Copy**, so you can also text it to them. They open it, press one button, and they're in.

The link works once, for 14 days. It's only shown in that window. Sending the invite again makes a new link and switches the old one off. The profile button tells you where things stand:

- **Invite pending**: sent, not used yet. Press it to resend.
- **Resend invite**: the invite expired.
- **Portal active**: the client has been in at least once.

To try the link yourself, open it in a private browser window. In your normal window you're signed in as staff, and the link will say so.

## The sign-in page

On sollos3.com/clients:

- **Email me a link** is the one main button. It is all most clients ever need.
- **I have a password** is for clients who chose a password before November 2026. It switches to email and password, with **I forgot my password** to set a new one.

Both sign-in pages start with two big choices, **I'm a client** and **I'm on the team**, so someone on the wrong one can switch with one press. The top of every page on sollos3.com has **Client sign-in** and **Team sign-in**; on a phone, client sign-in is the bar across the top.

One login opens one client record. If the same email is on file with two cleaning companies that use Sollos, the client sees the one that has had them longest.

Archiving a client locks them out. Restoring them lets them back in, with nothing more to do.

## Home

The home screen greets the client by first name and shows:

- **Upcoming cleans**: their next three confirmed visits. Each one opens the visit.
- **To pay**: up to three invoices still owing, each with a **Pay now** button.
- A reminder that every finished visit has a link to leave a review.

The tabs along the bottom are **Home**, **My cleans**, **New clean**, and **Invoices**. The top of every page shows your company's name, and the bottom shows your phone number (from Settings, Email & contact) for a client who would rather call.

> Clients never see **Pending** visits. Pending means you've pencilled a job in but haven't committed to it, such as the placeholder from an approved estimate. A visit appears in the portal once it's confirmed.

## My cleans

**My cleans** lists **Upcoming** visits, the next one first, and **Past** ones, the latest first, with the date and time, service, length, address, and status. Each list shows ten, with a button for the rest. Cancelled visits show as cancelled. A finished visit has a **Leave a review** link. Once the client has left a review, their stars show instead (see [Reviews](help:reviews)).

## A visit

Tapping a visit shows the service, status, date and time, roughly how long it takes, the address, and who's coming (**Your cleaner** or **Your cleaners**). Visits that aren't cancelled have **Add to Google Calendar** and **Apple / Outlook (.ics)** links.

**Photos from this visit.** When you've turned on **Clients can see job photos** (at the bottom of [Messages to clients](/app/settings/automations/clients), under **What clients can see**), the visit also shows every photo your team added to it, grouped as Before, After and Other, each with the date and time it was added. Tapping one opens it full size. Clients can look but can't add or delete, and they only ever see photos of their own visits. The switch is off until you turn it on; while it's off the section isn't shown at all. **Home photos & videos** are never shown to clients this way.

For a confirmed or pending visit that hasn't started, the client has three buttons.

**Leave a note for this visit.** For example, "Please skip the bathroom this week, it's just been redone." The note:

- Goes to the assigned cleaner's job screen in the field app as a highlighted card, and they get a notification.
- Shows on the booking as **Client note for this visit**, and owners, admins, and managers get a notification.
- Applies to this visit only. It never changes the booking's standing notes.
- Arrives already marked done. It's information, not a request waiting on you.
- Can be changed or removed by the client, under **What you've told us**, until the visit starts. The crew and the office are told each time. A note you typed for them after a phone call stays as you wrote it.

Notes can be up to 1,000 characters. A note that looks like a card number is refused.

**Ask to move this visit.** The client writes when would suit them better. Nothing changes on the schedule:

- It lands on your [Requests](/app/bookings/requests) page as an open question, with their words.
- Owners, admins, and managers get a notification and an email.
- The crew is not told. The visit goes ahead as booked until you move it.

**Move to another time.** Shown instead of "Ask to move this visit" when your booking page is set to **Yes, booked straight away** (see *Letting visitors pick a time*). The client picks a day and a time and presses **Yes, move my clean**:

- The times offered are the ones the visit's own crew is free, inside your opening hours, with your gap either side of their other jobs. The same people stay on the job.
- The visit moves at once. Owners, admins and managers get a "moved a visit" notification, the crew gets the usual rescheduled notice, and the calendars follow.
- It is on the booking's record as *Moved their visit from … to …*.
- A visit booked online that nobody is on yet can be moved too. A time is offered when enough of your ticked cleaners are free, the same as when it was booked, and the "moved a visit" notice reminds you nobody is on it yet.
- It isn't offered when the visit is closer than your notice period, has nobody assigned (unless it was booked online), has people on their own split times, or has already been moved three times by the client. The page then says to ask or call.

**Skip a visit.** What happens depends on how soon the visit is. The 48 hours below is the starting notice period; you can change it under **Changes and cancellations** in **Settings → Clients → Online booking**:

- **48 hours or more away**: the button reads **Skip this cleaning**. The visit is cancelled straight away. You get a notification, and so does the assigned crew. It comes off the calendars, and the rest of a recurring schedule carries on as normal.
- **Less than 48 hours away**: the button reads **Ask to skip**. Nothing is cancelled yet. The request goes to your [Requests](/app/bookings/requests) page for you to approve or decline, and owners, admins, and managers get a notification and an email. See [Requests](help:requests).

Under **What you've told us**, the client sees their notes, moves and requests, in their own words. A request to move shows as **Waiting on the office** until you handle it. A skip shows as **Cancelled** (done automatically), **Sorted** (you handled it), or **Waiting on the office**.

Once a visit has started, finished, or been cancelled, the buttons are gone and the client sees why: for example, "Your cleaner has already started. Call the office if you need to change something now."

## The button in booking emails

Every booking confirmation, day-before reminder, and reschedule email has a **See or change this visit** button. It opens that one visit with no sign-in: when it is, what it is, where, and who's coming, under your company's name. From there the client has the same three choices as above: leave a note, ask to move it, or cancel it.

- The link opens that visit and nothing else. To see everything, the client signs in with their email.
- It stops working a week after the visit, and straight away if you archive the client.
- Texts don't carry the link, only emails.

## Book a clean (when you take bookings online)

If your booking page is published and **Can a visitor pick a time?** is switched on, the **New clean** tab opens the same picker your page has: the service, the day, the time. A signed-in client isn't asked for their name, email or phone. Their address is filled in from their record, and they can add a note.

The visit goes on their own client record, not a new lead, with the service's price. It's booked straight away or held for you to confirm, exactly as your page is set. Nobody is put on it, as for any online booking: you get a "New online booking" notice and email saying it came from their client account, and it's on your dashboard until you put a cleaner on it.

A link under the picker, **Ask for a clean instead**, still opens the request form below. When booking online is off, New clean is the request form, as before.

## Ask for a clean

On the **New clean** tab (or, when you take bookings online, from **Ask for a clean instead**), the client fills in:

- **What do you need cleaned?** (required). It starts filled in with the service from their last booking.
- **Preferred date** and **Preferred time**: **Flexible**, **Morning**, **Afternoon**, or **Evening**.
- **Address**: leave it blank to use the one on file.
- **Anything we should know?**

They press **Send request** and see **Request received**. On your side:

- The request lands on your Requests page, and owners, admins, and managers get a "New booking request" notification.
- The owner is emailed too.
- **Create booking** on the request opens a booking with everything they said filled in. Saving it marks the request scheduled.

A client can send five requests an hour.

## Invoices and paying

**My invoices** lists invoices you've sent, with the amount, number, date, due date, and status. Drafts are never shown, so a client doesn't see a bill before you've reviewed it. Invoices still owing (sent, overdue, or partly paid) have a **Pay now** button. Paid invoices have a link to view them.

**Pay now** opens the invoice's own page. If you've connected Stripe or Square, the client sees **Pay with card**. If not, they see your payment instructions from [Settings → Getting paid](/app/settings/payment-methods). A card payment is recorded against the invoice automatically. See [Getting paid](help:getting-paid).

## The phone works too

A client who calls instead of using the portal loses nothing. On the booking, the office can type a **client note for this visit**. The cleaner sees the same highlighted card, and nobody needs to know whether it was typed or phoned in.

> Client notes are kept apart from the booking's own notes on purpose. A booking note saved "for this and future visits" becomes a standing instruction for the whole series. A client's "just this week" must never do that, and through this channel it can't.

## Common questions

**Can my clients see the before and after photos?** Yes, once you turn on **Clients can see job photos** in [Messages to clients](/app/settings/automations/clients). They sign in to the portal, open the visit, and the photos are there with the time each was added. It's off by default.

**My client says the invite link doesn't work.** Links work once and expire after 14 days. Press **Resend invite** (or **Invite pending**) on their profile and use the new link. Sending again switches the old link off.

**My client forgot their password.** On the client sign-in page they can press **Email me a sign-in link**, or choose **I have a password** and then **Forgot your password?**.

**Why can't my client see a booking I made?** It's still **Pending**. Clients only see a visit once it's confirmed.

**A client skipped a visit. Do I need to do anything?** If it was 48 hours or more away, no: it's already cancelled and you've been told. If it was closer, the request is waiting on your Requests page for you to approve or decline.

**Can a client cancel their whole recurring schedule from the portal?** No. They can only skip one visit at a time. The rest of the schedule carries on.

**Why does the client see an invoice but no Pay with card button?** You haven't connected Stripe or Square, so the page shows your payment instructions instead. See [Integrations](help:integrations).

**Does the office know when a client signs up?** There's no notification, but their profile shows **Portal active** once they've set up their account.
`,
};
