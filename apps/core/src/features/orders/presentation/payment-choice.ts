import type { z } from "zod";
import type { paymentInputSchema } from "@shared/contracts/orders";
import type { PaymentMethodId } from "@core/src/features/orders/domain/payment";
import type { PaymentChoiceInput } from "@core/src/features/orders/application/resolve-payment-choices";

type PaymentRequest = z.infer<typeof paymentInputSchema>;

/** The choice of a payment request: a method of the company's list, or the catalog shape installed apps keep sending. */
export function toPaymentChoice(payment: PaymentRequest): PaymentChoiceInput {
  if ("paymentMethodId" in payment) return { kind: "listed", paymentMethodId: payment.paymentMethodId as PaymentMethodId };
  return { kind: "catalog", method: payment.method, ...payment.walletProvider ? { walletProvider: payment.walletProvider } : {} };
}
