import { describe, expect, test } from "vitest";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { buildSaleDocumentLines as build, reconcileAmounts } from "@core/src/features/invoicing/domain/sale-document-lines";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { TaxTotals } from "@core/src/features/invoicing/domain/sale-document";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
/** A tax of 18 % included in the total: the base is rounded half up and the tax is what is left. */
const rules: Pick<InvoicingCountryRules, "currency" | "splitTaxIncluded"> = {
  currency: "PEN",
  splitTaxIncluded: (totalCents) => { const baseCents = (200n * totalCents + 118n) / 236n; return { baseCents, taxCents: totalCents - baseCents }; },
};
const buildSaleDocumentLines = (order: OrderForSaleDocument) => build(order, rules);
const item = (name: string, quantity: number, unit: number, attributes: Record<string, string> = {}, sku: string | null = null) =>
  ({ id: "i", variantId: "v", productName: name, variantAttributes: attributes, sku, quantity, unitPrice: money(unit), subtotal: money(Math.round(unit * quantity * 100) / 100), stockDeductedQuantity: 0 });
const orderOf = (items: ReturnType<typeof item>[], deliveryCharge: number, total: number, fee?: Readonly<{ name: string; amount: number; payment: "prepaid" | "at_destination" }>): OrderForSaleDocument =>
  ({ id: "o", number: 1042, cancelled: false, items, taxSubmissionLock: null, billing: null, total: money(total), deliveryCharge: money(deliveryCharge),
    delivery: fee ? { method: "home", pricing: { extraFee: { name: fee.name, amount: money(fee.amount), payment: fee.payment } } } : null,
    extraFeeCharge: money(fee && fee.payment === "prepaid" ? fee.amount : 0) } as unknown as OrderForSaleDocument);

describe("buildSaleDocumentLines", () => {
  test("builds one line per item and an Entrega line when the order charges delivery", () => {
    const built = buildSaleDocumentLines(orderOf([item("Traje de Príncipe Azul", 1, 89, { Talla: "M" }, "TP-M"), item("Gorro", 2, 10)], 5, 114));
    expect(built.success && built.data.lines.map((line) => [line.description, line.unit, line.quantity, line.code])).toEqual([
      ["Traje de Príncipe Azul · M", "product", 1, "TP-M"], ["Gorro", "product", 2, null], ["Entrega", "service", 1, null]]);
  });
  test("prints a fee line with its name next to the Entrega line", () => {
    const built = buildSaleDocumentLines(orderOf([item("Traje", 1, 89)], 12, 106, { name: "Embalaje", amount: 5, payment: "prepaid" }));
    expect(built.success && built.data.lines.map((line) => [line.description, line.unit, line.total.amount])).toEqual([["Traje", "product", 89], ["Entrega", "service", 12], ["Embalaje", "service", 5]]);
    expect(built.success && built.data.totals.total.amount).toBe(106);
  });
  test("leaves a fee paid at destination out of the submission", () => {
    const built = buildSaleDocumentLines(orderOf([item("Traje", 1, 89)], 12, 101, { name: "Embalaje", amount: 5, payment: "at_destination" }));
    expect(built.success && built.data.lines.map((line) => line.description)).toEqual(["Traje", "Entrega"]);
  });
  test("leaves out items at zero and keeps the total", () => {
    const built = buildSaleDocumentLines(orderOf([item("Traje", 1, 89), item("Regalo", 1, 0)], 0, 89));
    expect(built.success && built.data.lines.length).toBe(1);
    expect(built.success && built.data.totals.total.amount).toBe(89);
  });
  test("refuses an order whose total is zero", () => {
    const built = buildSaleDocumentLines(orderOf([item("Regalo", 1, 0)], 0, 0));
    expect(!built.success && built.error.code).toBe("NOTHING_TO_INVOICE");
  });
  test("3 × S/ 29.90 plus S/ 10.00 of delivery adds up to S/ 99.70 in bases and tax", () => {
    const built = buildSaleDocumentLines(orderOf([item("Polo", 3, 29.9)], 10, 99.7));
    expect(built.success).toBe(true);
    if (!built.success) return;
    expect(built.data.lines.map((line) => [line.base.amount, line.tax.amount])).toEqual([[76.02, 13.68], [8.47, 1.53]]);
    expect(built.data.totals).toEqual({ taxable: money(84.49), tax: money(15.21), total: money(99.7) });
  });
  test("a total that the lines do not reach is invalid stored data", () => {
    const built = buildSaleDocumentLines(orderOf([item("Polo", 1, 10)], 0, 11));
    expect(!built.success && built.error.code).toBe("INVALID_STORED_DATA");
  });
});

describe("reconcileAmounts", () => {
  const stored: TaxTotals = { taxable: money(75.42), tax: money(13.58), total: money(89) };
  test("reconciling a signed document with the same amounts reports matches", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.42), tax: money(13.58), payable: money(89) })).toEqual({ check: "matches", totals: stored });
  });
  test("reconciling a signed document whose tax differs by a cent stores the document's base and tax", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.41), tax: money(13.59), payable: money(89) }))
      .toEqual({ check: "tax_adjusted", totals: { taxable: money(75.41), tax: money(13.59), total: money(89) } });
  });
  test("reconciling a signed document whose payable differs from the order total keeps the stored amounts", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.42), tax: money(13.58), payable: money(90) })).toEqual({ check: "total_differs", totals: stored });
  });
  test("a signed document whose base and tax do not add up to its payable keeps the stored amounts", () => {
    expect(reconcileAmounts(stored, { taxable: money(75), tax: money(13.58), payable: money(89) })).toEqual({ check: "total_differs", totals: stored });
  });
});
