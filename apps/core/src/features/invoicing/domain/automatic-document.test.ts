import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { OrderBilling } from "@shared/orders-billing";
import { documentFor } from "@core/src/features/invoicing/domain/automatic-document";
import { peruRules } from "@core/src/features/invoicing/infrastructure/countries/peru/peru-rules";

const none = (code: string) => expect.objectContaining({ success: false, error: expect.objectContaining({ code }) });
const total = (amount: number) => ({ amount, currency: "PEN" as const });
const ruc: OrderBilling = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira SAC", address: null };
const dni: OrderBilling = { documentType: "national_id", number: "12345678", name: "Carla Rojas", address: null };
const of = (billing: OrderBilling | null, invoiceRequested = false, amount = 43) => documentFor({ billing, invoiceRequested, total: total(amount) }, peruRules);
const business = ok({ kind: "business", buyer: { taxId: "20601234567", legalName: "Comercial Kira SAC", address: "" } });
const person = ok({ kind: "consumer", buyer: { documentType: "national_id", documentNumber: "12345678", name: "Carla Rojas" } });
const anonymous = ok({ kind: "consumer", buyer: {} });

describe("documentFor", () => {
  test.each([
    ["a RUC the country accepts", of(ruc), business],
    ["a RUC with a factura asked", of(ruc, true), business],
    ["a RUC the country refuses", of({ ...ruc, number: "123" }), none("business_data_missing")],
    ["a factura asked without billing data", of(null, true), none("business_data_missing")],
    ["a personal document", of(dni), person],
    ["no billing data up to the limit", of(null), anonymous],
    ["no billing data above the limit", of(null, false, 701), none("buyer_document_missing")],
  ])("documentFor gives the document or the reason of each row of its table: %s", (_row, actual, expected) => {
    expect(actual).toEqual(expected);
  });

  test("S/ 700.00 without buyer data is anonymous and S/ 700.10 is not issued", () => {
    expect(of(null, false, 700)).toEqual(anonymous);
    expect(of(null, false, 700.1)).toEqual(none("buyer_document_missing"));
  });

  test("a request for a factura without its data never becomes a boleta", () => {
    expect(of(dni, true)).toEqual(none("business_data_missing"));
    expect(of(null, true, 43)).toEqual(none("business_data_missing"));
  });
});
