import { describe, expect, test } from "vitest";
import { checkCustomerForm, customerFormAfterPick, customerFormOf, editTargetOf, holdsCustomer, holdsTarget, type CustomerForm } from "@core/src/features/orders/presentation/edit-customer-form";

const empty: CustomerForm = { name: "", phone: "", documentType: "national_id", number: "", billingName: "", address: "" };
const filled: CustomerForm = { ...empty, name: "Ana Torres", phone: "+51977909427" };
const issuesOf = (form: CustomerForm, required = false) => {
  const checked = checkCustomerForm(form, required);
  return checked.success ? null : checked.error.issues;
};

describe("customerFormOf", () => {
  test("opens with the order's customer and billing data, or empty with DNI", () => {
    expect(customerFormOf({ buyer: null, billing: null })).toEqual(empty);
    expect(customerFormOf({ buyer: { contactId: null, name: "Ana", phone: "+51977909427" }, billing: { documentType: "tax_id", number: "20601234567", name: "Ana SAC", address: null } }))
      .toEqual({ name: "Ana", phone: "+51977909427", documentType: "tax_id", number: "20601234567", billingName: "Ana SAC", address: "" });
  });
});

describe("checkCustomerForm", () => {
  test("name and phone go together; both empty removes the customer unless the order needs one", () => {
    expect(checkCustomerForm(empty, false)).toEqual({ success: true, data: { customer: null, billing: null } });
    expect(issuesOf(empty, true)).toEqual({ name: "incompleteRequired" });
    expect(issuesOf({ ...empty, name: "Ana" })).toEqual({ phone: "incomplete" });
    expect(issuesOf({ ...empty, phone: "+51977909427" }, true)).toEqual({ name: "incompleteRequired" });
  });

  test("refuses a phone today's customer rule refuses", () => {
    expect(issuesOf({ ...filled, phone: "12" })).toEqual({ phone: "invalidPhone" });
  });

  test("billing data is optional and checked with the sale document's formats", () => {
    expect(checkCustomerForm({ ...filled, documentType: "tax_id", number: " 20601234567 ", billingName: "Ana SAC", address: "" }, false))
      .toEqual({ success: true, data: { customer: { name: "Ana Torres", phone: "+51977909427" }, billing: { documentType: "tax_id", number: "20601234567", name: "Ana SAC", address: null } } });
    expect(issuesOf({ ...filled, number: "1234" })).toEqual({ number: "format", billingName: "required" });
    expect(issuesOf({ ...filled, address: "Av. Lima 123" })).toEqual({ number: "required", billingName: "required" });
    expect(issuesOf({ ...filled, number: "12345678", billingName: "Ana", address: "x".repeat(201) })).toEqual({ address: "tooLong" });
  });

  test("billing data can be kept without a customer", () => {
    expect(checkCustomerForm({ ...empty, number: "12345678", billingName: "Ana" }, false))
      .toEqual({ success: true, data: { customer: null, billing: { documentType: "national_id", number: "12345678", name: "Ana", address: null } } });
  });
});

describe("holdsCustomer", () => {
  const billing = { documentType: "national_id" as const, number: "12345678", name: "Ana", address: null };
  test("is true only when the re-read order holds the customer and billing that were sent", () => {
    const order = { buyer: { contactId: null, name: "Ana", phone: "+51977909427" }, billing };
    expect(holdsCustomer(order, { customer: { name: "Ana", phone: "+51977909427" }, billing })).toBe(true);
    expect(holdsCustomer(order, { customer: { name: "Ana", phone: "+51977909427" }, billing: null })).toBe(false);
    expect(holdsCustomer(order, { customer: { name: "Eva", phone: "+51977909427" }, billing })).toBe(false);
    expect(holdsCustomer({ buyer: null, billing: null }, { customer: null, billing: null })).toBe(true);
  });
});

const carlaId = "00000000-0000-4000-8000-0000000000c1";
const rosaId = "00000000-0000-4000-8000-0000000000c2";
const kira = { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123" };

describe("customerFormAfterPick", () => {
  test("replaces Nombre and Celular and fills the billing data only while the form has none", () => {
    const picked = { name: "Carla Ríos", phone: "+51977909427", lastBilling: kira };
    expect(customerFormAfterPick({ ...empty, name: "Ana", phone: "+51911111111" }, picked)).toEqual({ ...empty, name: "Carla Ríos", phone: "+51977909427",
      documentType: "tax_id", number: "20601234567", billingName: "Comercial Kira S.A.C.", address: "Av. Arequipa 123" });
    const typed = { ...empty, number: "12345678", billingName: "Ana Torres" };
    expect(customerFormAfterPick(typed, picked)).toEqual({ ...typed, name: "Carla Ríos", phone: "+51977909427" });
    expect(customerFormAfterPick(empty, { ...picked, lastBilling: null })).toEqual({ ...empty, name: "Carla Ríos", phone: "+51977909427" });
  });
});

describe("editTargetOf", () => {
  test("sends the picked customer as existing and Nuevo cliente as new with its document, and nothing for a correction", () => {
    expect(editTargetOf({ kind: "current" }, true)).toBeUndefined();
    expect(editTargetOf({ kind: "existing", customerId: rosaId, name: "Rosa Díaz" }, true)).toEqual({ kind: "existing", customerId: rosaId });
    expect(editTargetOf({ kind: "new", name: "Luis", document: { type: "national_id", number: "45678912" } }, true)).toEqual({ kind: "new", document: { type: "national_id", number: "45678912" } });
    expect(editTargetOf({ kind: "new", name: "Luis", document: null }, true)).toEqual({ kind: "new", document: null });
  });

  test("a form emptied of name and phone sends no target", () => {
    expect(editTargetOf({ kind: "existing", customerId: rosaId, name: "Rosa Díaz" }, false)).toBeUndefined();
  });
});

describe("holdsTarget", () => {
  test("an existing target holds only when the order's customer is the target, even with fields equal to the copy", () => {
    const link = { kind: "existing" as const, customerId: rosaId, name: "Rosa Díaz" };
    expect(holdsTarget(link, carlaId, rosaId)).toBe(true);
    expect(holdsTarget(link, carlaId, carlaId)).toBe(false);
    expect(holdsTarget(link, carlaId, null)).toBe(false);
  });

  test("a new target holds when the order has a customer other than the one before; a correction always holds", () => {
    const link = { kind: "new" as const, name: "Luis", document: null };
    expect(holdsTarget(link, carlaId, rosaId)).toBe(true);
    expect(holdsTarget(link, carlaId, carlaId)).toBe(false);
    expect(holdsTarget(link, null, rosaId)).toBe(true);
    expect(holdsTarget({ kind: "current" }, carlaId, carlaId)).toBe(true);
  });
});
