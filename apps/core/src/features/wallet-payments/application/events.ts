import type { CompanyId, WalletPaymentId } from "@core/src/features/wallet-payments/domain/wallet-payment";

/** A read payment was stored (or an unused one was sent again); orders matches it against pending reports. */
export type WalletPaymentReceived = Readonly<{ companyId: CompanyId; walletPaymentId: WalletPaymentId }>;

declare module "@core/src/shared/events/application/app-events" {
  interface AppEvents { wallet_payment_received: WalletPaymentReceived }
}
