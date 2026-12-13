import type { TFunction } from "i18next";
import type { OrderBilling } from "@shared/orders-billing";
import type { CustomerDocumentJson, CustomerSummaryJson } from "@shared/contracts/customers";
import { spacedPhone } from "@core/src/features/orders/presentation/spaced-phone";

type Identity = Readonly<{ document: CustomerDocumentJson | null; phone: string | null }>;

/** «DNI 45678912». */
export const documentText = (t: TFunction, document: CustomerDocumentJson): string => t("customers.rowDocument", { type: t(`customers.documentTypes.${document.type}`), number: document.number });

/** What a result row shows under the name, only with what the customer has: «DNI 45678912 · +51 977 909 427». */
export function identityText(t: TFunction, { document, phone }: Identity): string {
  return [document ? documentText(t, document) : null, phone ? spacedPhone(phone) : null].filter((part) => part !== null).join(" · ");
}

/** The accessible name of a result row: «Carla Ríos, DNI 45678912, celular +51 977 909 427». */
export function rowLabel(t: TFunction, customer: CustomerSummaryJson): string {
  return [customer.name, customer.document ? documentText(t, customer.document) : null, customer.phone ? t("customers.rowPhone", { phone: spacedPhone(customer.phone) }) : null]
    .filter((part) => part !== null).join(", ");
}

/** The document of an order's billing data, a RUC included: «RUC 20601234567». */
export const billingText = (t: TFunction, billing: Pick<OrderBilling, "documentType" | "number">): string =>
  t("customers.rowDocument", { type: t(`customers.documentTypes.${billing.documentType}`), number: billing.number });
