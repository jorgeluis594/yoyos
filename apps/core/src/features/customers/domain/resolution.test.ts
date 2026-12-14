import { expect, test } from "vitest";
import { decideResolution } from "@core/src/features/customers/domain/resolution";
import { parseCustomerDocument, type Candidates, type Customer, type CustomerDocument, type CustomerId, type CustomerName } from "@core/src/features/customers/domain/customer";
import type { PhoneNumber } from "@core/src/features/customers/domain/customer";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}` as CustomerId;
const phone = (value: string) => value as PhoneNumber;
const name = (value: string) => value as CustomerName;
const dni = (number: string): CustomerDocument => {
  const parsed = parseCustomerDocument({ type: "national_id", number });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const customer = (n: number, fields: Partial<Customer> = {}): Customer => ({ id: id(n), name: name("Carla"), phone: null, document: null, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null, ...fields });
const none: Candidates = { current: null, byPhone: null, byDocument: null };
const input = { document: dni("45678912") as CustomerDocument | null, phone: phone("+51977909427"), name: name("Carla Ríos") };

test("uses the customer that owns the document even when the phone belongs to another", () => {
  const owner = customer(1, { document: dni("45678912") });
  const other = customer(2, { phone: phone("+51977909427") });
  expect(decideResolution(input, { current: null, byPhone: other, byDocument: owner })).toEqual({ kind: "use", customerId: id(1), outcome: "matched_document" });
});

test("adds the document to a phone-only customer without document", () => {
  const phoneOnly = customer(2, { phone: phone("+51977909427") });
  expect(decideResolution(input, { ...none, byPhone: phoneOnly })).toEqual({ kind: "add_document", customerId: id(2), document: dni("45678912") });
});

test("creates a customer with the document and no phone when the phone belongs to a customer with another document", () => {
  const other = customer(2, { phone: phone("+51977909427"), document: dni("11111111") });
  expect(decideResolution(input, { ...none, byPhone: other })).toEqual({ kind: "create", name: input.name, phone: null, document: dni("45678912") });
  const empty = customer(3);
  expect(decideResolution(input, { current: empty, byPhone: other, byDocument: null }))
    .toEqual({ kind: "fill_empty", customerId: id(3), name: input.name, phone: null, document: dni("45678912") });
});

test("creates a customer with document and phone when nothing matches", () => {
  expect(decideResolution(input, none)).toEqual({ kind: "create", name: input.name, phone: input.phone, document: dni("45678912") });
  const nonEmpty = customer(4, { phone: phone("+51911111111") });
  expect(decideResolution(input, { ...none, current: nonEmpty })).toMatchObject({ kind: "create" });
});

test("matches by phone when no document is given", () => {
  const byPhone = customer(2, { phone: phone("+51977909427"), document: dni("11111111") });
  expect(decideResolution({ ...input, document: null }, { ...none, byPhone })).toEqual({ kind: "use", customerId: id(2), outcome: "matched_phone" });
});

test("fills the empty contact customer instead of creating one when nothing matches", () => {
  const empty = customer(3, { name: null });
  expect(decideResolution(input, { ...none, current: empty }))
    .toEqual({ kind: "fill_empty", customerId: id(3), name: input.name, phone: input.phone, document: dni("45678912") });
  expect(decideResolution({ ...input, document: null }, { ...none, current: empty }))
    .toEqual({ kind: "fill_empty", customerId: id(3), name: input.name, phone: input.phone, document: null });
});

test("never treats a tax identifier as a customer document", () => {
  expect(parseCustomerDocument({ type: "tax_id", number: "20123456789" })).toMatchObject({ success: false });
});
