import { expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import { listCustomers, type CustomerListRow } from "@core/src/features/customers/application/list-customers";
import { customerListFilter } from "@core/src/features/customers/domain/customer-list-search";
import type { CustomerId, CustomerName } from "@core/src/features/customers/domain/customer";

const access = { companyId: "c", userId: "u" };
const row = (index: number) => ({ id: `id-${index}` as CustomerId, name: `Cliente ${index}` as CustomerName, phone: null, document: null, lastOrderAt: null }) satisfies CustomerListRow;
const deps = (patch: Partial<Parameters<typeof listCustomers>[2]> = {}) => ({
  findPage: vi.fn(async () => ok({ items: [row(1)], total: 1 })), hasAnyCustomer: vi.fn(async () => ok(true)), ...patch,
});

test("rejects a page that is not a positive integer", async () => {
  const d = deps();
  for (const page of [0, -1, 1.5, Number.NaN, 2 ** 53])
    expect(await listCustomers({ filter: { kind: "all" }, page }, access, d)).toEqual(err({ code: "INVALID_CRITERIA", message: expect.any(String) }));
  expect(d.findPage).not.toHaveBeenCalled();
});

test("answers a no-match filter with an empty page without reading customers", async () => {
  const d = deps();
  const result = await listCustomers({ filter: customerListFilter("x".repeat(130)), page: 1 }, access, d);
  expect(result).toEqual(ok({ items: [], page: 1, pageSize: 20, total: 0, hasCustomers: true }));
  expect(d.findPage).not.toHaveBeenCalled();
});

test("tells an empty company from a search with no matches", async () => {
  const empty = async () => ok({ items: [], total: 0 });
  const noCustomers = deps({ findPage: empty, hasAnyCustomer: vi.fn(async () => ok(false)) });
  expect(await listCustomers({ filter: { kind: "all" }, page: 1 }, access, noCustomers)).toMatchObject({ data: { hasCustomers: false } });
  expect(noCustomers.hasAnyCustomer).not.toHaveBeenCalled();
  const noMatches = deps({ findPage: empty });
  expect(await listCustomers({ filter: customerListFilter("99999"), page: 1 }, access, noMatches)).toMatchObject({ data: { total: 0, hasCustomers: true } });
  expect(noMatches.hasAnyCustomer).toHaveBeenCalledOnce();
  const withRows = deps();
  await listCustomers({ filter: customerListFilter("Cliente"), page: 1 }, access, withRows);
  expect(withRows.hasAnyCustomer).not.toHaveBeenCalled();
});

test("returns a persistence failure instead of an empty page", async () => {
  const failure = err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" });
  expect(await listCustomers({ filter: { kind: "all" }, page: 1 }, access, deps({ findPage: async () => failure }))).toEqual(failure);
  expect(await listCustomers({ filter: customerListFilter("abc"), page: 1 }, access,
    deps({ findPage: async () => ok({ items: [], total: 0 }), hasAnyCustomer: async () => failure }))).toEqual(failure);
});
