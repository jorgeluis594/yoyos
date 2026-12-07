import {
  consumeWalletPayment, findAvailableWalletPaymentsWithSender, findCompanyCountry, findPairablePayment, findPairablePayments,
} from "@core/src/features/wallet-payments/infrastructure/wallet-payment-repository";

/**
 * Read-payment capabilities for `orders` (matching, candidates, consumption) and the company country that decides whether matching by name has rules.
 * They run in the caller's tenant context and transaction; `consumeWalletPayment` needs an active one. This feature never imports `orders`. Kept apart from `composition.ts`,
 * which reaches the event bus, so that `orders` can import it without a cycle through the event handlers.
 */
export const walletPaymentReads = { findPairablePayments, findPairablePayment, findAvailableWalletPaymentsWithSender, consumeWalletPayment, findCompanyCountry } as const;
