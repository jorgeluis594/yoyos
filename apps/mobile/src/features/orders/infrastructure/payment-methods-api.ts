import { paymentMethodsResponseSchema } from "@shared/contracts/payment-methods";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TransportError } from "@mobile/shared/application/transport-error";
import type { ChoosablePaymentMethod } from "@mobile/features/orders/domain/payment-method-choice";

type Request = (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
export type PaymentMethodsError = Readonly<{ code: "UNAVAILABLE" | "INVALID_RESPONSE"; message: string }>;

/** `GET /api/company/payment-methods`, validated and reduced to what the seller chooses from. */
export function createPaymentMethodsApi(request: Request) {
  return {
    list: async (): Promise<Result<readonly ChoosablePaymentMethod[], PaymentMethodsError>> => {
      const response = await request("/api/company/payment-methods");
      if (!response.success) return err({ code: "UNAVAILABLE", message: response.error.message });
      const parsed = paymentMethodsResponseSchema.safeParse(response.data);
      if (!parsed.success) return err({ code: "INVALID_RESPONSE", message: "Unexpected payment methods response" });
      return ok(parsed.data.methods.map((method): ChoosablePaymentMethod => method.kind === "cash"
        ? { id: method.id, name: method.name, kind: "cash", visibleToBuyers: false, walletProvider: null }
        : { id: method.id, name: method.name, kind: method.kind, visibleToBuyers: method.visibleToBuyers,
          walletProvider: method.kind === "digital_wallet" ? method.walletProvider : null }));
    },
  };
}
export type PaymentMethodsApi = ReturnType<typeof createPaymentMethodsApi>;
