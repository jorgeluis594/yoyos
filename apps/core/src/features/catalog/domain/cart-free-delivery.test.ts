import { expect, test } from "vitest";
import { cartFreeDelivery, freeDeliveryProgress, type OfferedDelivery } from "@core/src/features/catalog/domain/cart-free-delivery";

const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const offer = (minimum: number, allZones: boolean) => ({ minimum: pen(minimum), allZones });
const progress = (products: number, ...offers: ReturnType<typeof offer>[]) => freeDeliveryProgress({ offers, hasAtDestination: false }, pen(products));

test("the five situations of the free delivery line", () => {
  expect(progress(80, offer(100, true))).toEqual({ kind: "missing", missing: pen(20) });
  expect(progress(80, offer(100, false))).toEqual({ kind: "missing_some_zones", missing: pen(20) });
  expect(progress(100, offer(100, true))).toEqual({ kind: "reached" });
  expect(progress(100, offer(100, false))).toEqual({ kind: "reached_some_zones" });
  expect(progress(120, offer(100, false), offer(200, true))).toEqual({ kind: "reached_some_missing_all", missing: pen(80) });
});

test("with several minimums not reached the lowest one is named", () => {
  expect(progress(80, offer(200, true), offer(100, false))).toEqual({ kind: "missing_some_zones", missing: pen(20) });
  expect(progress(80, offer(100, true), offer(100, false))).toEqual({ kind: "missing", missing: pen(20) });
});

const delivery = (options: OfferedDelivery["zones"][number]["options"]): OfferedDelivery =>
  ({ settings: { home: { enabled: true }, agency: { enabled: false } }, zones: [{ enabled: true, options }] });
const option = (deliveryPayment: "prepaid" | "at_destination", price: number | null, method: "home" | "agency" = "home") =>
  ({ method, enabled: true, deliveryPayment, price: price === null ? null : pen(price) });
const active = [{ minimum: pen(100), zones: { kind: "all" as const } }];

test("the cart says nothing without an active free delivery or a delivery charged in advance", () => {
  expect(cartFreeDelivery([], delivery([option("prepaid", 10)]))).toBeNull();
  expect(cartFreeDelivery(active, delivery([option("at_destination", null), option("prepaid", 0), option("prepaid", 10, "agency")]))).toBeNull();
  expect(cartFreeDelivery(active, delivery([option("prepaid", 10), option("at_destination", null)])))
    .toEqual({ offers: [{ minimum: pen(100), allZones: true }], hasAtDestination: true });
});
