import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { WalletProvider } from "@shared/wallet-providers";
import type { PaymentKind, PaymentMethodId, PaymentMethodSnapshot } from "@core/src/features/orders/domain/payment";
import { paymentMethodSnapshot, type PaymentMethodSnapshotSource } from "@core/src/features/orders/domain/payment-method-snapshot";

/** What the seller picked for a payment: a method of the company's list, or the catalog (installed apps and a company whose list is known empty). */
export type PaymentChoiceInput =
  | Readonly<{ kind: "listed"; paymentMethodId: PaymentMethodId }>
  | Readonly<{ kind: "catalog"; method: "digital_wallet" | "bank_transfer"; walletProvider?: WalletProvider }>;
/** A choice already turned into what the payment records; built only by `resolvePaymentChoices`. */
export type ResolvedPaymentChoice = Readonly<{ method: PaymentKind; walletProvider?: WalletProvider; paymentMethod?: PaymentMethodSnapshot }>;
/** Unknown or another company's method: RLS makes both the same. */
export type PaymentMethodNotFound = Readonly<{ code: "PAYMENT_METHOD_NOT_FOUND"; message: string; paymentMethodId: PaymentMethodId }>;

/** The distinct listed ids of the choices, in first-seen order: what one batched read needs. */
export function listedMethodIds(choices: readonly PaymentChoiceInput[]): readonly PaymentMethodId[] {
  return [...new Set(choices.flatMap((choice) => choice.kind === "listed" ? [choice.paymentMethodId] : []))];
}

/** Turns every choice into what its payment records; a listed id nobody found is `PAYMENT_METHOD_NOT_FOUND` and nothing is recorded. */
export function resolvePaymentChoices(choices: readonly PaymentChoiceInput[],
  methods: ReadonlyMap<PaymentMethodId, PaymentMethodSnapshotSource>): Result<readonly ResolvedPaymentChoice[], PaymentMethodNotFound> {
  const resolved: ResolvedPaymentChoice[] = [];
  for (const choice of choices) {
    if (choice.kind === "catalog") {
      resolved.push({ method: choice.method, ...(choice.walletProvider ? { walletProvider: choice.walletProvider } : {}) });
      continue;
    }
    const source = methods.get(choice.paymentMethodId);
    if (!source) return err({ code: "PAYMENT_METHOD_NOT_FOUND", message: "Payment method is not available", paymentMethodId: choice.paymentMethodId });
    resolved.push(paymentMethodSnapshot(source));
  }
  return ok(resolved);
}
