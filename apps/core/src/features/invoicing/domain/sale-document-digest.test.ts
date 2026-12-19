import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { OrderForSaleDocument } from "@core/src/features/orders/domain/order-state-machine";
import { saleDocumentDigest } from "@core/src/features/invoicing/domain/sale-document-digest";
import { buildSaleDocumentLines as build } from "@core/src/features/invoicing/domain/sale-document-lines";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = (price: number) => ({ items: [{ productName: "Polo", variantAttributes: {}, sku: null, quantity: 1, unitPrice: money(price), subtotal: money(price) }], deliveryCharge: money(0), extraFeeCharge: money(0), total: money(price) }) as unknown as OrderForSaleDocument;
const buildSaleDocumentLines = (order: OrderForSaleDocument) => build(order, { currency: "PEN", splitTaxIncluded: (totalCents) => { const baseCents = (200n * totalCents + 118n) / 236n; return { baseCents, taxCents: totalCents - baseCents }; } });
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("the digest is stable for equal lines and changes with the type, the lines or the totals", () => {
  const a = buildSaleDocumentLines(order(89)); const b = buildSaleDocumentLines(order(99));
  if (!a.success || !b.success) throw new Error("lines");
  const digest = (type: "consumer" | "business", built: typeof a.data) => saleDocumentDigest(type, built.lines, built.totals, sha);
  expect(digest("consumer", a.data)).toBe(digest("consumer", a.data));
  expect(digest("consumer", a.data)).toMatch(/^[0-9a-f]{64}$/);
  expect(digest("business", a.data)).not.toBe(digest("consumer", a.data));
  expect(digest("consumer", b.data)).not.toBe(digest("consumer", a.data));
});
