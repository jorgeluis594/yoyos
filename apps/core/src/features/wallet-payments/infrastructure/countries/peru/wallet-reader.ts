import type { WalletProvider } from "@shared/wallet-providers";

/** The wallets the Peruvian phone reader sends read payments for. */
export const peruWalletReaderProviders: readonly WalletProvider[] = ["yape", "plin"];
