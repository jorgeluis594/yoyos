import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Candidates, Customer, CustomerDocument, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import { decideResolution, outcomeOf, type ResolutionOutcome } from "@core/src/features/customers/domain/resolution";
import { decideCheckoutCustomer, type IdentityChange, type IdentityField, type NewCustomer } from "@core/src/features/customers/domain/customer-updates";

export type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
export type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
export type CustomerReadError = PersistenceError | InvalidStoredData;
export type CandidateQuery = Readonly<{ current: CustomerId | null; phone: PhoneNumber | null; document: CustomerDocument | null }>;

/** What the identity capabilities need of the repository. They run inside the caller's transaction. */
export type SettleDeps = Readonly<{
  lockIdentity: (operation: string) => Promise<Result<null, PersistenceError>>;
  loadCandidates: (query: CandidateQuery) => Promise<Result<Candidates, CustomerReadError>>;
  insert: (customer: NewCustomer) => Promise<Result<Customer, CustomerReadError>>;
  updateIdentity: (id: CustomerId, change: IdentityChange) => Promise<Result<Customer, CustomerReadError>>;
}>;
export type SettleError = CustomerReadError;
export type SettleInput = Readonly<{ current: CustomerId | null; document: CustomerDocument | null; phone: PhoneNumber; name: CustomerName }>;
export type SettleCheckoutResult = Readonly<{ customer: Customer; outcome: ResolutionOutcome | "kept"; written: readonly IdentityField[]; phoneTaken: boolean }>;
export type SettleTypedResult = Readonly<{ customer: Customer; outcome: ResolutionOutcome }>;

async function loaded(deps: SettleDeps, operation: string, input: SettleInput): Promise<Result<Candidates, SettleError>> {
  const locked = await deps.lockIdentity(operation);
  if (!locked.success) return locked;
  return deps.loadCandidates({ current: input.current, phone: input.phone, document: input.document });
}

const knownCustomer = (candidates: Candidates, id: CustomerId): Customer => {
  const found = [candidates.current, candidates.byDocument, candidates.byPhone].find((customer) => customer?.id === id);
  if (!found) throw new Error("A decision points to a customer that was not loaded");
  return found;
};

/** The checkout's customer: resolved when the order has none or only an empty contact customer, otherwise kept and refreshed (name, free phone, free document). */
export async function settleCheckoutCustomer(input: SettleInput, deps: SettleDeps): Promise<Result<SettleCheckoutResult, SettleError>> {
  const candidates = await loaded(deps, "settle_checkout_customer", input);
  if (!candidates.success) return candidates;
  const decision = decideCheckoutCustomer(input, candidates.data);
  const { write } = decision;
  const saved = write.kind === "insert" ? await deps.insert(write.customer)
    : write.kind === "update" ? await deps.updateIdentity(write.customerId, write.change)
      : ok(knownCustomer(candidates.data, write.customerId));
  return saved.success ? ok({ customer: saved.data, outcome: decision.outcome, written: decision.written, phoneTaken: decision.phoneTaken }) : err(saved.error);
}

/** The customer of a typed buyer: a match writes nothing, except the document a phone-only customer takes. */
export async function settleTypedCustomer(input: SettleInput, deps: SettleDeps): Promise<Result<SettleTypedResult, SettleError>> {
  const candidates = await loaded(deps, "settle_typed_customer", input);
  if (!candidates.success) return candidates;
  const decision = decideResolution({ document: input.document, phone: input.phone, name: input.name }, candidates.data);
  const saved = decision.kind === "use" ? ok(knownCustomer(candidates.data, decision.customerId))
    : decision.kind === "add_document" ? await deps.updateIdentity(decision.customerId, { document: decision.document })
      : decision.kind === "fill_empty" ? await deps.updateIdentity(decision.customerId, { name: decision.name, ...decision.phone ? { phone: decision.phone } : {}, ...decision.document ? { document: decision.document } : {} })
        : await deps.insert({ name: decision.name, phone: decision.phone, document: decision.document });
  return saved.success ? ok({ customer: saved.data, outcome: outcomeOf(decision) }) : err(saved.error);
}
