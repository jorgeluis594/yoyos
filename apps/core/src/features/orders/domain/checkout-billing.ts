import type { OrderBilling } from "@shared/orders-billing";
import type { BuyerName } from "@core/src/features/orders/domain/checkout";
import type { CheckoutInvoice } from "@core/src/features/orders/domain/order-customer";
import type { CustomerDocument } from "@core/src/features/customers/domain/customer";

/** The customer's last fiscal address, only when its last billing is the same tax identifier: never another company's address. */
const lastFiscalAddressFor = (taxId: string, last: OrderBilling | null): string | null =>
  last?.documentType === "tax_id" && last.number === taxId ? last.address : null;

/**
 * The billing data an order has once the buyer confirms its checkout.
 * On a checkout that never asked for a factura, a tax identifier the seller set stays as it is.
 * With a factura: that tax identifier, razón social and fiscal address (or the customer's last one for the same tax identifier).
 * Else with a personal document: that document with the buyer's name and no address.
 * Else the seller's billing, except a tax identifier: the buyer unchecked the factura.
 */
export function decideCheckoutBilling(input: Readonly<{
  invoice: CheckoutInvoice | null; document: CustomerDocument | null; buyerName: BuyerName;
  sellerBilling: OrderBilling | null; customerLastBilling: OrderBilling | null;
  invoiceNotAsked?: boolean;
}>): OrderBilling | null {
  const { invoice, document } = input;
  if (input.invoiceNotAsked && input.sellerBilling?.documentType === "tax_id") return input.sellerBilling;
  if (invoice) return { documentType: "tax_id", number: invoice.taxId, name: invoice.name, address: invoice.address ?? lastFiscalAddressFor(invoice.taxId, input.customerLastBilling) };
  if (document) return { documentType: document.type, number: document.number, name: input.buyerName, address: null };
  return input.sellerBilling?.documentType === "tax_id" ? null : input.sellerBilling;
}
