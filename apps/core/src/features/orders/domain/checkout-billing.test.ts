import { expect, test } from "vitest";
import { decideCheckoutBilling } from "@core/src/features/orders/domain/checkout-billing";
import type { BuyerName } from "@core/src/features/orders/domain/checkout";
import type { CustomerDocument, DocumentNumber } from "@core/src/features/customers/domain/customer";
import type { OrderBilling } from "@shared/orders-billing";

const buyerName = "Carla Ríos" as BuyerName;
const document: CustomerDocument = { type: "national_id", number: "45678912" as DocumentNumber };
const taxId = "20601234567" as DocumentNumber;
const kira: OrderBilling = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" };
const none = { invoice: null, document: null, buyerName, sellerBilling: null, customerLastBilling: null };

test("checkout invoice becomes tax billing with the typed fiscal address", () => {
  expect(decideCheckoutBilling({ ...none, invoice: { taxId, name: "Comercial Kira S.A.C.", address: "Jr. Lima 1" }, document, customerLastBilling: kira }))
    .toEqual({ documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Jr. Lima 1" });
});

test("empty fiscal address falls back to the customer's last fiscal address for the same tax identifier only", () => {
  const invoice = { taxId, name: "Comercial Kira S.A.C.", address: null };
  expect(decideCheckoutBilling({ ...none, invoice, customerLastBilling: kira })?.address).toBe("Av. Arequipa 123, Lince");
  expect(decideCheckoutBilling({ ...none, invoice, customerLastBilling: { ...kira, number: "20100000001" } })?.address).toBeNull();
  expect(decideCheckoutBilling({ ...none, invoice, customerLastBilling: { ...kira, documentType: "national_id", number: "20601234567" } })?.address).toBeNull();
  expect(decideCheckoutBilling({ ...none, invoice })?.address).toBeNull();
});

test("unchecked invoice with a document bills the document with the buyer's name and no address", () => {
  expect(decideCheckoutBilling({ ...none, document, sellerBilling: kira })).toEqual({ documentType: "national_id", number: "45678912", name: "Carla Ríos", address: null });
});

test("unchecked invoice without document keeps seller billing but removes a seller tax identifier", () => {
  const personal: OrderBilling = { documentType: "national_id", number: "45678912", name: "Carla Ríos", address: null };
  expect(decideCheckoutBilling({ ...none, sellerBilling: personal })).toEqual(personal);
  expect(decideCheckoutBilling({ ...none, sellerBilling: kira })).toBeNull();
  expect(decideCheckoutBilling(none)).toBeNull();
});

test("a checkout that never asked for an invoice keeps the seller's tax billing and otherwise decides as usual", () => {
  const notAsked = { ...none, invoiceNotAsked: true };
  expect(decideCheckoutBilling({ ...notAsked, sellerBilling: kira })).toEqual(kira);
  expect(decideCheckoutBilling({ ...notAsked, sellerBilling: kira, document })).toEqual(kira);
  expect(decideCheckoutBilling({ ...notAsked, document })).toEqual({ documentType: "national_id", number: "45678912", name: "Carla Ríos", address: null });
  expect(decideCheckoutBilling(notAsked)).toBeNull();
});
