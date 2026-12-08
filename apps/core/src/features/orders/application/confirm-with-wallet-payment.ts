import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, OrderId, PaymentId } from "@core/src/features/orders/domain/order";
import type { WalletPaymentId } from "@core/src/features/orders/domain/payment";
import type { OrderAccess } from "@core/src/features/orders/application/create-order";
import type { RegisterPaymentError } from "@core/src/features/orders/application/register-payment";
import type { ConfirmWalletPaymentOutput, ConfirmWalletPaymentStep, WalletPaymentUnavailable } from "@core/src/features/orders/application/confirm-wallet-payment";

export type ConfirmWithWalletPaymentInput = Readonly<{ orderId: OrderId; paymentId: PaymentId; walletPaymentId: WalletPaymentId }>;
export type ConfirmWithWalletPaymentError = RegisterPaymentError | WalletPaymentUnavailable;
export type ConfirmWithWalletPaymentDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, ConfirmWithWalletPaymentError>>) => Promise<Result<T, ConfirmWithWalletPaymentError>>;
  confirm: ConfirmWalletPaymentStep;
}>;

/** **Es este pago**: the seller confirms a pending report with one of its candidate read payments. The same rules as an approval; it also uses up the read payment. */
export async function confirmWithWalletPayment(input: ConfirmWithWalletPaymentInput, context: OrderAccess,
  deps: ConfirmWithWalletPaymentDependencies): Promise<Result<ConfirmWalletPaymentOutput, ConfirmWithWalletPaymentError>> {
  return deps.transaction(context.companyId, async () => {
    const confirmed = await deps.confirm({ companyId: context.companyId, orderId: input.orderId, paymentId: input.paymentId,
      walletPaymentId: input.walletPaymentId, actor: { kind: "seller", userId: context.userId }, mode: "seller" });
    if (confirmed.success) return confirmed;
    // Only the automatic mode races; a seller call that somehow reports it still never records a payment.
    return confirmed.error.code === "WALLET_MATCH_RACED" ? err({ code: "PAYMENT_CONFLICT", message: confirmed.error.message }) : err(confirmed.error);
  });
}
