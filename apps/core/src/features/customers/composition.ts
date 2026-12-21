import { ok } from "@shared/functional";
import { err } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { isPersistenceFailure } from "@core/src/shared/infrastructure/persistence-error";
import { getCompanyId, joinActiveTransaction, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import { correctCustomer as correctCustomerWith, type CorrectCustomerInput } from "@core/src/features/customers/application/correct-customer";
import { settleCheckoutCustomer as settleCheckoutWith, settleTypedCustomer as settleTypedWith, type SettleInput } from "@core/src/features/customers/application/settle-customer";
import { searchCustomers as searchCustomersWith, type SearchCustomersAccess } from "@core/src/features/customers/application/search-customers";
import { readCustomer as readCustomerWith, type ReadCustomerAccess } from "@core/src/features/customers/application/read-customer";
import { editCustomer as editCustomerWith, type EditCustomerEvent, type EditCustomerInput } from "@core/src/features/customers/application/edit-customer";
import { findCustomerConflicts as findConflictsWith } from "@core/src/features/customers/application/find-customer-conflicts";
import { listCustomers as listCustomersWith, type CustomerListAccess } from "@core/src/features/customers/application/list-customers";
import * as repository from "@core/src/features/customers/infrastructure/customer-repository";
import type { IdentityChange } from "@core/src/features/customers/domain/customer-updates";
import type { CustomerDocument, CustomerId, FavoritePaymentMethodId, PhoneNumber } from "@core/src/features/customers/domain/customer";

const deps = {
  lockIdentity: repository.lockIdentity, loadCandidates: repository.loadCandidates, insert: repository.insertCustomer, updateIdentity: (id: CustomerId, change: IdentityChange) => repository.updateCustomer(id, change),
};

/** The identity capabilities join the caller's transaction (orders'): they take the company's identity lock and make at most one write. None of them logs a business event. */
export const settleCheckoutCustomer = (input: SettleInput) => joinActiveTransaction(getCompanyId(), () => settleCheckoutWith(input, deps));
export const settleTypedCustomer = (input: SettleInput) => joinActiveTransaction(getCompanyId(), () => settleTypedWith(input, deps));
export const correctCustomer = (input: CorrectCustomerInput) => joinActiveTransaction(getCompanyId(), () => correctCustomerWith(input, deps));

/** Company-scoped, by primary key, without a lock: verifies a picked customer and reads its last billing. */
export const findCustomerForOrder = (input: Readonly<{ customerId: CustomerId }>) => repository.findCustomer(input.customerId);

/** Records the order's current home delivery and billing on its customer. It takes no identity lock because it touches no unique field. */
export const rememberOrderDetails = (input: repository.OrderDetails) => repository.rememberOrderDetails(input);

/** The seller's «Pago favorito» of a customer, joined to the caller's transaction (the orders edit). */
export const setFavoritePaymentMethod = (input: Readonly<{ customerId: CustomerId; paymentMethodId: FavoritePaymentMethodId | null }>) =>
  repository.setFavoritePaymentMethod(input.customerId, input.paymentMethodId);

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

/** The seller's edit of a customer. It opens its own transaction (it never runs inside another) and logs once the transaction ended. */
export async function editCustomer(input: EditCustomerInput, access: CustomerListAccess) {
  const base = { companyId: access.companyId, userId: access.userId, customerId: input.customerId };
  const report = (event: EditCustomerEvent) => {
    if (event.kind === "edited") log.info({ event: "customer_edited", ...base, written: event.written, billingFollowed: event.billingFollowed, durationMs: event.durationMs }, "customer_edited");
    else if (event.kind === "refused") log.warn({ event: "customer_edit_refused", ...base, errorCode: event.errorCode, conflictFields: event.conflictFields }, "customer_edit_refused");
    else log.error({ event: "customer_edit_failed", ...base, stage: event.stage, errorCode: event.errorCode }, "customer_edit_failed");
  };
  const transaction = async <T, E extends AppError>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> => withinTransaction(work);
  try {
    return await editCustomerWith(input, access, { transaction, lockIdentity: repository.lockIdentity, loadCandidates: repository.loadCandidates, updateCustomer: repository.updateCustomer, report });
  } catch (cause) {
    if (!isPersistenceFailure(cause)) throw cause;
    report({ kind: "failed", stage: "write", errorCode: "PERSISTENCE_UNAVAILABLE" });
    return err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "Unable to edit customer" });
  }
}

/** Capability for contacts: current names by customer id (a nameless customer is null, a missing one is absent). */
export const findCustomerNames = (ids: readonly CustomerId[]) => repository.findCustomerNames(ids);
