import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { OrderBilling } from "@shared/orders-billing";
import type { Candidates, Customer, CustomerDocument, CustomerId, CustomerName, CustomerRef, PhoneNumber } from "@core/src/features/customers/domain/customer";
import { customerRevision, type CustomerRevision } from "@core/src/features/customers/domain/customer-revision";
import { sellerEdit, type CustomerUpdate, type IdentifierRequired, type IdentityField } from "@core/src/features/customers/domain/customer-updates";
import type { CandidateQuery, CustomerReadError, PersistenceError } from "@core/src/features/customers/application/settle-customer";
import type { CustomerNotFound, NamedCustomer, ReadCustomerAccess } from "@core/src/features/customers/application/read-customer";

export type { CustomerRef };
export type EditCustomerInput = Readonly<{
  customerId: CustomerId;
  revision: CustomerRevision;
  /** `undefined` = not changed; `null` = removed (phone or document). The name is never removed. */
  name?: CustomerName;
  phone?: PhoneNumber | null;
  document?: CustomerDocument | null;
}>;
export type EditCustomerError =
  | CustomerReadError
  | CustomerNotFound
  | IdentifierRequired
  | Readonly<{ code: "CUSTOMER_CHANGED"; message: string; current: NamedCustomer; revision: CustomerRevision }>
  | Readonly<{ code: "CUSTOMER_IDENTITY_TAKEN"; message: string; phoneOwner: CustomerRef | null; documentOwner: CustomerRef | null }>;
export type EditCustomerOutput = Readonly<{ customer: NamedCustomer; revision: CustomerRevision; written: readonly IdentityField[]; billingFollowed: boolean }>;

/** What the edit tells the observer after the transaction ended: never names, phones, documents or billing. */
export type EditCustomerEvent =
  | Readonly<{ kind: "edited"; written: readonly IdentityField[]; billingFollowed: boolean; durationMs: number }>
  | Readonly<{ kind: "refused"; errorCode: EditCustomerError["code"]; conflictFields: readonly ("phone" | "document")[] }>
  | Readonly<{ kind: "failed"; stage: "lock" | "load" | "write"; errorCode: EditCustomerError["code"] }>;

export type EditCustomerDeps = Readonly<{
  transaction: <T, E extends AppError>(work: () => Promise<Result<T, E>>) => Promise<Result<T, E>>;
  lockIdentity: (operation: string) => Promise<Result<null, PersistenceError>>;
  loadCandidates: (query: CandidateQuery) => Promise<Result<Candidates, CustomerReadError>>;
  updateCustomer: (id: CustomerId, change: CustomerUpdate, guard: Readonly<{ billingRead: OrderBilling | null }>) => Promise<Result<Customer, CustomerReadError>>;
  report: (event: EditCustomerEvent) => void;
}>;

const identityFields = ["name", "phone", "document"] as const;
const sameBilling = (a: OrderBilling | null, b: OrderBilling | null) => a === null || b === null ? a === b
  : a.documentType === b.documentType && a.number === b.number && a.name === b.name && a.address === b.address;
const named = (customer: Customer) => customer as NamedCustomer;

type Stage = "lock" | "load" | "write";

/**
 * Edits a customer's name, phone and document under the company's identity lock: lock, one candidates read, revision check, one write.
 * Nothing else runs while the lock is held; the observer is told after the transaction ended.
 */
export async function editCustomer(input: EditCustomerInput, _access: ReadCustomerAccess, deps: EditCustomerDeps): Promise<Result<EditCustomerOutput, EditCustomerError>> {
  const started = Date.now();
  if (input.phone === null && input.document === null) {
    const refused = err({ code: "IDENTIFIER_REQUIRED" as const, message: "Phone or document is required" });
    deps.report({ kind: "refused", errorCode: refused.error.code, conflictFields: [] });
    return refused;
  }
  let stage: Stage = "lock";
  const result = await deps.transaction<EditCustomerOutput, EditCustomerError>(async () => {
    const locked = await deps.lockIdentity("edit_customer");
    if (!locked.success) return locked;
    stage = "load";
    const loaded = await deps.loadCandidates({ current: input.customerId, phone: input.phone ?? null, document: input.document ?? null });
    if (!loaded.success) return loaded;
    const { current } = loaded.data;
    if (current === null || current.name === null) return err({ code: "CUSTOMER_NOT_FOUND", message: "Customer not found" });
    const before = named(current);
    const currentRevision = customerRevision(before);
    if (currentRevision !== input.revision) return err({ code: "CUSTOMER_CHANGED", message: "The customer changed", current: before, revision: currentRevision });
    const update = sellerEdit(before, { ...input.name === undefined ? {} : { name: input.name }, ...input.phone === undefined ? {} : { phone: input.phone },
      ...input.document === undefined ? {} : { document: input.document } }, loaded.data);
    if (!update.success) return update;
    const written = identityFields.filter((field) => update.data[field] !== undefined);
    if (Object.keys(update.data).length === 0) return ok({ customer: before, revision: currentRevision, written, billingFollowed: false });
    stage = "write";
    const saved = await deps.updateCustomer(input.customerId, update.data, { billingRead: before.lastBilling });
    if (!saved.success) return saved;
    const after = named(saved.data);
    const billingFollowed = update.data.lastBilling !== undefined && sameBilling(after.lastBilling, update.data.lastBilling);
    return ok({ customer: after, revision: customerRevision(after), written, billingFollowed });
  });
  if (result.success) {
    if (result.data.written.length > 0) deps.report({ kind: "edited", written: result.data.written, billingFollowed: result.data.billingFollowed, durationMs: Date.now() - started });
  } else if (result.error.code === "PERSISTENCE_UNAVAILABLE" || result.error.code === "INVALID_STORED_DATA") {
    deps.report({ kind: "failed", stage, errorCode: result.error.code });
  } else {
    const { error } = result;
    deps.report({ kind: "refused", errorCode: error.code, conflictFields: error.code === "CUSTOMER_IDENTITY_TAKEN"
      ? [...error.phoneOwner ? ["phone" as const] : [], ...error.documentOwner ? ["document" as const] : []] : [] });
  }
  return result;
}
