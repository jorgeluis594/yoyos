import type { Response } from "express";
import { orderDiscountErrorSchema } from "@shared/contracts/order-discounts";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import type { OrderDiscountError } from "@core/src/features/orders/domain/order";

/**
 * The HTTP answer of each discount error. An installed app (no discounts header) does not know the codes of an edit refused for its
 * discounts: it gets `INVALID_INPUT`, so it shows its general error at once, neither retrying nor blaming the connection.
 */
export function sendOrderDiscountError(response: Response, error: OrderDiscountError, readsDiscounts: boolean): void {
  if (!readsDiscounts && (error.code === "DISCOUNTS_COVER_PRODUCTS" || error.code === "SELLER_DISCOUNT_LIMIT")) {
    apiError(response, 400, "INVALID_INPUT", "Invalid order input");
    return;
  }
  const status = error.code === "INVALID_DISCOUNT" ? 422 : 409;
  const { message, ...details } = error;
  response.status(status).json(orderDiscountErrorSchema.parse({ ...details, error: message }));
}
