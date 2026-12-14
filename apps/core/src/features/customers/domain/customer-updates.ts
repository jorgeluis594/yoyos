import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { OrderBilling } from "@shared/orders-billing";
import { isEmptyCustomer, type Candidates, type Customer, type CustomerDocument, type CustomerId, type CustomerName, type CustomerRef, type PhoneNumber } from "@core/src/features/customers/domain/customer";
import { decideResolution, outcomeOf, type ResolutionDecision, type ResolutionOutcome } from "@core/src/features/customers/domain/resolution";

/** The identity fields one write changes; a missing key is left as it is, and `null` removes the phone or the document (the name is never removed). */
export type IdentityChange = Readonly<{ name?: CustomerName; phone?: PhoneNumber | null; document?: CustomerDocument | null }>;
/** One bounded write: the identity change and, when the seller's edit moves it, the customer's last billing data (`null` removes it). */
export type CustomerUpdate = IdentityChange & Readonly<{ lastBilling?: OrderBilling | null }>;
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

type NamedCustomer = Customer & Readonly<{ name: CustomerName }>;
export type IdentifierRequired = Readonly<{ code: "IDENTIFIER_REQUIRED"; message: string }>;
export type CustomerIdentityTaken = Readonly<{ code: "CUSTOMER_IDENTITY_TAKEN"; message: string; phoneOwner: CustomerRef | null; documentOwner: CustomerRef | null }>;

const sameDocument = (a: CustomerDocument | null, b: CustomerDocument | null) => a === null || b === null ? a === b : a.type === b.type && a.number === b.number;
const refOf = (owner: Customer | null, customerId: CustomerId): CustomerRef | null => owner && owner.id !== customerId ? { id: owner.id, name: (owner.name ?? "") as CustomerName } : null;

/**
 * The customer's last billing after an edit, or undefined when it stays as it is. It follows only a boleta made with the customer's own document
 * (same type and number before the edit): a changed document replaces its document, a changed name replaces its name only when it was the customer's,
 * emptying the document removes it. The fiscal address stays.
 */
export function followingBilling(before: NamedCustomer, change: IdentityChange): OrderBilling | null | undefined {
  const billing = before.lastBilling;
  const own = before.document;
  if (billing === null || own === null || billing.documentType !== own.type || billing.number !== own.number) return undefined;
  if (change.document === null) return null;
  const next: OrderBilling = {
    ...billing,
    ...change.document ? { documentType: change.document.type, number: change.document.number } : {},
    ...change.name !== undefined && billing.name === before.name ? { name: change.name } : {},
  };
  return next.documentType === billing.documentType && next.number === billing.number && next.name === billing.name ? undefined : next;
}

/** The section's edit: only the fields that differ; refuses a result without phone and document, and a phone or document another customer owns. */
export function sellerEdit(customer: NamedCustomer, edit: Readonly<{ name?: CustomerName; phone?: PhoneNumber | null; document?: CustomerDocument | null }>, candidates: Candidates):
  Result<CustomerUpdate, IdentifierRequired | CustomerIdentityTaken> {
  const phoneChanged = edit.phone !== undefined && edit.phone !== customer.phone;
  const documentChanged = edit.document !== undefined && !sameDocument(edit.document, customer.document);
  const change: IdentityChange = {
    ...edit.name !== undefined && edit.name !== customer.name ? { name: edit.name } : {},
    ...phoneChanged ? { phone: edit.phone } : {},
    ...documentChanged ? { document: edit.document } : {},
  };
  const resultingPhone = phoneChanged ? edit.phone : customer.phone;
  const resultingDocument = documentChanged ? edit.document : customer.document;
  if (!resultingPhone && !resultingDocument) return err({ code: "IDENTIFIER_REQUIRED", message: "Phone or document is required" });
  const phoneOwner = phoneChanged && edit.phone ? refOf(candidates.byPhone, customer.id) : null;
  const documentOwner = documentChanged && edit.document ? refOf(candidates.byDocument, customer.id) : null;
  if (phoneOwner || documentOwner) return err({ code: "CUSTOMER_IDENTITY_TAKEN", message: "The phone or document belongs to another customer", phoneOwner, documentOwner });
  const lastBilling = followingBilling(customer, change);
  return ok(lastBilling === undefined ? change : { ...change, lastBilling });
}
