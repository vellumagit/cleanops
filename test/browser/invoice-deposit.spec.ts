/**
 * A deposit on the invoice form (2026-12-02).
 *
 * Ilana's invoice: a $400 clean whose client had paid a $200 deposit, shown
 * as a discount line because nothing else could show it. A discount comes off
 * before tax, so 5% was charged on $200 and the invoice came to $210.
 *
 * Here her invoice is opened for editing. The form says what the discount
 * line is doing and offers to make it a deposit; taking the offer puts the
 * tax back ($20 on $400) and shows $220 left to pay. Saving records the $200
 * as a payment, and the invoice's own page shows the same balance.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { click, expectNoCrash, getStack, openAs, read, says, visit, type Stack } from "./stack";
import { company } from "./world";

let stack: Stack;
beforeAll(async () => {
  stack = await getStack();
});

describe("a deposit on the invoice form", () => {
  it("a discount named Deposit becomes a deposit: the tax comes back and it is saved as a payment", { timeout: 300_000 }, async () => {
    const c = await company(stack, "Deposit");
    const sql = stack.api.sql;
    const [inv] = await sql<{ id: string }>(
      "insert into public.invoices (organization_id, client_id, status, amount_cents, tax_rate_bps, tax_amount_cents, tax_label) values ($1, $2, 'draft', 21000, 500, 1000, 'GST') returning id",
      [c.org, c.client],
    );
    await sql(
      `insert into public.invoice_line_items (organization_id, invoice_id, label, quantity, unit_price_cents, sort_order)
       values ($1, $2, 'Move-out clean', 1, 40000, 0), ($1, $2, 'Deposit', 1, -20000, 1)`,
      [c.org, inv.id],
    );

    const owner = await openAs(stack, c.owner);
    const page = owner.page;
    try {
      await visit(stack, page, `/app/invoices/${inv.id}/edit`);
      // As she saved it: tax on $200.
      await says(page, /GST 5%:\s*\$10\.00/);
      await says(page, "this lowers the tax too");

      await click(page, "Make it a deposit");
      await says(page, /GST 5%:\s*\$20\.00/);
      await says(page, /Total:\s*\$420\.00/);
      await says(page, /Balance due:\s*\$220\.00/);
      expect(await read(page)).not.toContain("this lowers the tax too");
      if (process.env.DEPOSIT_SHOT) {
        await page.screenshot({ path: process.env.DEPOSIT_SHOT as `${string}.png`, fullPage: true });
      }

      await click(page, "Save changes");
      await page.waitForFunction((id) => location.pathname === `/app/invoices/${id}`, { timeout: 60_000 }, inv.id);
      await says(page, "$220.00");
      await expectNoCrash(owner);

      const [saved] = await sql<{ amount_cents: number; tax_amount_cents: number; status: string }>(
        "select amount_cents, tax_amount_cents, status::text from public.invoices where id = $1",
        [inv.id],
      );
      expect(saved).toEqual({ amount_cents: 42000, tax_amount_cents: 2000, status: "partially_paid" });
      const paid = await sql<{ amount_cents: number; notes: string }>(
        "select amount_cents, notes from public.invoice_payments where invoice_id = $1",
        [inv.id],
      );
      expect(paid).toEqual([{ amount_cents: 20000, notes: "Deposit" }]);
      // Never sent, so it is offered Send, not Resend.
      const text = await read(page);
      expect(text).toMatch(/Send/);
      expect(text).not.toMatch(/Resend/);
    } finally {
      await owner.close();
    }
  });
});
