import { Platform } from "react-native";
import type { Country } from "@shared/country";
import { createReaderController } from "@mobile/features/payment-reader/application/reader-controller";
import { walletNotificationRulesFor } from "@mobile/features/payment-reader/composition";
import { readerEnvironment } from "@mobile/features/payment-reader/infrastructure/reader-environment";
import { paymentReader } from "./payment-reader";

/** The reader is offered on Android, for a company in a country with a reader. */
export function isPaymentReaderOffered(country: Country): boolean {
  return Platform.OS === "android" && walletNotificationRulesFor(country) !== null;
}

/** The reader operations of one account's screens; `null` where the reader is not offered. */
export function paymentReaderControllerFor(account: Readonly<{ accountKey: string; country: Country }>) {
  if (!isPaymentReaderOffered(account.country)) return null;
  return createReaderController({
    accountKey: account.accountKey,
    native: paymentReader.native,
    store: paymentReader.store,
    environment: readerEnvironment,
    enable: () => paymentReader.enable({ ownerKey: account.accountKey, country: account.country }),
    disable: () => paymentReader.disable(account.accountKey),
    drain: paymentReader.drain,
    now: () => new Date(),
  });
}
