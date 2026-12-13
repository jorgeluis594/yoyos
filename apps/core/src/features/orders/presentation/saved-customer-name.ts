import type { TFunction } from "i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";

/** Who bought a saved order, for its header and «Cliente»: the name when there is one, else the WhatsApp chat's customer or «Público general». */
export function savedCustomerName(order: Pick<OrderAggregateResponse, "buyer" | "source">, t: TFunction): string {
  const name = order.buyer?.name?.trim();
  if (name) return name;
  return t(order.source === "whatsapp" ? "orderSaved.header.whatsappCustomer" : "orderSaved.header.generalPublic");
}
