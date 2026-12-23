import { describe, expect, test } from "vitest";
import type { FreeDeliveryTerms } from "@shared/discounts";
import { freeDeliveryLossOf } from "@core/src/features/orders/domain/order-discounts";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const free: FreeDeliveryTerms = { id: "00000000-0000-4000-8000-000000000080", name: "Desde 10", minimum: pen(10), zones: { kind: "all" } };
const before = { discounts: { order: null, freeDelivery: free } } as unknown as OrderAggregate;
const order = (delivery: unknown, cost: number | null) =>
  ({ delivery, deliveryCost: cost === null ? null : pen(cost), deliveryCharge: pen(0), itemsTotal: pen(10), total: pen(10) }) as unknown as OrderAggregate;
const atDestination = { method: "agency", pricing: { deliveryPayment: "at_destination", extraFee: null } };

describe("the free delivery a change takes away", () => {
  test("a delivery paid at destination tells that the buyer pays it, priced or not", () => {
    for (const cost of [12, null])
      expect(freeDeliveryLossOf(before, order(atDestination, cost))).toMatchObject({ reason: "at_destination", deliveryCharge: pen(0), total: pen(10) });
  });

  test("an agency paid at destination that costs S/ 0.00 loses nothing", () => {
    expect(freeDeliveryLossOf(before, order(atDestination, 0))).toBeNull();
  });

  test("store pickup loses nothing, and neither does an order that had no free delivery", () => {
    expect(freeDeliveryLossOf(before, order({ method: "store" }, 0))).toBeNull();
    expect(freeDeliveryLossOf(order(null, 0), order(atDestination, 12))).toBeNull();
  });
});
