import { orderPaymentMethodsResponseSchema } from "@shared/contracts/orders";
import type { PaymentMethodNameLine } from "@core/src/features/orders/application/read-order-payment-methods";

/** What `GET /api/orders/:id/payment-methods` sends: the real kind and the copied method of each payment, never the text data. A card goes out as a wallet, which installed apps know; its method name says «Tarjeta». */
export function toOrderPaymentMethodsJson(lines: readonly PaymentMethodNameLine[]) {
  return orderPaymentMethodsResponseSchema.parse({ payments: lines.map((line) => ({ paymentId: line.paymentId, kind: line.kind === "card" ? "digital_wallet" as const : line.kind,
    paymentMethod: line.paymentMethod ? { id: line.paymentMethod.id, name: line.paymentMethod.name } : null })) });
}
