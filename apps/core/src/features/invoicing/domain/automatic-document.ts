import { err, ok } from "@shared/functional";
import type { Money } from "@shared/money";
import type { OrderBilling } from "@shared/orders-billing";
import type { Result } from "@shared/result";
import { billingBuyerOf } from "@core/src/features/invoicing/domain/billing-buyer";
import type { InvoicingCountryRules } from "@core/src/features/invoicing/domain/invoicing-country-rules";
import type { TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";

/** `buyer` is what `parseTaxBuyer` of the country takes: the same texts the issue dialog sends. */
export type AutomaticDocument = Readonly<{ kind: TaxDocumentKind; buyer: unknown }>;
/** Why no document goes out by itself. */
export type NoAutomaticDocument = Readonly<{ code: "buyer_document_missing" | "business_data_missing"; message: string }>;
export type AutomaticDocumentFacts = Readonly<{ billing: OrderBilling | null; invoiceRequested: boolean; total: Money }>;

/** The document the order asks for, whether or not it can be issued. */
export const requestedKind = ({ billing, invoiceRequested }: Pick<AutomaticDocumentFacts, "billing" | "invoiceRequested">): TaxDocumentKind =>
  billing?.documentType === "tax_id" || invoiceRequested ? "business" : "consumer";

const none = (code: NoAutomaticDocument["code"]) => err<NoAutomaticDocument>({ code, message: "No document goes out by itself" });

/** Which document goes out without anyone choosing, or why none does. A business document asked for never becomes a consumer one. */
export function documentFor(facts: AutomaticDocumentFacts, rules: Pick<InvoicingCountryRules, "parseTaxBuyer" | "buyerRequiredAbove">): Result<AutomaticDocument, NoAutomaticDocument> {
  const { billing, total } = facts;
  if (requestedKind(facts) === "business") {
    const business = billingBuyerOf(billing, "business");
    if (business?.kind !== "business") return none("business_data_missing");
    const buyer = { taxId: business.taxId, legalName: business.legalName, address: business.address ?? "" };
    return rules.parseTaxBuyer("business", total, buyer).success ? ok({ kind: "business", buyer }) : none("business_data_missing");
  }
  const person = billingBuyerOf(billing, "consumer");
  if (person?.kind === "person") return ok({ kind: "consumer", buyer: { documentType: person.document.type, documentNumber: person.document.number, name: person.name } });
  return total.amount <= rules.buyerRequiredAbove.amount ? ok({ kind: "consumer", buyer: {} }) : none("buyer_document_missing");
}
