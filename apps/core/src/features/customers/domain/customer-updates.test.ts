import { expect, test } from "vitest";
import { decideCheckoutCustomer, sellerCorrection } from "@core/src/features/customers/domain/customer-updates";
import { parseCustomerDocument, type Candidates, type Customer, type CustomerDocument, type CustomerId, type CustomerName, type PhoneNumber } from "@core/src/features/customers/domain/customer";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}` as CustomerId;
const phone = (value: string) => value as PhoneNumber;
const name = (value: string) => value as CustomerName;
const dni = (number: string): CustomerDocument => {
  const parsed = parseCustomerDocument({ type: "national_id", number });
  if (!parsed.success) throw new Error("fixture");
  return parsed.data;
};
const customer = (n: number, fields: Partial<Customer> = {}): Customer => ({ id: id(n), name: name("Carla"), phone: null, document: null, lastDelivery: null, lastBilling: null, ...fields });
const none: Candidates = { current: null, byPhone: null, byDocument: null };

test("checkout writes the confirmed name and a free phone in one change", () => {
  const current = customer(1, { name: name("Old"), phone: phone("+51911111111"), document: dni("45678912") });
  const decision = decideCheckoutCustomer({ current: current.id, document: null, phone: phone("+51977909427"), name: name("New") }, { ...none, current });
  expect(decision).toMatchObject({ write: { kind: "update", customerId: id(1), change: { name: "New", phone: "+51977909427" } }, outcome: "kept", written: ["name", "phone"], phoneTaken: false });
});

test("checkout keeps the customer's phone when the confirmed phone belongs to another customer", () => {
  const current = customer(1, { name: name("Old"), phone: phone("+51911111111") });
  const other = customer(2, { phone: phone("+51977909427") });
  const decision = decideCheckoutCustomer({ current: current.id, document: null, phone: phone("+51977909427"), name: name("New") }, { current, byPhone: other, byDocument: null });
  expect(decision).toMatchObject({ write: { kind: "update", customerId: id(1), change: { name: "New" } }, phoneTaken: true, written: ["name"] });
  expect(decision.write.kind === "update" && "phone" in decision.write.change).toBe(false);
});

test("checkout adds a free document only to a customer without document", () => {
  const withoutDocument = customer(1, { phone: phone("+51977909427") });
  const base = { current: withoutDocument.id, document: dni("45678912"), phone: phone("+51977909427"), name: name("Carla") };
  expect(decideCheckoutCustomer(base, { ...none, current: withoutDocument, byPhone: withoutDocument }))
    .toMatchObject({ write: { kind: "update", change: { document: dni("45678912") } }, written: ["document"] });
  const taken = customer(2, { document: dni("45678912") });
  expect(decideCheckoutCustomer(base, { current: withoutDocument, byPhone: withoutDocument, byDocument: taken }))
    .toMatchObject({ write: { kind: "none", customerId: id(1) }, written: [] });
  const hasOther = customer(3, { phone: phone("+51977909427"), document: dni("11111111") });
  expect(decideCheckoutCustomer(base, { current: hasOther, byPhone: hasOther, byDocument: null }))
    .toMatchObject({ write: { kind: "none" }, written: [] });
});

test("checkout resolves an order without customer and creates it without the taken phone", () => {
  const other = customer(2, { phone: phone("+51977909427"), document: dni("11111111") });
  const decision = decideCheckoutCustomer({ current: null, document: dni("45678912"), phone: phone("+51977909427"), name: name("Carla") }, { ...none, byPhone: other });
  expect(decision).toMatchObject({ write: { kind: "insert", customer: { phone: null, document: dni("45678912"), name: "Carla" } }, outcome: "created", phoneTaken: true });
});

test("seller correction refuses a phone owned by another customer with its id and name", () => {
  const current = customer(1, { phone: phone("+51911111111") });
  const other = customer(2, { name: name("Rosa"), phone: phone("+51977909427") });
  expect(sellerCorrection(current, { phone: phone("+51977909427") }, other))
    .toEqual({ success: false, error: { code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", message: expect.any(String), customer: { id: id(2), name: "Rosa" } } });
});

test("seller correction writes only the changed fields", () => {
  const current = customer(1, { name: name("Carla"), phone: phone("+51911111111") });
  expect(sellerCorrection(current, { name: name("Carla Ríos") }, null)).toEqual({ success: true, data: { name: "Carla Ríos" } });
  expect(sellerCorrection(current, { name: name("Carla"), phone: phone("+51922222222") }, null)).toEqual({ success: true, data: { phone: "+51922222222" } });
  expect(sellerCorrection(current, { phone: phone("+51911111111") }, current)).toEqual({ success: true, data: {} });
});
