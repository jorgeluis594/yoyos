import { orderTaxDocumentSchema, type OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
export type OrderTaxDocumentError = Readonly<{ code: "UNAVAILABLE" | "INVALID_RESPONSE"; message: string }>;

/** What Yoyos did by itself about an order's document, and the record that its link was handed over. */
export function createOrderTaxDocumentApi(request: Request) {
  const path = (orderId: string) => `/api/orders/${encodeURIComponent(orderId)}/tax-document`;
  return {
    read: async (orderId: string): Promise<Result<OrderTaxDocumentJson, OrderTaxDocumentError>> => {
      const response = await request(path(orderId));
      if (!response.success) return err({ code: "UNAVAILABLE", message: response.error.message });
      const parsed = orderTaxDocumentSchema.safeParse(response.data);
      return parsed.success ? ok(parsed.data) : err({ code: "INVALID_RESPONSE", message: "Unexpected order document response" });
    },
    markHandedOver: async (orderId: string): Promise<Result<null, OrderTaxDocumentError>> => {
      const response = await request(`${path(orderId)}/handed-over`, { method: "POST" });
      return response.success ? ok(null) : err({ code: "UNAVAILABLE", message: response.error.message });
    },
  };
}
