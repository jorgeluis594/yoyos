import assert from "node:assert/strict";
import { test } from "node:test";
import { customerDocumentSchema, customerSearchRequestSchema, placeSearchText } from "./customers.ts";
import { completeOrderSchema, orderCustomerInputSchema } from "./orders.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("normalizes document numbers without spaces and in uppercase", () => {
  assert.deepEqual(customerDocumentSchema.parse({ type: "passport", number: " ab 12 34 " }), { type: "passport", number: "AB1234" });
  assert.deepEqual(customerDocumentSchema.parse({ type: "national_id", number: "4567 8912" }), { type: "national_id", number: "45678912" });
});

test("rejects a DNI that is not 8 digits", () => {
  for (const number of ["4567891", "456789123", "4567891A", ""]) assert.equal(customerDocumentSchema.safeParse({ type: "national_id", number }).success, false);
});

test("never treats a tax identifier as a customer document", () => {
  assert.equal(customerDocumentSchema.safeParse({ type: "tax_id", number: "20123456789" }).success, false);
});

test("normalizes a search query by removing spaces and rejects fewer than 3 characters", () => {
  assert.deepEqual(customerSearchRequestSchema.parse({ q: " 4567 8 " }), { q: "45678" });
  assert.deepEqual(customerSearchRequestSchema.parse({ q: "+51 977" }), { q: "+51977" });
  for (const q of ["45", "  4 5 ", "", "a".repeat(21), "45-67"]) assert.equal(customerSearchRequestSchema.safeParse({ q }).success, false);
});

test("placeSearchText puts a valid national id in the document and a valid national number in the phone of the selected country", () => {
  assert.deepEqual(placeSearchText("45678912", "PE"), { field: "document", value: "45678912" });
  assert.deepEqual(placeSearchText("456 789 12", "PE"), { field: "document", value: "45678912" });
  assert.deepEqual(placeSearchText("999888777", "PE"), { field: "phone", value: "999888777" });
  assert.deepEqual(placeSearchText("999888777", "CO"), { field: "phone", value: "999888777" });
});

test("placeSearchText places text that fits neither nowhere", () => {
  assert.equal(placeSearchText("Carla", "PE"), null);
  assert.equal(placeSearchText("45A78912", "PE"), null);
  assert.equal(placeSearchText("1234", "PE"), null);
  assert.equal(placeSearchText("   ", "PE"), null);
});

test("existing contracts still parse { name, phone } as a typed customer", () => {
  const typed = { name: "Carla Ríos", phone: "+51977909427" };
  assert.deepEqual(orderCustomerInputSchema.parse(typed), typed);
  assert.deepEqual(orderCustomerInputSchema.parse({ ...typed, document: { type: "national_id", number: "45678912" } }).document, { type: "national_id", number: "45678912" });
  assert.deepEqual(orderCustomerInputSchema.parse({ ...typed, customerId: id(1) }), { ...typed, customerId: id(1) });
  assert.equal(orderCustomerInputSchema.safeParse({ ...typed, document: { type: "tax_id", number: "20123456789" } }).success, false);
  const selection = { id: id(2), items: [{ variantId: id(3), quantity: 1 }] };
  assert.ok(completeOrderSchema.safeParse({ ...selection, customer: typed, payments: [] }).success);
});
