import { describe, expect, test } from "vitest";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { buildReceiptLines, reconcileAmounts, splitIgvIncluded } from "@core/src/features/invoicing/domain/peru/igv";
import type { ReceiptTotals } from "@core/src/features/invoicing/domain/receipt";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const item = (name: string, quantity: number, unit: number, attributes: Record<string, string> = {}, sku: string | null = null) =>
  ({ id: "i", variantId: "v", productName: name, variantAttributes: attributes, sku, quantity, unitPrice: money(unit), subtotal: money(Math.round(unit * quantity * 100) / 100), stockDeductedQuantity: 0 });
const orderOf = (items: ReturnType<typeof item>[], deliveryCharge: number, total: number): OrderForReceipt =>
  ({ id: "o", number: 1042, cancelled: false, items, delivery: null, deliveryCharge: money(deliveryCharge), total: money(total), receiptLock: null, paymentStatus: "paid" } as unknown as OrderForReceipt);

describe("splitIgvIncluded", () => {
  test("splits S/ 89.00 into a base of 75.42 and an IGV of 13.58", () => {
    expect(splitIgvIncluded(8900n)).toEqual({ baseCents: 7542n, igvCents: 1358n });
  });
  test("rounds the base half up from the third decimal", () => {
    expect(splitIgvIncluded(70001n)).toEqual({ baseCents: 59323n, igvCents: 10678n });
    expect(splitIgvIncluded(1n)).toEqual({ baseCents: 1n, igvCents: 0n });
  });
  test("base plus IGV equal the line total to the cent for every amount from 0.01 to 100.00", () => {
    for (let cents = 1n; cents <= 10000n; cents += 1n) {
      const { baseCents, igvCents } = splitIgvIncluded(cents);
      expect(baseCents + igvCents).toBe(cents);
      const exact = Number(cents) * 100 / 118;
      expect(Math.abs(Number(baseCents) - exact)).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });
});

describe("buildReceiptLines", () => {
  test("builds one line per item and an Entrega line when the order charges delivery", () => {
    const built = buildReceiptLines(orderOf([item("Traje de Príncipe Azul", 1, 89, { Talla: "M" }, "TP-M"), item("Gorro", 2, 10)], 5, 114));
    expect(built.success && built.data.lines.map((line) => [line.description, line.unit, line.quantity, line.code])).toEqual([
      ["Traje de Príncipe Azul · M", "product", 1, "TP-M"], ["Gorro", "product", 2, null], ["Entrega", "service", 1, null]]);
  });
  test("leaves out items at S/ 0.00 and keeps the total", () => {
    const built = buildReceiptLines(orderOf([item("Traje", 1, 89), item("Regalo", 1, 0)], 0, 89));
    expect(built.success && built.data.lines.length).toBe(1);
    expect(built.success && built.data.totals.total.amount).toBe(89);
  });
  test("refuses an order whose total is S/ 0.00", () => {
    const built = buildReceiptLines(orderOf([item("Regalo", 1, 0)], 0, 0));
    expect(!built.success && built.error.code).toBe("NOTHING_TO_INVOICE");
  });
  test("3 × S/ 29.90 plus S/ 10.00 of delivery adds up to S/ 99.70 in bases and IGV", () => {
    const built = buildReceiptLines(orderOf([item("Polo", 3, 29.9)], 10, 99.7));
    expect(built.success).toBe(true);
    if (!built.success) return;
    expect(built.data.lines.map((line) => [line.base.amount, line.igv.amount])).toEqual([[76.02, 13.68], [8.47, 1.53]]);
    expect(built.data.totals).toEqual({ taxable: money(84.49), igv: money(15.21), total: money(99.7) });
  });
  test("a total that the lines do not reach is invalid stored data", () => {
    const built = buildReceiptLines(orderOf([item("Polo", 1, 10)], 0, 11));
    expect(!built.success && built.error.code).toBe("INVALID_STORED_DATA");
  });
});

describe("reconcileAmounts", () => {
  const stored: ReceiptTotals = { taxable: money(75.42), igv: money(13.58), total: money(89) };
  test("reconciling a signed document with the same amounts reports matches", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.42), igv: money(13.58), payable: money(89) })).toEqual({ check: "matches", totals: stored });
  });
  test("reconciling a signed document whose IGV differs by a cent stores the document's base and IGV", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.41), igv: money(13.59), payable: money(89) }))
      .toEqual({ check: "tax_adjusted", totals: { taxable: money(75.41), igv: money(13.59), total: money(89) } });
  });
  test("reconciling a signed document whose payable differs from the order total keeps the stored amounts", () => {
    expect(reconcileAmounts(stored, { taxable: money(75.42), igv: money(13.58), payable: money(90) })).toEqual({ check: "total_differs", totals: stored });
  });
  test("a signed document whose base and IGV do not add up to its payable keeps the stored amounts", () => {
    expect(reconcileAmounts(stored, { taxable: money(75), igv: money(13.58), payable: money(89) })).toEqual({ check: "total_differs", totals: stored });
  });
});
