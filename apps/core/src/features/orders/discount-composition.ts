import { discountCapabilities } from "@core/src/features/discounts/reads-composition";
import type { CompanyId, OrderDiscountError, OrderId, UserId } from "@core/src/features/orders/domain/order";
import { log } from "@core/src/shared/infrastructure/logger";

/**
 * The reads of discounts and the log callbacks of their refusals, spread in the wiring of every order use case; each takes from it
 * what its dependencies type asks for. Nothing here logs amounts, percentages, names or reasons.
 */
export const orderDiscountDependencies = {
  activePromotions: discountCapabilities.activePromotions,
  activeFreeDeliveries: discountCapabilities.activeFreeDeliveries,
  sellerDiscountCap: discountCapabilities.sellerDiscountCap,
  reportDiscountRefused: (event: Readonly<{ companyId: CompanyId; userId: UserId; orderId: OrderId; error: OrderDiscountError }>) =>
    log.info({ event: "order_discount_refused", companyId: event.companyId, userId: event.userId, orderId: event.orderId, errorCode: event.error.code,
      cause: event.error.code === "SELLER_DISCOUNT_LIMIT" ? event.error.cause : null }, "order_discount_refused"),
  reportFreeDeliveryLossRefused: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; reason: "minimum" | "option" | "at_destination" }>) =>
    log.info({ event: "free_delivery_loss_refused", companyId: event.companyId, orderId: event.orderId, reason: event.reason }, "free_delivery_loss_refused"),
  reportChatDiscountsRemoved: (event: Readonly<{ companyId: CompanyId; orderId: OrderId; messageId: string; orderDiscount: boolean; lineCount: number }>) =>
    log.info({ event: "chat_discounts_removed", companyId: event.companyId, orderId: event.orderId, messageId: event.messageId,
      orderDiscount: event.orderDiscount, lineCount: event.lineCount }, "chat_discounts_removed"),
};
