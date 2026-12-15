import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryOptionSchema, deliveryOptionInputSchema } from "./delivery-settings.ts";
import { buyerDeliveryRateSchema, deliveryRateSchema } from "./quotations.ts";
import { setRatedOrderDeliverySchema } from "./orders.ts";
import { checkoutDeliveryChangeSchema, publicCheckoutSchema } from "./order-checkout.ts";

const id = "11111111-1111-4111-8111-111111111111";
const pen = (amount) => ({ amount, currency: "PEN" });
const selection = {
  method: "home", rateId: id, recipient: { name: "Ana", phone: "+51999999999", identity: { kind: "absent" } },
  destination: { districtCode: "150101", address: "Av. Lima 123", instructions: null },
};

test("option, rate, order and checkout contracts accept a null price or cost and reject a missing one", () => {
  const option = { id, method: "home", name: "Reparto", enabled: true, price: null, deliveryPayment: "at_destination", extraFee: null };
  assert.equal(deliveryOptionSchema.safeParse(option).success, true);
  const { price, ...missing } = option;
  assert.equal(deliveryOptionSchema.safeParse(missing).success, false);
  const { id: _id, ...fields } = option;
  assert.equal(deliveryOptionInputSchema.safeParse({ kind: "new", ...fields }).success, true);
  assert.equal(deliveryOptionInputSchema.safeParse({ kind: "new", ...fields, price: undefined }).success, false);

  const rate = { id, optionId: id, name: "Reparto", zoneName: "Lima", price: null, deliveryPayment: "at_destination", extraFee: null, method: "home" };
  assert.equal(deliveryRateSchema.safeParse(rate).success, true);
  assert.equal(deliveryRateSchema.safeParse({ ...rate, price: undefined }).success, false);

  assert.equal(setRatedOrderDeliverySchema.safeParse({ delivery: selection, expectedPrice: null }).success, true);
  assert.equal(setRatedOrderDeliverySchema.safeParse({ delivery: selection }).success, false);
  assert.equal(checkoutDeliveryChangeSchema.safeParse({ kind: "replace", selection, expectedPrice: null }).success, true);
  assert.equal(checkoutDeliveryChangeSchema.safeParse({ kind: "replace", selection }).success, false);
  assert.ok(publicCheckoutSchema.shape.deliveryCost.safeParse(null).success);
  assert.equal(publicCheckoutSchema.shape.deliveryCost.safeParse(undefined).success, false);
});

test("buyer rate orderTotal rejects null", () => {
  const rate = { id, optionId: id, name: "Reparto", zoneName: "Lima", price: null, deliveryPayment: "at_destination", extraFee: null, method: "home" };
  assert.equal(buyerDeliveryRateSchema.safeParse({ ...rate, orderTotal: pen(89.9) }).success, true);
  assert.equal(buyerDeliveryRateSchema.safeParse({ ...rate, orderTotal: null }).success, false);
});
