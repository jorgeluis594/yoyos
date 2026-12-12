import { describe, expect, test } from "vitest";
import { checkCustomerForm, customerFormOf, holdsCustomer, type CustomerForm } from "@core/src/features/orders/presentation/edit-customer-form";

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

  test("billing data is optional and checked with the receipt's formats", () => {
    expect(checkCustomerForm({ ...filled, documentType: "tax_id", number: " 20601234567 ", billingName: "Ana SAC", address: "" }, false))
      .toEqual({ success: true, data: { customer: { name: "Ana Torres", phone: "+51977909427" }, billing: { documentType: "tax_id", number: "20601234567", name: "Ana SAC", address: null } } });
    expect(issuesOf({ ...filled, number: "1234" })).toEqual({ number: "format", billingName: "required" });
    expect(issuesOf({ ...filled, address: "Av. Lima 123" })).toEqual({ number: "required", billingName: "required" });
    expect(issuesOf({ ...filled, number: "12345678", billingName: "Ana", address: "x".repeat(301) })).toEqual({ address: "tooLong" });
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
