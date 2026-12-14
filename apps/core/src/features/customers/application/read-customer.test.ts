import { expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { readCustomer } from "@core/src/features/customers/application/read-customer";
import { customerRevision } from "@core/src/features/customers/domain/customer-revision";
import type { Customer, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";

const id = "00000000-0000-4000-8000-0000000000c1";
const access = { companyId: "company", userId: "seller" };
const carla: Customer = { id: id as CustomerId, name: "Carla Ríos" as CustomerName, phone: "+51977909427" as PhoneNumber, document: null, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null };

test("answers not found for a malformed id", async () => {
  const findCustomer = vi.fn();
  expect(await readCustomer({ customerId: "not-an-id" }, access, { findCustomer })).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
  expect(findCustomer).not.toHaveBeenCalled();
});

test("answers not found for a customer without name", async () => {
  const findCustomer = vi.fn(async () => ok<Customer | null>({ ...carla, name: null }));
  expect(await readCustomer({ customerId: id }, access, { findCustomer })).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
  const missing = vi.fn(async () => ok<Customer | null>(null));
  expect(await readCustomer({ customerId: id }, access, { findCustomer: missing })).toMatchObject({ success: false, error: { code: "CUSTOMER_NOT_FOUND" } });
});

test("returns the customer with its revision", async () => {
  const findCustomer = vi.fn(async () => ok<Customer | null>(carla));
  expect(await readCustomer({ customerId: id }, access, { findCustomer })).toEqual({ success: true, data: { customer: carla, revision: customerRevision(carla) } });
});

test("returns a persistence failure as it is", async () => {
  const failure = { success: false as const, error: { code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" } };
  expect(await readCustomer({ customerId: id }, access, { findCustomer: async () => failure })).toEqual(failure);
});
