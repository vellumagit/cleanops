/**
 * A deposit on an invoice (2026-12-02).
 *
 * Ilana invoiced a clean whose client had already paid a $200 deposit. The
 * only way to show it was a discount line at -200, and a discount comes off
 * before tax, so the invoice charged tax on $200 less than the job.
 *
 * A deposit row on the invoice form is saved as a payment instead: the lines
 * and the tax stay at the full price and the deposit comes off the balance.
 * The real create and edit saves, as the person who presses them, against the
 * real stack (test/db/api.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPostgrest, startApi, type Api } from "./api";
import { addClient, addMember, addOrg, type Member } from "./harness";
import { request, settle } from "./next-stubs";

vi.mock("next/headers", async () => (await import("./next-stubs")).nextHeaders());
vi.mock("next/cache", async () => (await import("./next-stubs")).nextCache());
vi.mock("next/navigation", async () => (await import("./next-stubs")).nextNavigation());
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  ...(await import("./next-stubs")).nextServer(),
}));

let api: Api;
let restoreEnv: () => void;

beforeAll(async () => {
  if (!hasPostgrest) return;
  api = await startApi();
  restoreEnv = api.useAsSupabase();
}, 240_000);

afterAll(async () => {
  restoreEnv?.();
  await api?.stop();
});

beforeEach(() => {
  request.cookies = [];
  request.after = [];
});

async function as<T>(who: Member, press: () => Promise<T>): Promise<T | { redirected: string }> {
  request.cookies = api.sessionCookies(who.userId);
  try {
    return await press();
  } catch (err) {
    const m = /^redirected to (.*)$/.exec(err instanceof Error ? err.message : "");
    if (m) return { redirected: m[1] };
    throw err;
  } finally {
    await settle();
  }
}

type Company = { org: string; client: string; owner: Member; manager: Member };
async function company(): Promise<Company> {
  const org = await addOrg(api.sql, "Deposit Co");
  return {
    org,
    client: await addClient(api.sql, org, "Paula Prepaid"),
    owner: await addMember(api.sql, org, "owner", "Ilana"),
    manager: await addMember(api.sql, org, "manager", "Morgan"),
  };
}

type Line = { db_id: string | null; label: string; quantity: string; unit_price_dollars: string };
type Deposit = { label: string; amount_dollars: string; method: string; received_on: string };
const deposit = (amount = "200"): Deposit => ({
  label: "Deposit",
  amount_dollars: amount,
  method: "bank_transfer",
  received_on: "2026-11-20",
});

function form(c: Company, lines: Line[], deposits: Deposit[], taxPercent = "5"): FormData {
  const f = new FormData();
  f.set("client_id", c.client);
  f.set("booking_id", "");
  f.set("status", "draft");
  f.set("subtotal_cents", "0");
  f.set("due_date", "");
  f.set("tax_rate_bps", "");
  f.set("tax_label", "");
  f.set("totals_managed_elsewhere", "1");
  f.set("line_items_json", JSON.stringify(lines.map((l, i) => ({ ...l, sort_order: i, booking_id: null }))));
  f.set("items_tax_rate_percent", taxPercent);
  f.set("items_tax_label", taxPercent ? "GST" : "");
  f.set("deposits_json", JSON.stringify(deposits));
  return f;
}

const invoices = (org: string) =>
  api.sql<{ id: string; amount_cents: number; tax_amount_cents: number | null; status: string; sent_at: string | null }>(
    "select id, amount_cents, tax_amount_cents, status::text, sent_at from public.invoices where organization_id = $1",
    [org],
  );
const payments = (invoiceId: string) =>
  api.sql<{ amount_cents: number; method: string; notes: string | null }>(
    "select amount_cents, method::text, notes from public.invoice_payments where invoice_id = $1 order by created_at",
    [invoiceId],
  );

const CLEAN: Line = { db_id: null, label: "Move-out clean", quantity: "1", unit_price_dollars: "400" };

describe.skipIf(!hasPostgrest)("a deposit on an invoice", { timeout: 120_000 }, () => {
  it("new invoice: $400 clean at 5% with a $200 deposit charges tax on $400 and leaves $220 to pay", async () => {
    const { createInvoiceAction } = await import("@/app/app/invoices/actions");
    const c = await company();

    const res = (await as(c.owner, () => createInvoiceAction({}, form(c, [CLEAN], [deposit()])))) as { redirected: string };
    expect(res, api.log()).toHaveProperty("redirected");

    const [inv] = await invoices(c.org);
    expect(res.redirected).toBe(`/app/invoices/${inv.id}`);
    // Tax on the full $400, not on $200.
    expect(inv).toMatchObject({ amount_cents: 42000, tax_amount_cents: 2000, status: "partially_paid", sent_at: null });
    expect(await payments(inv.id)).toEqual([{ amount_cents: 20000, method: "bank_transfer", notes: "Deposit" }]);
    // The deposit is a payment, never a line.
    const lines = await api.sql<{ unit_price_cents: number }>(
      "select unit_price_cents from public.invoice_line_items where invoice_id = $1",
      [inv.id],
    );
    expect(lines).toEqual([{ unit_price_cents: 40000 }]);
  });

  it("a deposit bigger than the invoice is refused in words, and nothing is written", async () => {
    const { createInvoiceAction } = await import("@/app/app/invoices/actions");
    const c = await company();
    const res = (await as(c.owner, () => createInvoiceAction({}, form(c, [CLEAN], [deposit("500")])))) as {
      errors?: { _form?: string };
    };
    expect(res.errors?._form).toContain("more than the invoice total");
    expect(await invoices(c.org)).toEqual([]);
  });

  it("a manager can't add one, because a deposit is a payment; nothing is written", async () => {
    const { createInvoiceAction } = await import("@/app/app/invoices/actions");
    const c = await company();
    const res = (await as(c.manager, () => createInvoiceAction({}, form(c, [CLEAN], [deposit()])))) as {
      errors?: { _form?: string };
    };
    expect(res.errors?._form).toContain("Only owners and admins");
    expect(await invoices(c.org)).toEqual([]);
  });

  it("her invoice: the discount line swapped for a deposit puts the tax back, once, and stays unsent", async () => {
    const { updateInvoiceAction } = await import("@/app/app/invoices/actions");
    const c = await company();
    // As she saved it: $400 less a $200 "deposit" discount, 5% on $200 = $210.
    const [inv] = await api.sql<{ id: string }>(
      "insert into public.invoices (organization_id, client_id, status, amount_cents, tax_rate_bps, tax_amount_cents, tax_label) values ($1, $2, 'draft', 21000, 500, 1000, 'GST') returning id",
      [c.org, c.client],
    );
    const [clean] = await api.sql<{ id: string }>(
      "insert into public.invoice_line_items (organization_id, invoice_id, label, quantity, unit_price_cents, sort_order) values ($1, $2, 'Move-out clean', 1, 40000, 0) returning id",
      [c.org, inv.id],
    );
    await api.sql(
      "insert into public.invoice_line_items (organization_id, invoice_id, label, quantity, unit_price_cents, sort_order) values ($1, $2, 'Deposit', 1, -20000, 1)",
      [c.org, inv.id],
    );

    const fixed = () => form(c, [{ ...CLEAN, db_id: clean.id }], [deposit()]);
    const res = await as(c.owner, () => updateInvoiceAction(inv.id, {}, fixed()));
    expect(res, api.log()).toEqual({ redirected: `/app/invoices/${inv.id}` });

    const [after] = await invoices(c.org);
    expect(after).toMatchObject({ amount_cents: 42000, tax_amount_cents: 2000, status: "partially_paid", sent_at: null });
    expect(await payments(inv.id)).toEqual([{ amount_cents: 20000, method: "bank_transfer", notes: "Deposit" }]);

    // The same form posted again (a double-click) doesn't take the deposit twice.
    await as(c.owner, () => updateInvoiceAction(inv.id, {}, fixed()));
    expect(await payments(inv.id)).toHaveLength(1);

    // A later edit with no deposit row leaves the payment and the unsent state alone.
    await as(c.owner, () => updateInvoiceAction(inv.id, {}, form(c, [{ ...CLEAN, db_id: clean.id }], [])));
    const [later] = await invoices(c.org);
    expect(later).toMatchObject({ amount_cents: 42000, status: "partially_paid", sent_at: null });
  });

  it("on an edit, a deposit can't be for more than is left to pay", async () => {
    const { updateInvoiceAction } = await import("@/app/app/invoices/actions");
    const c = await company();
    const [inv] = await api.sql<{ id: string }>(
      "insert into public.invoices (organization_id, client_id, status, amount_cents) values ($1, $2, 'draft', 40000) returning id",
      [c.org, c.client],
    );
    const [clean] = await api.sql<{ id: string }>(
      "insert into public.invoice_line_items (organization_id, invoice_id, label, quantity, unit_price_cents, sort_order) values ($1, $2, 'Move-out clean', 1, 40000, 0) returning id",
      [c.org, inv.id],
    );
    await api.sql(
      "insert into public.invoice_payments (organization_id, invoice_id, amount_cents, method, received_at) values ($1, $2, 30000, 'cash', now())",
      [c.org, inv.id],
    );
    const res = (await as(c.owner, () =>
      updateInvoiceAction(inv.id, {}, form(c, [{ ...CLEAN, db_id: clean.id, unit_price_dollars: "350" }], [deposit()], "")),
    )) as { errors?: { _form?: string } };
    expect(res.errors?._form).toContain("left to pay");
    // Refused before the lines were touched: still $400.
    const [line] = await api.sql<{ unit_price_cents: number }>(
      "select unit_price_cents from public.invoice_line_items where invoice_id = $1",
      [inv.id],
    );
    expect(line.unit_price_cents).toBe(40000);
    expect(await payments(inv.id)).toHaveLength(1);
  });
});
