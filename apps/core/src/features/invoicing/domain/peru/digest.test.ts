import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import type { OrderForReceipt } from "@core/src/features/orders/domain/order-state-machine";
import { receiptDigest } from "@core/src/features/invoicing/domain/peru/digest";
import { buildReceiptLines } from "@core/src/features/invoicing/domain/peru/igv";

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = (price: number) => ({ items: [{ productName: "Polo", variantAttributes: {}, sku: null, quantity: 1, unitPrice: money(price), subtotal: money(price) }], deliveryCharge: money(0), total: money(price) }) as unknown as OrderForReceipt;
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("the digest is stable for equal lines and changes with the type, the lines or the totals", () => {
  const a = buildReceiptLines(order(89)); const b = buildReceiptLines(order(99));
  if (!a.success || !b.success) throw new Error("lines");
  const digest = (type: "boleta" | "factura", built: typeof a.data) => receiptDigest(type, built.lines, built.totals, sha);
  expect(digest("boleta", a.data)).toBe(digest("boleta", a.data));
  expect(digest("boleta", a.data)).toMatch(/^[0-9a-f]{64}$/);
  expect(digest("factura", a.data)).not.toBe(digest("boleta", a.data));
  expect(digest("boleta", b.data)).not.toBe(digest("boleta", a.data));
});
