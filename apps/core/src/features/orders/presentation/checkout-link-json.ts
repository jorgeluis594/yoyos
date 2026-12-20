import type { CheckoutLinkState } from "@core/src/features/orders/application/checkout-url";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import { chatSendUrl } from "@core/src/features/orders/presentation/chat-send-link";
import { orderSendMessage } from "@core/src/features/orders/presentation/order-send-message-texts";

/** Fills the ready link's send address with the contact's number (never the buyer data's phone). Without a number, or without a ready link, nothing changes. */
export function withSendUrl(state: CheckoutLinkState, order: Pick<OrderAggregate, "number" | "buyerContact">, company: Readonly<{ name: string; language: BuyerLanguage }>): CheckoutLinkState {
  const phone = order.buyerContact?.phone;
  if (state.kind !== "ready" || !phone) return state;
  return { ...state, sendUrl: chatSendUrl(phone, orderSendMessage(company.language, { number: order.number, store: company.name, link: state.url })) };
}
