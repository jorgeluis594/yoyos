import assert from "node:assert/strict";
import { test } from "node:test";
import {
  discountMaximum, discountState, freeDeliveryFor, orderDiscountAmount, priceLine, promotionPrice, spreadOrderDiscount,
} from "./discounts.ts";
import { multiply } from "./money.ts";
import { salesCalendarDay } from "./orders-date.ts";
import { resolveUnitPrice } from "./volume-prices.ts";

const pen = (amount) => ({ amount, currency: "PEN" });
const percent = (value) => ({ kind: "percent", percent: value });
const amount = (value) => ({ kind: "amount", amount: pen(value) });
const promotion = (value, id = "p1") => ({ id, name: id, value });
const offer = (id, minimum, zoneIds) => ({ id, name: id, minimum: pen(minimum), zones: zoneIds ? { kind: "some", zoneIds } : { kind: "all" } });
const line = (regular, promotions = [], manual = null) => priceLine({ regularUnitPrice: pen(regular), promotions, manual });

test("29.90 with 15 % is 25.42 and three are 76.26", () => {
  const priced = line(29.9, [promotion(percent(15))]);
  assert.deepEqual(priced.unitPrice, pen(25.42));
  assert.deepEqual(multiply(priced.unitPrice)(3).data, pen(76.26));
  assert.deepEqual(orderDiscountAmount(percent(10), pen(80)), pen(8));
  assert.deepEqual(orderDiscountAmount(amount(8), pen(80)), pen(8));
});

test("the largest of promotion and manual applies and a tie is the promotion's", () => {
  const twenty = [promotion(percent(20))];
  assert.equal(line(50, twenty, percent(10)).applied, "promotion");
  assert.deepEqual(line(50, twenty, percent(10)).unitPrice, pen(40));
  assert.equal(line(50, twenty, amount(10)).applied, "promotion");
  const manual = line(50, twenty, percent(30));
  assert.deepEqual([manual.applied, manual.unitPrice.amount, manual.promotion?.id], ["manual", 35, "p1"]);
  assert.equal(line(50, [promotion(percent(10), "b"), promotion(amount(20), "c")]).promotion.id, "c");
  assert.equal(line(50, [promotion(amount(10), "b"), promotion(percent(20), "a")]).promotion.id, "a");
  assert.deepEqual(line(50, [], percent(100)), { regularUnitPrice: pen(50), unitPrice: pen(0), promotion: null, applied: "manual" });
  assert.equal(line(0.1, [], percent(1)).applied, "none");
});

test("the promotion applies to the price the quantity gives", () => {
  const pricing = { salePrice: pen(10), volumePrices: [{ minQuantity: 10, unitPrice: pen(8) }] };
  const at = (quantity) => priceLine({ regularUnitPrice: resolveUnitPrice(pricing, quantity), promotions: [promotion(percent(20))], manual: null }).unitPrice;
  assert.deepEqual(at(9), pen(8));
  assert.deepEqual(at(10), pen(6.4));
});

test("an amount that reaches one price and not another leaves a price by quantity above the reduced sale price", () => {
  const off = promotion(amount(46));
  assert.deepEqual(line(50, [off]).unitPrice, pen(4));
  assert.deepEqual(line(45, [off]).unitPrice, pen(45));
});

test("a promotion that reaches the price or rounds it to zero does not apply", () => {
  assert.equal(promotionPrice(pen(8), promotion(amount(8))), null);
  assert.equal(promotionPrice(pen(8), promotion(amount(10))), null);
  assert.equal(promotionPrice(pen(0.01), promotion(percent(99))), null);
  assert.equal(promotionPrice(pen(8), promotion({ kind: "amount", amount: { amount: 1, currency: "USD" } })), null);
  assert.deepEqual(line(8, [promotion(amount(10))]), { regularUnitPrice: pen(8), unitPrice: pen(8), promotion: null, applied: "none" });
});

test("a promotion is active from its first day to its last, both included", () => {
  const period = { startsOn: "2026-12-20", endsOn: "2026-12-27", switchedOff: false };
  const at = (instant) => discountState(period, salesCalendarDay(new Date(instant)));
  assert.equal(at("2026-12-20T04:59:00.000Z"), "scheduled");
  assert.equal(at("2026-12-20T05:00:00.000Z"), "active");
  assert.equal(at("2026-12-28T04:59:00.000Z"), "active");
  assert.equal(at("2026-12-28T05:00:00.000Z"), "ended");
  assert.equal(discountState({ ...period, endsOn: null }, "2030-01-01"), "active");
  assert.equal(discountState({ ...period, switchedOff: true }, "2026-12-01"), "off");
});

test("an ended discount is ended even when it was switched off", () => {
  assert.equal(discountState({ startsOn: "2026-12-01", endsOn: "2026-12-02", switchedOff: true }, "2026-12-03"), "ended");
});

test("the shares of the order discount add up to it and never exceed a line", () => {
  const amounts = (discount, subtotals) => spreadOrderDiscount(pen(discount), subtotals.map(pen)).map((share) => share.amount);
  assert.deepEqual(amounts(10, [10, 10, 10]), [3.34, 3.33, 3.33]);
  assert.deepEqual(amounts(8, [80]), [8]);
  assert.deepEqual(amounts(0.02, [0.01, 0.01, 0]), [0.01, 0.01, 0]);
  assert.deepEqual(amounts(100, [30, 70]), [30, 70]);
  assert.deepEqual(amounts(5, []), []);
  for (const [discount, subtotals] of [[99.99, [33.33, 33.33, 33.34, 0.01]], [0.05, [1, 2, 3]], [999999999.99, [999999999.99, 999999999.99]]]) {
    const shares = amounts(discount, subtotals);
    assert.equal(shares.reduce((sum, share) => sum + Math.round(share * 100), 0), Math.round(discount * 100));
    shares.forEach((share, index) => assert.ok(share >= 0 && share <= subtotals[index]));
  }
});

test("lines with the same remainder get the leftover cents by position", () => {
  const amounts = (discount, subtotals) => spreadOrderDiscount(pen(discount), subtotals.map(pen)).map((share) => share.amount);
  assert.deepEqual(amounts(1, [10, 1, 19]), [0.34, 0.03, 0.63]);
  assert.deepEqual(amounts(0.1, [10, 1, 19]), [0.04, 0, 0.06]);
  assert.deepEqual(amounts(0.2, [10, 1, 19]), [0.07, 0.01, 0.12]);
  // At the largest amount: two cents are left, one for the third line and one for the first of the two that tie.
  assert.deepEqual(amounts(999999999.99, [2, 1000000002, 1999999996]), [0.67, 333333333.99, 666666665.33]);
});

test("a kept free delivery wins while met; otherwise the lowest minimum met", () => {
  const low = offer("b", 50);
  const same = offer("a", 50);
  const high = offer("c", 100, ["z1"]);
  const find = (overrides) => freeDeliveryFor({ offers: [high, low, same], kept: null, products: pen(120), zoneId: "z1", cost: pen(12), payment: "prepaid", ...overrides })?.id ?? null;
  assert.equal(find({ kept: high }), "c");
  assert.equal(find({}), "a");
  assert.equal(find({ kept: high, products: pen(80) }), "a");
  assert.equal(find({ kept: high, zoneId: "z2" }), "a");
  assert.equal(find({ offers: [high], zoneId: null }), null);
  assert.equal(find({ offers: [high, low], zoneId: null }), "b");
  assert.equal(find({ products: pen(49.99) }), null);
});

test("free delivery never covers a delivery paid at destination or one at zero", () => {
  const free = (cost, payment) => freeDeliveryFor({ offers: [offer("a", 1)], kept: offer("a", 1), products: pen(100), zoneId: null, cost, payment });
  assert.equal(free(pen(12), "at_destination"), null);
  assert.equal(free(pen(0), "prepaid"), null);
  assert.equal(free(null, "prepaid"), null);
});

test("the discount maximum is the percentage of the regular prices, half up", () => {
  assert.deepEqual(discountMaximum(10, [{ regularUnitPrice: pen(50), quantity: 2 }]), pen(10));
  assert.deepEqual(discountMaximum(15, [{ regularUnitPrice: pen(29.9), quantity: 1 }]), pen(4.49));
  assert.deepEqual(discountMaximum(0, [{ regularUnitPrice: pen(50), quantity: 1 }]), pen(0));
});
