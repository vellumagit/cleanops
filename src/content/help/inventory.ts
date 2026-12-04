import type { HelpArticle } from "./types";

export const article: HelpArticle = {
  slug: "inventory",
  title: "Inventory",
  blurb: "Keeping count of supplies and equipment, reorder levels, low-stock alerts and restock tasks, telling a client or host when their supplies run low, and letting cleaners update counts.",
  section: "Scheduling & jobs",
  paths: ["/app/inventory", "/app/inventory/new", "/app/inventory/[id]/edit", "/field/supplies"],
  keywords: ["supplies","stock","equipment","chemicals","reorder","low stock","restock","vacuum","products","host","airbnb","rental","toilet paper","running low","supply alert","outside the company","notify client"],
  body: `
**Inventory** is a simple count of what you keep on hand — cleaning products, chemicals, vacuums — with a reorder level for each, so you hear about it before you run out. The counts are kept by hand: Sollos doesn't take supplies off when a job is done.

## Adding an item

From **Inventory**, press **New item** (or [add one here](/app/inventory/new)):

- **Name** — e.g. "Glass cleaner".
- **Category** — **Consumable**, **Chemical** or **Equipment**.
- **Assigned to** — optional: the person who looks after it (say, whoever has the van kit). They're the one given a restock task when it runs low.
- **Quantity** — how many you have now, in whole units.
- **Reorder threshold** — flag low stock at or below this number. At 0, the item is only flagged once it's run out, and the office isn't sent an alert for it.
- **Notes** — supplier, size, where it's kept.

## The inventory list

The list shows each item's **Item**, **Category**, **Assigned to**, **Stock** (quantity / threshold) and **Status**: **Reorder** in red when the quantity is at or below the threshold, otherwise **In stock**. Search at the top.

To update a count, click the item, change **Quantity**, and save. Deleting is at the bottom of the same page, after a confirmation.

On the list, the **New item** button and opening an item are shown to owners and admins.

## When stock runs low

Up to three things can happen when stock is low: the two below, and a message to anyone outside the company you added to the item (see [Telling someone outside the company](help:inventory#telling-someone-outside-the-company)).

- **The office** — when a save takes an item from above its threshold to at or below it, owners, admins and managers get a *Low stock* notification (*Glass cleaner is at 2 units*), linked to Inventory.
- **The person it's assigned to** — gets a *Restock: [item]* task, with a notification, so it's on their list (in the field app under **My tasks** for a cleaner). This happens when the item is added already low, when a save takes it down to its threshold, or when a low item is assigned to someone new. There's only ever one open restock task per item and person.

Ticking the restock task off doesn't change the count — update the item's quantity once the new stock is in. See [Tasks & reminders](help:tasks).

## Telling someone outside the company

For supplies you keep at a client's place (toilet paper and detergent in a host's rental, say), the client or host can be told when one runs low, so they can send more.

1. Open the item from **Inventory** and scroll to **Also tell someone outside the company**.
2. Choose **One of your clients** and pick them, or **Someone else** and type a name with an email or a mobile number. Press **Add and ask them**.
3. They get **one** message asking if they want these updates: an email when there's an address, otherwise a single text (texting has to be on for your company).
4. On their own page, which needs no sign-in, they press **Yes, tell me** and choose email or text. Until they do, nothing more is sent to them.

After that they get a short message each time the item's count drops to its **Reorder threshold**. They aren't told again while it stays low, only after it's been restocked and drops again. An item with a threshold of 0 never sends one.

The card shows where each person stands: **Asked, no answer yet**, **Getting alerts**, or **Stopped by them**. **Ask again** re-sends the invitation to someone who hasn't answered, at most once a day. **Remove** takes them off this item.

Good to know:

- The same person can be added to several items and is only asked once.
- Their page shows only the items you added them to, never the rest of your inventory.
- They can stop any time from the link in every message, or by replying STOP to a text. Once someone has stopped, you can't turn them back on; only they can, from their link.
- Owners, admins and managers can add and remove people. Cleaners can't see them.

## Cleaners updating supplies

By default only the office changes counts. Turn on **Cleaners can update supplies** in [Settings → How the team works](/app/settings/team) and each cleaner gets **Supplies** under **Profile** in the field app:

- Every inventory item, by name, with **Low** on the ones at or below their threshold.
- **Minus** and **plus** change the count by one and save straight away.
- **Running low** drops the count to the item's reorder threshold, which sets off the alerts. It shows on items that have a threshold and aren't low yet.

A cleaner can change the count only, not the name, threshold or who it's assigned to. Each change is recorded against the item with who made it. When a cleaner's change takes an item to low, everything in [When stock runs low](help:inventory#when-stock-runs-low) happens as if the office had saved it, including the message to anyone outside the company.

## Common questions

**Can a client or Airbnb host be told when their supplies run low?** Yes. Add them on the item under **Also tell someone outside the company**. They're asked once, choose email or text, and are told each time it drops to the reorder threshold. See [Telling someone outside the company](help:inventory#telling-someone-outside-the-company).

**I added a host but they aren't getting alerts.** Check the card on the item. **Asked, no answer yet** means they haven't said yes; press **Ask again**. **Stopped by them** means they turned it off, and only they can turn it back on. Also check the item has a reorder threshold above 0, and remember an alert goes only when the count crosses down to the threshold, not while it stays low.

**Why didn't I get a low-stock alert?** The office alert fires when an item's quantity is saved going from above its threshold to at or below it. Adding a new item that's already low, or saving one that was already low, doesn't alert the office again. A threshold of 0 never alerts the office.

**Does Sollos count supplies used on jobs?** No. Quantities only change when someone edits them: the office, or a cleaner on their Supplies screen if you've turned that on.

**Who gets the restock task?** Whoever the item is assigned to. Items with nobody assigned only alert the office.

**Can cleaners update inventory?** Only if you turn on **Cleaners can update supplies** in [Settings → How the team works](/app/settings/team). Then they get a Supplies screen under Profile in the field app. While it's off, inventory is updated by the office.
`,
};
