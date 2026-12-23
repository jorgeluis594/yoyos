import { walletProviderLabel } from "@shared/wallet-providers";
import type { ReceivedBy } from "@core/src/features/orders/application/summarize-sales";

/** The copied method name; for a payment without a method, «Yape», «Plin» or the wallets of the country's catalog, «Transferencia bancaria», «Efectivo», «Tarjeta», or «Billetera digital sin especificar» for a wallet without provider. */
export function methodLabel({ method, walletProvider, paymentMethodName }: ReceivedBy): string {
  if (paymentMethodName !== null) return paymentMethodName;
  if (method === "bank_transfer") return "Transferencia bancaria";
  if (method === "cash") return "Efectivo";
  if (method === "card") return "Tarjeta";
  return walletProvider === null ? "Billetera digital sin especificar" : walletProviderLabel(walletProvider);
}
