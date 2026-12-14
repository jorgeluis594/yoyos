import { expect, test } from "vitest";
import { decideCheckoutCustomer, followingBilling, sellerCorrection, sellerEdit } from "@core/src/features/customers/domain/customer-updates";
import { parseCustomerDocument, type Candidates, type Customer, type CustomerDocument, type CustomerId, type CustomerName, type PhoneNumber } from "@core/src/features/customers/domain/customer";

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

const rosa = (fields: Partial<Customer> = {}) => customer(2, { name: name("Rosa Díaz"), phone: phone("+51988114567"), ...fields });
const billingOf = (documentType: "national_id" | "tax_id", number: string, billingName: string, address: string | null = null) => ({ documentType, number, name: billingName, address });

test("writes only the fields that differ from the customer", () => {
  const current = customer(1, { name: name("Carla"), phone: phone("+51977909427"), document: dni("45678912") }) as Customer & { name: CustomerName };
  expect(sellerEdit(current, { name: name("Carla"), phone: phone("+51922222222"), document: dni("45678912") }, { ...none, current })).toEqual({ success: true, data: { phone: "+51922222222" } });
});

test("removes the document when the edit empties it and the phone remains", () => {
  const current = customer(1, { phone: phone("+51977909427"), document: dni("45678912") }) as Customer & { name: CustomerName };
  expect(sellerEdit(current, { document: null }, { ...none, current })).toEqual({ success: true, data: { document: null } });
});

test("refuses an edit that leaves neither phone nor document", () => {
  const current = customer(1, { phone: phone("+51977909427"), document: dni("45678912") }) as Customer & { name: CustomerName };
  expect(sellerEdit(current, { phone: null, document: null }, { ...none, current })).toMatchObject({ success: false, error: { code: "IDENTIFIER_REQUIRED" } });
  const phoneOnly = customer(1, { phone: phone("+51977909427") }) as Customer & { name: CustomerName };
  expect(sellerEdit(phoneOnly, { phone: null }, { ...none, current: phoneOnly })).toMatchObject({ success: false, error: { code: "IDENTIFIER_REQUIRED" } });
});

test("refuses a phone and a document owned by other customers naming both owners", () => {
  const current = customer(1, { phone: phone("+51911111111") }) as Customer & { name: CustomerName };
  const byPhone = rosa();
  const byDocument = customer(3, { name: name("Ana Paz"), document: dni("11111111") });
  expect(sellerEdit(current, { phone: phone("+51988114567"), document: dni("11111111") }, { current, byPhone, byDocument })).toEqual({ success: false, error: {
    code: "CUSTOMER_IDENTITY_TAKEN", message: expect.any(String), phoneOwner: { id: id(2), name: "Rosa Díaz" }, documentOwner: { id: id(3), name: "Ana Paz" } } });
});

test("accepts the customer's own phone and document as unchanged", () => {
  const current = customer(1, { phone: phone("+51977909427"), document: dni("45678912") }) as Customer & { name: CustomerName };
  expect(sellerEdit(current, { phone: phone("+51977909427"), document: dni("45678912") }, { current, byPhone: current, byDocument: current })).toEqual({ success: true, data: {} });
});

test("moves a boleta's last billing to the corrected document keeping its full name", () => {
  const before = customer(1, { name: name("Carla Rios"), document: dni("45678921"), lastBilling: billingOf("national_id", "45678921", "Carla María Ríos Pérez", "Av. Larco 1") }) as Customer & { name: CustomerName };
  expect(followingBilling(before, { document: dni("45678912") })).toEqual(billingOf("national_id", "45678912", "Carla María Ríos Pérez", "Av. Larco 1"));
  const current = { ...before, phone: phone("+51977909427") };
  expect(sellerEdit(current, { document: dni("45678912") }, { ...none, current })).toMatchObject({ success: true, data: { document: dni("45678912"), lastBilling: { number: "45678912", name: "Carla María Ríos Pérez" } } });
});

test("renames a boleta's last billing only when its name was the customer's name", () => {
  const same = customer(1, { name: name("Carla Rios"), document: dni("45678921"), lastBilling: billingOf("national_id", "45678921", "Carla Rios") }) as Customer & { name: CustomerName };
  expect(followingBilling(same, { name: name("Carla Ríos") })).toEqual(billingOf("national_id", "45678921", "Carla Ríos"));
  const other = { ...same, lastBilling: billingOf("national_id", "45678921", "Carla María Ríos Pérez") };
  expect(followingBilling(other, { name: name("Carla Ríos") })).toBeUndefined();
});

test("removes the last billing when the document it matched is emptied", () => {
  const before = customer(1, { phone: phone("+51977909427"), document: dni("45678921"), lastBilling: billingOf("national_id", "45678921", "Carla") }) as Customer & { name: CustomerName };
  expect(followingBilling(before, { document: null })).toBeNull();
});

test("keeps a last billing with a tax identifier after a document correction", () => {
  const before = customer(1, { document: dni("45678921"), lastBilling: billingOf("tax_id", "20601234567", "Comercial Kira S.A.C.", "Jr. Lima 1") }) as Customer & { name: CustomerName };
  expect(followingBilling(before, { document: dni("45678912"), name: name("Carla Ríos") })).toBeUndefined();
});

test("keeps a last billing with another person's document", () => {
  const before = customer(1, { document: dni("45678921"), lastBilling: billingOf("national_id", "11111111", "Carla Rios") }) as Customer & { name: CustomerName };
  expect(followingBilling(before, { document: dni("45678912"), name: name("Carla Ríos") })).toBeUndefined();
  expect(followingBilling(before, { document: null })).toBeUndefined();
});
