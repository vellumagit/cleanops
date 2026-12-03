/**
 * What the client is sent says what is left to pay (2026-12-03).
 *
 * Ilana's client had paid a $200 deposit on a $551.25 invoice. The email and
 * the attached PDF both stopped at the total, so they read as a bill for the
 * whole amount; only the pay page showed $351.25 left.
 */
import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { invoiceSentEmail } from "./email-templates";
import { renderInvoicePdf, type InvoicePdfData } from "./invoice-pdf";

const email = (over: Partial<Parameters<typeof invoiceSentEmail>[0]> = {}) =>
  invoiceSentEmail({
    clientName: "James",
    invoiceNumber: "INV-2026-0429",
    amountFormatted: "$551.25",
    dueDate: "Dec 14, 2026",
    publicUrl: "https://example.test/i/token",
    orgName: "Svit Company Inc",
    subtotalFormatted: "$525.00",
    taxAmountFormatted: "$26.25",
    taxLineLabel: "GST (5%)",
    ...over,
  });

describe("the invoice email", () => {
  it("with a deposit on the invoice, shows it and the balance", () => {
    const { html, text } = email({ paidFormatted: "$200.00", balanceFormatted: "$351.25" });
    expect(text).toContain("Total: $551.25\nPaid to date: -$200.00\nBalance due: $351.25\nDue: Dec 14, 2026");
    expect(html).toContain("Paid to date");
    expect(html).toContain("$351.25");
    expect(html).toContain("$351.25 left to pay");
  });

  it("with nothing paid, reads as it always did", () => {
    const { html, text } = email();
    expect(text).not.toContain("Paid to date");
    expect(html).not.toContain("Balance due");
    expect(html).toContain("$551.25 · due Dec 14, 2026");
  });
});

describe("the invoice PDF", () => {
  const data: InvoicePdfData = {
    invoiceNumber: "INV-2026-0429",
    dueDate: "Dec 14, 2026",
    orgName: "Svit Company Inc",
    brandColorHex: "#1f8a4c",
    clientName: "James Kulak",
    currency: "CAD",
    lineItems: [{ label: "Deep clean/Initial clean - Mon, Nov 30, 2026", quantity: 1, unitPriceCents: 52500 }],
    subtotalCents: 52500,
    taxLabel: "GST (5%)",
    taxAmountCents: 2625,
    totalCents: 55125,
  };

  it("renders with a deposit, with the invoice paid off, and with nothing paid", async () => {
    for (const paidCents of [20000, 55125, 0, null]) {
      const pdf = await renderInvoicePdf({ ...data, paidCents });
      expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
      if (process.env.PDF_SHOT_DIR) writeFileSync(`${process.env.PDF_SHOT_DIR}/invoice-paid-${paidCents}.pdf`, pdf);
    }
  });
});
