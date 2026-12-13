import assert from "node:assert/strict";
import { test } from "node:test";
import { checkoutBuyerSchema, checkoutInvoiceSchema } from "./order-checkout.ts";
import { orderBillingSchema } from "../orders-billing.ts";

const invoice = (address, name = "Empresa SAC") => ({ taxId: "20123456789", name, address });

test("a checkout invoice always fits the order billing it becomes", () => {
  assert.equal(checkoutInvoiceSchema.safeParse(invoice("a".repeat(200))).success, true);
  assert.equal(checkoutInvoiceSchema.safeParse(invoice("a".repeat(201))).success, false);
  assert.equal(checkoutInvoiceSchema.safeParse(invoice("x", "n".repeat(201))).success, false);
  assert.equal(checkoutInvoiceSchema.parse(invoice("   ")).address, null);
  assert.equal(checkoutInvoiceSchema.parse(invoice(null)).address, null);
  const parsed = checkoutInvoiceSchema.parse(invoice("Av. Lima 123"));
  assert.ok(orderBillingSchema.safeParse({ documentType: "tax_id", number: parsed.taxId, name: parsed.name, address: parsed.address }).success);
});

test("the checkout buyer still parses without a document", () => {
  assert.ok(checkoutBuyerSchema.safeParse({ name: "Ana", phone: "+51987654321" }).success);
});
