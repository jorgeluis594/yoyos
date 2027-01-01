import type { OrderBilling } from "@shared/orders-billing";
import type { TaxDocumentKind } from "@core/src/features/invoicing/domain/sale-document";

export type BillingBuyer =
  | Readonly<{ kind: "business"; taxId: string; legalName: string; address: string | null }>
  | Readonly<{ kind: "person"; document: Readonly<{ type: "national_id" | "foreign_id" | "passport"; number: string }>; name: string }>;

/** The order's billing data as the buyer of a document: a consumer document takes a person's identity document; a business document takes a tax identifier. The other kind gives none. */
export function billingBuyerOf(billing: OrderBilling | null | undefined, kind: TaxDocumentKind): BillingBuyer | null {
  if (!billing) return null;
  if (kind === "business") return billing.documentType === "tax_id" ? { kind: "business", taxId: billing.number, legalName: billing.name, address: billing.address } : null;
  return billing.documentType === "tax_id" ? null : { kind: "person", document: { type: billing.documentType, number: billing.number }, name: billing.name };
}
