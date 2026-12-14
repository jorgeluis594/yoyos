import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { searchCustomers } from "@core/src/features/customers/application/search-customers";
import type { NamedCustomer } from "@core/src/features/customers/application/read-customer";
import type { CustomerId, CustomerName, CustomerSearchQuery } from "@core/src/features/customers/domain/customer";

const q = "977" as CustomerSearchQuery;
const access = { companyId: "c", dialCode: "51" };
const summary = (index: number) => ({ id: `id-${index}` as CustomerId, name: `Cliente ${index}` as CustomerName, phone: null, document: null, lastDelivery: null, lastBilling: null, favoritePaymentMethodId: null }) satisfies NamedCustomer;

test("asks for one more than the limit, returns 20 and marks the list as truncated", async () => {
  const search = vi.fn(async () => ok(Array.from({ length: 21 }, (_, index) => summary(index))));
  const hasAnyCustomer = vi.fn(async () => ok(true));
  const result = await searchCustomers({ q }, access, { search, hasAnyCustomer });
  expect(search).toHaveBeenCalledWith(q, "51", 21);
  expect(result).toMatchObject({ success: true, data: { truncated: true, hasCustomers: true } });
  expect(result.success && result.data.customers).toHaveLength(20);
  expect(hasAnyCustomer).not.toHaveBeenCalled();
});

test("checks whether the company has customers only when the search is empty", async () => {
  const hasAnyCustomer = vi.fn(async () => ok(false));
  expect(await searchCustomers({ q }, access, { search: async () => ok([]), hasAnyCustomer })).toEqual(ok({ customers: [], truncated: false, hasCustomers: false }));
  expect(hasAnyCustomer).toHaveBeenCalledOnce();
});

test("a failing read is returned as the error", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await searchCustomers({ q }, access, { search: async () => failure, hasAnyCustomer: async () => ok(true) })).toEqual(failure);
  expect(await searchCustomers({ q }, access, { search: async () => ok([]), hasAnyCustomer: async () => failure })).toEqual(failure);
});
