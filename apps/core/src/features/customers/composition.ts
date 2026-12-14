import { ok } from "@shared/functional";
import { getCompanyId, joinActiveTransaction } from "@core/src/shared/infrastructure/persistance";
import { correctCustomer as correctCustomerWith, type CorrectCustomerInput } from "@core/src/features/customers/application/correct-customer";
import { settleCheckoutCustomer as settleCheckoutWith, settleTypedCustomer as settleTypedWith, type SettleInput } from "@core/src/features/customers/application/settle-customer";
import { searchCustomers as searchCustomersWith, type SearchCustomersAccess } from "@core/src/features/customers/application/search-customers";
import { readCustomer as readCustomerWith, type ReadCustomerAccess } from "@core/src/features/customers/application/read-customer";
import { findCustomerConflicts as findConflictsWith } from "@core/src/features/customers/application/find-customer-conflicts";
import { listCustomers as listCustomersWith, type CustomerListAccess } from "@core/src/features/customers/application/list-customers";
import * as repository from "@core/src/features/customers/infrastructure/customer-repository";
import type { CustomerDocument, CustomerId, PhoneNumber } from "@core/src/features/customers/domain/customer";

const deps = {
  lockIdentity: repository.lockIdentity, loadCandidates: repository.loadCandidates, insert: repository.insertCustomer, updateIdentity: repository.updateCustomerIdentity,
};

/** The identity capabilities join the caller's transaction (orders'): they take the company's identity lock and make at most one write. None of them logs a business event. */
export const settleCheckoutCustomer = (input: SettleInput) => joinActiveTransaction(getCompanyId(), () => settleCheckoutWith(input, deps));
export const settleTypedCustomer = (input: SettleInput) => joinActiveTransaction(getCompanyId(), () => settleTypedWith(input, deps));
export const correctCustomer = (input: CorrectCustomerInput) => joinActiveTransaction(getCompanyId(), () => correctCustomerWith(input, deps));

/** Company-scoped, by primary key, without a lock: verifies a picked customer and reads its last billing. */
export const findCustomerForOrder = (input: Readonly<{ customerId: CustomerId }>) => repository.findCustomer(input.customerId);

/** Records the order's current home delivery and billing on its customer. It takes no identity lock because it touches no unique field. */
export const rememberOrderDetails = (input: repository.OrderDetails) => repository.rememberOrderDetails(input);

/** The checkout lookup: one exact read on a unique index. A customer without a name counts as not found. */
export async function lookupCustomer(input: Readonly<{ document: CustomerDocument } | { phone: PhoneNumber }>) {
  const found = await repository.findCustomerByIdentity(input);
  return found.success ? ok(found.data?.name ? found.data : null) : found;
}

/** Seller reads. They run in the request's company scope and write nothing. */
export const searchCustomers = (input: Parameters<typeof searchCustomersWith>[0], access: SearchCustomersAccess) =>
  searchCustomersWith(input, access, { search: repository.searchCustomers, hasAnyCustomer: repository.hasAnyCustomer });
export const findCustomerConflicts = (input: Parameters<typeof findConflictsWith>[0]) =>
  findConflictsWith(input, { findByIdentity: repository.findCustomerByIdentity });

/** The «Clientes» list: the company's named customers, a page at a time. Reads only. */
export const listCustomers = (input: Parameters<typeof listCustomersWith>[0], access: CustomerListAccess) =>
  listCustomersWith(input, access, { findPage: repository.findCustomerPage, hasAnyCustomer: repository.hasAnyCustomer });

/** One customer for the seller's detail page: not found for a malformed id, another company's customer and an unnamed one. */
export const readCustomer = (input: Parameters<typeof readCustomerWith>[0], access: ReadCustomerAccess) =>
  readCustomerWith(input, access, { findCustomer: repository.findCustomer });
