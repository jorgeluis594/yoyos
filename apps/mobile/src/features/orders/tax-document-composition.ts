import { request } from "@mobile/composition/auth";
import { createOrderTaxDocumentApi } from "@mobile/features/orders/infrastructure/order-tax-document-api";

export const orderTaxDocuments = createOrderTaxDocumentApi(request);
