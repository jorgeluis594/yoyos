import type { WalletProvider } from "@shared/wallet-providers";
import type { PaymentKind, PaymentMethodId, PaymentMethodSnapshot } from "@core/src/features/orders/domain/payment";

/** What the companies read answers for a method a payment is recorded with: the data to copy, and the provider a wallet resolves to. */
export type PaymentMethodSnapshotSource = Readonly<{ id: PaymentMethodId; name: string }> & (
  | Readonly<{ kind: "digital_wallet"; provider: string; holder: string; walletProvider: WalletProvider | null }>
  | Readonly<{ kind: "bank_transfer"; bank: string; holder: string; accountNumber: string; cci: string | null }>
  | Readonly<{ kind: "cash" }>
  | Readonly<{ kind: "card" }>);

export type PaymentFromMethod = Readonly<{ method: PaymentKind; walletProvider?: WalletProvider; paymentMethod: PaymentMethodSnapshot }>;

/** The kind, provider and copy a payment records for a method; a wallet takes the provider the method resolves to. */
export function paymentMethodSnapshot(source: PaymentMethodSnapshotSource): PaymentFromMethod {
  switch (source.kind) {
    case "digital_wallet":
      return { method: source.kind, ...(source.walletProvider ? { walletProvider: source.walletProvider } : {}),
        paymentMethod: { id: source.id, name: source.name, kind: source.kind, provider: source.provider, holder: source.holder } };
    case "bank_transfer":
      return { method: source.kind, paymentMethod: { id: source.id, name: source.name, kind: source.kind, bank: source.bank, holder: source.holder,
        accountNumber: source.accountNumber, cci: source.cci } };
    case "cash":
    case "card": return { method: source.kind, paymentMethod: { id: source.id, name: source.name, kind: source.kind } };
  }
}
