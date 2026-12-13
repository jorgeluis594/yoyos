import { expect, test } from "vitest";
import { correctedLine, estimatedTotal, hasCorrections, invalidItems, itemsLeft, keepItem, parseQuantity, quantityTextOf, reconcile, removeItem, toRequest, typeQuantity } from "@core/src/features/orders/presentation/order-review-corrections";

const a = { id: "a", quantity: 1 };
const b = { id: "b", quantity: 2 };

test("a quantity is a whole number from 1 to 9999", () => {
  expect(["1", " 9999 ", "0", "10000", "", "1.5", "-1", "abc"].map(parseQuantity)).toEqual([1, 9999, null, null, null, null, null, null]);
});

test("typing the loaded quantity again is no correction", () => {
  const typed = typeQuantity({}, a, "3");
  expect(hasCorrections(typed)).toBe(true);
  expect(quantityTextOf(typed, a)).toBe("3");
  expect(hasCorrections(typeQuantity(typed, a, "1"))).toBe(false);
});

test("the request sends quantities, 0 for Quitar, and nothing while a quantity is invalid", () => {
  const corrections = removeItem(typeQuantity({}, b, "4"), "a");
  expect(toRequest(corrections)).toEqual([{ itemId: "b", quantity: 4 }, { itemId: "a", quantity: 0 }]);
  expect(toRequest(typeQuantity({}, b, "0"))).toBeNull();
  expect(invalidItems(typeQuantity({}, b, ""))).toEqual(["b"]);
  expect(toRequest(keepItem(removeItem({}, "a"), "a"))).toEqual([]);
});

test("Quitar cannot take the last item", () => {
  expect(itemsLeft([a, b], removeItem({}, "a"))).toBe(1);
  expect(itemsLeft([a, b], removeItem(removeItem({}, "a"), "b"))).toBe(0);
});

test("after a reload the corrections stay on the items nothing touched", () => {
  const corrections = removeItem(typeQuantity({}, b, "4"), "a");
  expect(Object.keys(reconcile(corrections, [a, b], [a, b], []))).toEqual(["b", "a"]);
  expect(Object.keys(reconcile(corrections, [a, b], [a, b], ["a"]))).toEqual(["b"]);
  expect(Object.keys(reconcile(corrections, [a, b], [a, { id: "b", quantity: 3 }], []))).toEqual(["a"]);
  expect(Object.keys(reconcile(corrections, [a, b], [b], []))).toEqual(["b"]);
});

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const polo = { id: "polo", variantId: "v-polo", quantity: 3, unitPrice: pen(10), subtotal: pen(30) };
const gorra = { id: "gorra", variantId: "v-gorra", quantity: 1, unitPrice: pen(35), subtotal: pen(35) };
const tiers = { "v-polo": { salePrice: pen(10), volumePrices: [{ minQuantity: 10, unitPrice: pen(8) }] } };

test("a corrected line estimates the tier price and the total carries the estimate note", () => {
  const corrections = typeQuantity({}, polo, "12");
  expect(correctedLine(polo, corrections, tiers)).toEqual({ unitPrice: pen(8), subtotal: pen(96) });
  expect(estimatedTotal(pen(65), [polo, gorra], corrections, tiers)).toEqual(pen(131));
  // Without the tiers read, or without tiers, the stored price stays: 3 → 4 of a variant without tiers is 10.00.
  expect(correctedLine(polo, typeQuantity({}, polo, "4"), {})).toEqual({ unitPrice: pen(10), subtotal: pen(40) });
  expect(correctedLine(polo, typeQuantity({}, polo, "12"), { "v-polo": { salePrice: pen(10), volumePrices: [] } })?.unitPrice).toEqual(pen(10));
  expect(correctedLine(polo, typeQuantity({}, polo, "x"), tiers)).toBeNull();
  expect(correctedLine(polo, removeItem({}, "polo"), tiers)).toBeNull();
});

test("a removed item leaves the total and an untouched item keeps its amount", () => {
  expect(estimatedTotal(pen(65), [polo, gorra], removeItem({}, "polo"), tiers)).toEqual(pen(35));
  expect(estimatedTotal(pen(65), [polo, gorra], {}, tiers)).toEqual(pen(65));
});
