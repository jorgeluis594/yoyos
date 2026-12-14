import { comparableText } from "@shared/comparable-text";
import type { WalletProvider } from "@shared/wallet-providers";

/** Initial values, adjustable: the name column is VARCHAR(80), so changing the name limit needs no migration. */
export const paymentMethodNameMaxLength = 40;
export const paymentMethodTextMaxLength = 80;
export const paymentMethodNumberMaxLength = 40;

/** Stored, never shown: two current methods of a company cannot share it. */
export function paymentMethodNameKey(name: string): string {
  return comparableText(name);
}

export type PresettablePaymentMethod = Readonly<{
  id: string;
  kind: "digital_wallet" | "bank_transfer" | "cash";
  visibleToBuyers?: boolean;
  walletProvider?: WalletProvider | null;
}>;

export type PresetContext =
  | Readonly<{ kind: "record" }>
  | Readonly<{ kind: "approve"; noticeProvider: WalletProvider | null }>;

/**
 * The method a payment form starts with. Record: the first one. Approve: the single wallet of the notice's provider
 * (hidden ones count), else the first visible wallet or transfer, else none; cash never comes out of an approval.
 */
export function presetPaymentMethod(methods: readonly PresettablePaymentMethod[], context: PresetContext): string | null {
  if (context.kind === "record") return methods[0]?.id ?? null;
  const { noticeProvider } = context;
  if (noticeProvider !== null) {
    const ofProvider = methods.filter((method) => method.kind === "digital_wallet" && method.walletProvider === noticeProvider);
    const [only, ...others] = ofProvider;
    if (only && others.length === 0) return only.id;
  }
  return methods.find((method) => method.kind !== "cash" && method.visibleToBuyers === true)?.id ?? null;
}
