import type { Candidates, CustomerDocument, CustomerId, CustomerName, PhoneNumber } from "@core/src/features/customers/domain/customer";
import { isEmptyCustomer } from "@core/src/features/customers/domain/customer";

export type ResolutionOutcome = "matched_document" | "matched_phone" | "document_added" | "created" | "filled_empty";
export type ResolutionInput = Readonly<{ document: CustomerDocument | null; phone: PhoneNumber; name: CustomerName }>;
export type ResolutionDecision =
  | Readonly<{ kind: "use"; customerId: CustomerId; outcome: "matched_document" | "matched_phone" }>
  | Readonly<{ kind: "add_document"; customerId: CustomerId; document: CustomerDocument }>
  | Readonly<{ kind: "fill_empty"; customerId: CustomerId; name: CustomerName; phone: PhoneNumber | null; document: CustomerDocument | null }>
  | Readonly<{ kind: "create"; name: CustomerName; phone: PhoneNumber | null; document: CustomerDocument | null }>;

/** The outcome a decision reports. */
export function outcomeOf(decision: ResolutionDecision): ResolutionOutcome {
  switch (decision.kind) {
    case "use": return decision.outcome;
    case "add_document": return "document_added";
    case "fill_empty": return "filled_empty";
    case "create": return "created";
  }
}

/**
 * Which customer an order's buyer is. Customers are never merged:
 * 1. the customer that owns the document;
 * 2. with a document, a phone-only customer without document, which takes it;
 * 3. with a document and a phone owned by a customer with another document, a new customer without the phone;
 * 4. without a document, the customer that owns the phone;
 * 5. otherwise the order's empty contact customer is filled, or a new customer is created, with the document and the phone.
 */
export function decideResolution(input: ResolutionInput, candidates: Candidates): ResolutionDecision {
  const { document, phone, name } = input;
  const { current, byPhone, byDocument } = candidates;
  if (byDocument) return { kind: "use", customerId: byDocument.id, outcome: "matched_document" };
  if (document && byPhone && byPhone.document === null) return { kind: "add_document", customerId: byPhone.id, document };
  if (!document && byPhone) return { kind: "use", customerId: byPhone.id, outcome: "matched_phone" };
  const takenPhone = document !== null && byPhone !== null;
  const fields = { name, phone: takenPhone ? null : phone, document };
  return current && isEmptyCustomer(current) ? { kind: "fill_empty", customerId: current.id, ...fields } : { kind: "create", ...fields };
}
