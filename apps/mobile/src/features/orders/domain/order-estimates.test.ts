import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { VariantPricing } from "@shared/volume-prices";
import { estimatedAmount, estimatedDeliveryCharge, estimatedExtraFeeCharge, estimatedOrderTotal, estimatedUnitPrice } from "@mobile/features/orders/domain/order-estimates";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const item = (quantity: number, unit: number) => ({ id: "i1", variantId: "v1", quantity, unitPrice: pen(unit), subtotal: pen(unit * quantity) }) as OrderAggregateResponse["items"][number];
const order = { deliveryCharge: pen(5), extraFeeCharge: pen(0), total: pen(0) } as OrderAggregateResponse;
const tiered: VariantPricing = { salePrice: pen(10), volumePrices: [{ minQuantity: 10, unitPrice: pen(8) }] };
const withTiers = new Map([["v1", tiered]]);

test("a kept line of a variant without tiers keeps its stored price when 3 becomes 4", () => {
  const plain = new Map([["v1", { salePrice: pen(10), volumePrices: [] }]]);
  expect(estimatedUnitPrice(item(3, 10), 4, plain)).toEqual(pen(10));
  expect(estimatedAmount(item(3, 10), 4, plain)).toEqual(pen(40));
});

test("a changed quantity of a variant with tiers shows the resolved price; an unchanged one keeps the stored price", () => {
  expect(estimatedUnitPrice(item(3, 10), 12, withTiers)).toEqual(pen(8));
  expect(estimatedUnitPrice(item(12, 8), 12, withTiers)).toEqual(pen(8));
  expect(estimatedUnitPrice(item(12, 7), 12, withTiers)).toEqual(pen(7));
});

test("a line lowered from 12 to 5 of an inactive variant with a 10 tier estimates the sale price", () => {
  expect(estimatedUnitPrice(item(12, 8), 5, withTiers)).toEqual(pen(10));
});

test("a line whose tiers were removed keeps 8.00 when lowered", () => {
  expect(estimatedUnitPrice(item(12, 8), 5, new Map([["v1", { salePrice: pen(10), volumePrices: [] }]]))).toEqual(pen(8));
});

test("a failed prices read leaves stored prices on kept lines", () => {
  expect(estimatedUnitPrice(item(12, 8), 5, null)).toEqual(pen(8));
});

test("the estimated total adds the delivery charge to the estimated amounts", () => {
  expect(estimatedOrderTotal(order, [{ item: item(3, 10), quantity: 12 }], withTiers)).toEqual(pen(101));
});

test("estimates the total without the fee for a paid-at-destination rate", () => {
  expect(estimatedDeliveryCharge(pen(12), "at_destination", "PEN")).toEqual(pen(0));
  expect(estimatedDeliveryCharge(pen(12), "prepaid", "PEN")).toEqual(pen(12));
  expect(estimatedDeliveryCharge(pen(12), null, "PEN")).toEqual(pen(12));
});

test("estimates nothing for a rate without price", () => {
  expect(estimatedDeliveryCharge(null, "at_destination", "PEN")).toEqual(pen(0));
});

test("the extra fee counts in the estimate only when it is prepaid, as core charges it", () => {
  expect(estimatedExtraFeeCharge({ amount: pen(5), payment: "prepaid" }, "PEN")).toEqual(pen(5));
  expect(estimatedExtraFeeCharge({ amount: pen(5), payment: "at_destination" }, "PEN")).toEqual(pen(0));
  expect(estimatedExtraFeeCharge(null, "PEN")).toEqual(pen(0));
  expect(estimatedOrderTotal({ ...order, extraFeeCharge: pen(5) }, [{ item: item(3, 10), quantity: 12 }], withTiers)).toEqual(pen(106));
});

test("a new quantity of a discounted line with price by quantity keeps its manual discount", () => {
  const pen = (amount: number) => ({ amount, currency: "PEN" as const });
  const item = { variantId: "v", quantity: 1, unitPrice: pen(9), subtotal: pen(9) };
  const pricing = new Map([["v", { salePrice: pen(10), volumePrices: [{ minQuantity: 10, unitPrice: pen(8) }] }]]);
  const terms = { regularUnitPrice: pen(10), promotion: null, manual: { value: { kind: "percent" as const, percent: 10 }, reason: null } };
  expect(estimatedUnitPrice(item, 12, pricing, terms)).toEqual(pen(7.2));
  expect(estimatedAmount(item, 12, pricing, terms)).toEqual(pen(86.4));
});
