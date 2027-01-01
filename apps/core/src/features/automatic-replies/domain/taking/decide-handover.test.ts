import { expect, test } from "vitest";
import { decideHandover, type HandoverFacts } from "@core/src/features/automatic-replies/domain/taking/decide-handover";
import type { ProductId } from "@core/src/features/products/domain/product";

const product = "polo" as ProductId;
const ready: HandoverFacts = { alreadyTaking: false, takingEnded: false, hasClearProduct: true, hasPayment: false, orderClosed: false, withoutStock: null,
  hasPaymentMethod: true, hasDeliveryMethod: true, windowOpen: true };

test("a handover starts with a product that only lacks its size", () => {
  // A clear product counts with or without its options.
  expect(decideHandover(ready)).toEqual({ kind: "start" });
});

test("a handover is refused with the first reason that applies", () => {
  const table: [Partial<HandoverFacts>, string, ProductId | null][] = [
    [{ hasClearProduct: false, hasPayment: true }, "no_clear_product", null],
    [{ takingEnded: true, alreadyTaking: true }, "order_closed", null],
    [{ hasPayment: true, orderClosed: true }, "has_payment", null],
    [{ orderClosed: true, withoutStock: product }, "order_closed", null],
    [{ withoutStock: product, hasPaymentMethod: false }, "no_stock", product],
    [{ hasPaymentMethod: false, hasDeliveryMethod: false }, "no_payment_method", null],
    [{ hasDeliveryMethod: false, windowOpen: false }, "no_delivery_method", null],
    [{ windowOpen: false }, "window_closed", null],
  ];
  for (const [facts, reason, productId] of table) expect(decideHandover({ ...ready, ...facts })).toEqual({ kind: "refuse", reason, productId });
});

test("a payment or a closed order does not stop a taking that was already going on", () => {
  expect(decideHandover({ ...ready, alreadyTaking: true, hasPayment: true, orderClosed: true })).toEqual({ kind: "start" });
});
