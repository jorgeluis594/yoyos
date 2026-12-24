import type { Response } from "express";
import { orderApiErrorSchema } from "@shared/contracts/orders";
import type { Money } from "@shared/money";
import { apiError } from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";

export function operationError(response: Response, error: { code: string; variantId?: string; item?: number; currentPrice?: Money; balanceDue?: Money }) {
  const issues = error.variantId || error.item !== undefined ? [{ field: "items", reason: error.code,
    ...(error.variantId ? { variantId: error.variantId } : {}), ...(error.item !== undefined ? { index: error.item } : {}) }] : undefined;
  switch (error.code) {
    case "INVALID_ORDER": return apiError(response, 422, "INVALID_ORDER", "Invalid order", issues);
    case "CURRENCY_MISMATCH": return apiError(response, 422, "CURRENCY_MISMATCH", "Currency mismatch", issues);
    case "VARIANT_NOT_FOUND": return apiError(response, 404, "VARIANT_NOT_FOUND", "Variant not found", issues);
    case "CUSTOMER_NOT_FOUND": return apiError(response, 422, "CUSTOMER_NOT_FOUND", "Customer not found");
    case "PAYMENT_METHOD_NOT_FOUND": return apiError(response, 422, "PAYMENT_METHOD_NOT_FOUND", "Payment method not found");
    case "INSUFFICIENT_STOCK": return apiError(response, 409, "INSUFFICIENT_STOCK", "Insufficient stock", issues);
    case "ORDER_ALREADY_EXISTS": return apiError(response, 409, "ORDER_ALREADY_EXISTS", "Order already exists");
    case "ORDER_NOT_FOUND": return apiError(response, 404, "ORDER_NOT_FOUND", "Order not found");
    case "INVALID_PAYMENT": return apiError(response, 422, "INVALID_PAYMENT", "Invalid payment");
    case "PAYMENT_CONFLICT": return apiError(response, 409, "PAYMENT_CONFLICT", "Payment ID conflict");
    case "PAYMENT_NOT_FOUND": return apiError(response, 404, "PAYMENT_NOT_FOUND", "Payment not found");
    case "WALLET_PAYMENT_UNAVAILABLE": return apiError(response, 409, "WALLET_PAYMENT_UNAVAILABLE", "The read payment is used or expired");
    case "RECEIPT_NOT_FOUND": return apiError(response, 422, "RECEIPT_NOT_FOUND", "Receipt not found");
    case "INVALID_TRANSITION": return apiError(response, 409, "INVALID_TRANSITION", "Invalid order transition");
    case "DELIVERY_LOCKED": return apiError(response, 409, "DELIVERY_LOCKED", "Delivery is locked");
    case "PAYMENT_REQUIRED": return apiError(response, 409, "PAYMENT_REQUIRED", "Payment is required");
    case "STOCK_NOT_DEDUCTED": return apiError(response, 409, "STOCK_NOT_DEDUCTED", "Stock is not deducted");
    case "ORDER_CANCELLED": return apiError(response, 409, "ORDER_CANCELLED", "Order is cancelled");
    case "DELIVERY_UNAVAILABLE": return apiError(response, 422, "DELIVERY_UNAVAILABLE", "Delivery is unavailable");
    case "DELIVERY_METHOD_DISABLED": return apiError(response, 422, "DELIVERY_METHOD_DISABLED", "Delivery method is disabled");
    case "RATE_UNAVAILABLE": return apiError(response, 422, "RATE_UNAVAILABLE", "Selected delivery rate is unavailable");
    case "INVALID_DISTRICT": return apiError(response, 422, "INVALID_DISTRICT", "Select a valid district");
    case "INVALID_DELIVERY_RATE": return apiError(response, 422, "INVALID_DELIVERY_RATE", "Invalid delivery rate");
    case "TOTAL_CHANGED": return response.status(409).json(orderApiErrorSchema.parse({ code: "TOTAL_CHANGED", error: "Review delivery price", currentPrice: error.currentPrice }));
    case "PAYMENT_EXCEEDS_BALANCE": return response.status(409).json(orderApiErrorSchema.parse({ code: "PAYMENT_EXCEEDS_BALANCE", error: "Payment exceeds the pending balance", balanceDue: error.balanceDue }));
    case "SERVICE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    case "INTERNAL_ERROR": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    case "INVALID_STORED_DATA": return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
    case "PERSISTENCE_UNAVAILABLE": return apiError(response, 503, "SERVICE_UNAVAILABLE", "Service unavailable");
    default:
      log.error({ event: "unexpected_order_error", err: error }, "unexpected_order_error");
      return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
  }
}

export function unexpected(response: Response, error: unknown, context?: Readonly<{ operation: string; orderId: string; userId: string }>) {
  log.error({ event: "order_api_operation_failed", ...(context ? { operation: context.operation, orderId: context.orderId, userId: context.userId } : {}), err: error }, "order_api_operation_failed");
  return apiError(response, 500, "INTERNAL_ERROR", "Internal error");
}
