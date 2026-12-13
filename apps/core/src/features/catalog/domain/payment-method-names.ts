import type { BuyerPaymentMethod } from "@core/src/features/companies/domain/payment-settings";

/** What a buyer reads about a payment method the store offers: the wallet's provider or the transfer's bank, never numbers or images. */
export type PaymentMethodName = Readonly<{ kind: "wallet"; provider: string }> | Readonly<{ kind: "transfer"; bank: string }>;

/** The first wallet, then the first transfer; at most 2. */
export function paymentMethodNames(methods: readonly BuyerPaymentMethod[]): readonly PaymentMethodName[] {
  const wallet = methods.find((method) => method.method === "digital_wallet");
  const transfer = methods.find((method) => method.method === "bank_transfer");
  return [
    ...wallet ? [{ kind: "wallet" as const, provider: wallet.provider }] : [],
    ...transfer ? [{ kind: "transfer" as const, bank: transfer.bank }] : [],
  ];
}
