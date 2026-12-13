import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { isEmptyCustomer, type Candidates, type Customer, type CustomerDocument, type CustomerId, type CustomerName, type PhoneNumber } from "@core/src/features/customers/domain/customer";
import { decideResolution, outcomeOf, type ResolutionDecision, type ResolutionOutcome } from "@core/src/features/customers/domain/resolution";

/** The identity fields one write changes; a missing key is left as it is. */
export type IdentityChange = Readonly<{ name?: CustomerName; phone?: PhoneNumber; document?: CustomerDocument }>;
export type IdentityField = "name" | "phone" | "document";
export type NewCustomer = Readonly<{ name: CustomerName; phone: PhoneNumber | null; document: CustomerDocument | null }>;

export type CheckoutInput = Readonly<{ current: CustomerId | null; document: CustomerDocument | null; phone: PhoneNumber; name: CustomerName }>;
export type CheckoutWrite =
  | Readonly<{ kind: "insert"; customer: NewCustomer }>
  | Readonly<{ kind: "update"; customerId: CustomerId; change: IdentityChange }>
  | Readonly<{ kind: "none"; customerId: CustomerId }>;
export type CheckoutDecision = Readonly<{ write: CheckoutWrite; outcome: ResolutionOutcome | "kept"; written: readonly IdentityField[]; phoneTaken: boolean }>;

const writtenFields = (change: IdentityChange): IdentityField[] => (["name", "phone", "document"] as const).filter((field) => change[field] !== undefined);
const update = (customerId: CustomerId, change: IdentityChange) => Object.keys(change).length === 0
  ? { kind: "none", customerId } as const : { kind: "update", customerId, change } as const;

/**
 * The checkout's update rule on the customer the order ends up with: the confirmed name; the phone when no other customer has it;
 * the document when the customer has none and no other customer has it. It never moves an order to another customer.
 */
function checkoutChange(customer: Customer, input: CheckoutInput, candidates: Candidates): Readonly<{ change: IdentityChange; phoneTaken: boolean }> {
  const phoneOwned = candidates.byPhone !== null && candidates.byPhone.id !== customer.id;
  const documentFree = candidates.byDocument === null || candidates.byDocument.id === customer.id;
  const writePhone = customer.phone !== input.phone && !phoneOwned;
  const writeDocument = input.document !== null && customer.document === null && documentFree;
  return { phoneTaken: customer.phone !== input.phone && phoneOwned, change: {
    ...customer.name === input.name ? {} : { name: input.name },
    ...writePhone ? { phone: input.phone } : {},
    ...writeDocument && input.document ? { document: input.document } : {},
  } };
}

function resolvedCheckout(decision: ResolutionDecision, input: CheckoutInput, candidates: Candidates): CheckoutDecision {
  if (decision.kind === "create") {
    const customer = { name: decision.name, phone: decision.phone, document: decision.document };
    return { write: { kind: "insert", customer }, outcome: "created", phoneTaken: decision.phone === null,
      written: writtenFields({ name: customer.name, ...customer.phone ? { phone: customer.phone } : {}, ...customer.document ? { document: customer.document } : {} }) };
  }
  if (decision.kind === "fill_empty") {
    const change: IdentityChange = { name: decision.name, ...decision.phone ? { phone: decision.phone } : {}, ...decision.document ? { document: decision.document } : {} };
    return { write: update(decision.customerId, change), outcome: "filled_empty", written: writtenFields(change), phoneTaken: decision.phone === null };
  }
  const matched = [candidates.byDocument, candidates.byPhone].find((customer) => customer?.id === decision.customerId);
  if (!matched) throw new Error("A decision points to a customer that was not loaded");
  const rule = checkoutChange(matched, input, candidates);
  const outcome = outcomeOf(decision);
  return { write: update(decision.customerId, rule.change), outcome, written: writtenFields(rule.change), phoneTaken: rule.phoneTaken };
}

/** Resolves when the order has no customer or only an empty contact customer; otherwise the order keeps its customer. Returns a single write. */
export function decideCheckoutCustomer(input: CheckoutInput, candidates: Candidates): CheckoutDecision {
  const { current } = candidates;
  if (current && !isEmptyCustomer(current)) {
    const rule = checkoutChange(current, input, candidates);
    return { write: update(current.id, rule.change), outcome: "kept", written: writtenFields(rule.change), phoneTaken: rule.phoneTaken };
  }
  return resolvedCheckout(decideResolution({ document: input.document, phone: input.phone, name: input.name }, candidates), input, candidates);
}

export type PhoneConflict = Readonly<{ code: "PHONE_BELONGS_TO_OTHER_CUSTOMER"; message: string; customer: Readonly<{ id: CustomerId; name: CustomerName | null }> }>;

/** What a seller's correction of the customer writes: only the fields that differ, or the owner of the phone when another customer has it. */
export function sellerCorrection(customer: Customer, changed: Readonly<{ name?: CustomerName; phone?: PhoneNumber }>, phoneOwner: Customer | null): Result<IdentityChange, PhoneConflict> {
  const phoneChanged = changed.phone !== undefined && changed.phone !== customer.phone;
  if (phoneChanged && phoneOwner && phoneOwner.id !== customer.id)
    return err({ code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", message: "The phone belongs to another customer", customer: { id: phoneOwner.id, name: phoneOwner.name } });
  return ok({
    ...changed.name !== undefined && changed.name !== customer.name ? { name: changed.name } : {},
    ...phoneChanged && changed.phone !== undefined ? { phone: changed.phone } : {},
  });
}
