import { orderTaxDocumentSchema, type OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import type { OrderTaxDocument } from "@core/src/features/invoicing/application/read-order-tax-document";

export function toOrderTaxDocumentJson(found: OrderTaxDocument): OrderTaxDocumentJson {
  return orderTaxDocumentSchema.parse({ version: 1, ...found, send: found.send && { ...found.send, at: found.send.at?.toISOString() ?? null } });
}
