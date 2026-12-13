import { useTranslation } from "react-i18next";
import type { OrderBilling } from "@shared/orders-billing";
import { formatPhone, type CustomerDocument } from "@mobile/features/customers/domain/customer";

/** How a customer's document, phone and last billing read, in the seller's language. */
export function useCustomerLabels() {
  const { t } = useTranslation();
  const document = (value: CustomerDocument) => t("customerSheet.documentIdentifier", { type: t(`customerSheet.documentTypes.${value.type}`), number: value.number });
  return {
    document,
    /** The second line of a customer: only what it has. */
    identifiers: (customer: Readonly<{ phone: string | null; document: CustomerDocument | null }>) =>
      [customer.document ? document(customer.document) : null, customer.phone ? formatPhone(customer.phone) : null].filter(Boolean).join(" · "),
    /** The accessible name of a result: «Carla Ríos, DNI 45678912, celular +51 977 909 427». */
    row: (customer: Readonly<{ name: string; phone: string | null; document: CustomerDocument | null }>) => t("customerSheet.rowLabel", { name: customer.name,
      identifiers: [customer.document ? document(customer.document) : null, customer.phone ? t("customerSheet.phoneIdentifier", { phone: formatPhone(customer.phone) }) : null].filter(Boolean).join(", ") }),
    billing: (billing: OrderBilling) => t("customerSheet.billing", { name: billing.name,
      document: t("customerSheet.documentIdentifier", { type: t(`customerSheet.billingTypes.${billing.documentType}`), number: billing.number }) }),
  };
}
