import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer, CustomerName } from "@core/src/features/customers/domain/customer";
import type { CustomerListFilter, CustomerListSearch } from "@core/src/features/customers/domain/customer-list-search";
import type { CustomerReadError, PersistenceError } from "@core/src/features/customers/application/settle-customer";

export const customerListPageSize = 20;

/** What a list row carries: the identity and the date of the most recent order. The last delivery and billing are not read for the list. */
export type CustomerListRow = Pick<Customer, "id" | "phone" | "document"> & Readonly<{ name: CustomerName; lastOrderAt: Date | null }>;
export type CustomerListCriteria = Readonly<{ filter: CustomerListFilter; page: number }>;
export type CustomerListAccess = Readonly<{ companyId: string; userId: string }>;
export type CustomerListPage = Readonly<{ items: readonly CustomerListRow[]; page: number; pageSize: 20; total: number; hasCustomers: boolean }>;
export type ListCustomersError = CustomerReadError | Readonly<{ code: "INVALID_CRITERIA"; message: string }>;
export type ListCustomersDeps = Readonly<{
  findPage: (criteria: Readonly<{ search: CustomerListSearch | null; page: number }>, pageSize: 20) => Promise<Result<Readonly<{ items: readonly CustomerListRow[]; total: number }>, CustomerReadError>>;
  hasAnyCustomer: () => Promise<Result<boolean, PersistenceError>>;
}>;

/** The company's named customers, most recent order first, 20 per page. A search that matches nothing is an empty page, never an error. */
export async function listCustomers(criteria: CustomerListCriteria, _access: CustomerListAccess, deps: ListCustomersDeps): Promise<Result<CustomerListPage, ListCustomersError>> {
  if (!Number.isSafeInteger(criteria.page) || criteria.page < 1) return err({ code: "INVALID_CRITERIA", message: "Invalid customer list page" });
  const empty = { items: [], page: criteria.page, pageSize: customerListPageSize, total: 0 } as const;
  if (criteria.filter.kind === "no_match") {
    const any = await deps.hasAnyCustomer();
    return any.success ? ok({ ...empty, hasCustomers: any.data }) : err(any.error);
  }
  const search = criteria.filter.kind === "search" ? criteria.filter.search : null;
  const found = await deps.findPage({ search, page: criteria.page }, customerListPageSize);
  if (!found.success) return err(found.error);
  const page = { items: found.data.items, page: criteria.page, pageSize: customerListPageSize, total: found.data.total } as const;
  if (search === null) return ok({ ...page, hasCustomers: page.total > 0 });
  if (page.items.length > 0) return ok({ ...page, hasCustomers: true });
  const any = await deps.hasAnyCustomer();
  return any.success ? ok({ ...page, hasCustomers: any.data }) : err(any.error);
}
