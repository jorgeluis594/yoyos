import type { TFunction } from "i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { orderBuyerLabel } from "@shared/order-buyer-label";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";

type SavedBuyer = Pick<OrderAggregateResponse, "buyer" | "buyerContact" | "source">;

function withoutBuyer(order: SavedBuyer, t: TFunction): string {
  return t(order.source === "whatsapp" ? "orderSaved.header.whatsappCustomer" : "orderSaved.header.generalPublic");
}

/** Who bought a saved order, for its header: the buyer's name, phone, the chat contact's number or username, else the WhatsApp chat's customer or «Público general». */
export function savedCustomerName(order: SavedBuyer, t: TFunction): string {
  const label = orderBuyerLabel(order.buyer, order.buyerContact);
  if (label.kind === "name") return label.name;
  if (label.kind === "phone") return spacedPhone(label.phone);
  if (label.kind === "username") return `@${label.username}`;
  return withoutBuyer(order, t);
}

/** The name line of the «Cliente» card: a buyer that only has a phone shows it once, on the card's phone line, so the name falls back. */
export function savedCustomerCardName(order: SavedBuyer, t: TFunction): string {
  const label = orderBuyerLabel(order.buyer, order.buyerContact);
  const buyerPhone = order.buyer?.phone?.trim();
  return label.kind === "phone" && label.phone === buyerPhone ? withoutBuyer(order, t) : savedCustomerName(order, t);
}
