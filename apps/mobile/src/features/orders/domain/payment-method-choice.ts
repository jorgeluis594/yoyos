import type { WalletProvider } from "@shared/wallet-providers";

/** A method of the company's list the seller can choose when recording money; hidden ones are included, deleted ones are not. */
export type ChoosablePaymentMethod = Readonly<{
  id: string;
  name: string;
  kind: "digital_wallet" | "bank_transfer" | "cash";
  /** Cash is never shown to buyers. */
  visibleToBuyers: boolean;
  walletProvider: WalletProvider | null;
}>;

/** What the phone knows about the company's list: loading, a list (from core or from the phone's copy), or no list at all. */
export type PaymentChoiceState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "loaded"; methods: readonly ChoosablePaymentMethod[]; source: "server" | "cache" }>
  | Readonly<{ kind: "unavailable" }>;

/** The list loaded and is empty: the country catalog applies, as before the list existed. */
export const catalogApplies = (state: PaymentChoiceState): boolean => state.kind === "loaded" && state.methods.length === 0;

/** A payment can be saved with a choice only once the list is known. */
export const paymentChoiceReady = (state: PaymentChoiceState): boolean => state.kind === "loaded";

/** The same list: equal ids, order and values. */
export function samePaymentMethods(left: readonly ChoosablePaymentMethod[], right: readonly ChoosablePaymentMethod[]): boolean {
  return left.length === right.length && left.every((method, index) => {
    const other = right[index];
    return method.id === other.id && method.name === other.name && method.kind === other.kind
      && method.visibleToBuyers === other.visibleToBuyers && method.walletProvider === other.walletProvider;
  });
}
