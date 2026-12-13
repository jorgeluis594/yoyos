import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Customer, CustomerName, CustomerSearchQuery } from "@core/src/features/customers/domain/customer";
import type { CustomerReadError, PersistenceError } from "@core/src/features/customers/application/settle-customer";

export const customerSearchLimit = 20;

export type CustomerSummary = Customer & Readonly<{ name: CustomerName }>;
export type SearchCustomersAccess = Readonly<{ companyId: string; dialCode: string }>;
export type SearchCustomersDeps = Readonly<{
  search: (q: CustomerSearchQuery, dialCode: string, limit: number) => Promise<Result<CustomerSummary[], CustomerReadError>>;
  hasAnyCustomer: () => Promise<Result<boolean, PersistenceError>>;
}>;
export type SearchCustomersOutput = Readonly<{ customers: CustomerSummary[]; truncated: boolean; hasCustomers: boolean }>;

/** Seller search by document or phone prefix: at most 20 customers, one more is read to know whether the list was cut. */
export async function searchCustomers(input: Readonly<{ q: CustomerSearchQuery }>, access: SearchCustomersAccess, deps: SearchCustomersDeps):
  Promise<Result<SearchCustomersOutput, CustomerReadError>> {
  const found = await deps.search(input.q, access.dialCode, customerSearchLimit + 1);
  if (!found.success) return found;
  const customers = found.data.slice(0, customerSearchLimit);
  if (customers.length > 0) return ok({ customers, truncated: found.data.length > customerSearchLimit, hasCustomers: true });
  const any = await deps.hasAnyCustomer();
  return any.success ? ok({ customers, truncated: false, hasCustomers: any.data }) : err(any.error);
}
