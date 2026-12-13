import { describe, expect, test } from "vitest";
import { currentCustomerData, hasCustomer, type CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";

const carla: CurrentCustomerJson = { id: "00000000-0000-4000-8000-0000000000c1", name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" } };
const buyer = (name: string | null, phone: string | null) => ({ contactId: null, name, phone });

describe("currentCustomerData", () => {
  test("is empty while the customer's name and phone are the order's copy", () => {
    expect(currentCustomerData(buyer("Carla Ríos", "+51977909427"), carla)).toBeNull();
  });

  test("shows the customer's data when the name or the phone differ", () => {
    expect(currentCustomerData(buyer("Carla R.", "+51977909427"), carla)).toEqual({ name: "Carla Ríos", phone: "+51977909427" });
    expect(currentCustomerData(buyer("Carla Ríos", "+51977909472"), carla)).toEqual({ name: "Carla Ríos", phone: "+51977909427" });
  });

  test("a customer without phone differs from an order that has one and reads without phone", () => {
    expect(currentCustomerData(buyer("Carla Ríos", "+51977909427"), { ...carla, phone: null })).toEqual({ name: "Carla Ríos", phone: null });
    expect(currentCustomerData(buyer("Carla Ríos", null), { ...carla, phone: null })).toBeNull();
  });

  test("shows nothing without a customer or for an empty contact customer", () => {
    expect(currentCustomerData(buyer("Carla", "+51977909427"), null)).toBeNull();
    expect(currentCustomerData(buyer("Carla", "+51977909427"), { ...carla, name: null, phone: null, document: null })).toBeNull();
    expect(currentCustomerData(null, carla)).toEqual({ name: "Carla Ríos", phone: "+51977909427" });
  });
});

describe("hasCustomer", () => {
  test("a customer with no name, phone or document counts as none", () => {
    expect(hasCustomer(carla)).toBe(true);
    expect(hasCustomer({ ...carla, name: null, phone: null, document: null })).toBe(false);
    expect(hasCustomer(null)).toBe(false);
  });
});
