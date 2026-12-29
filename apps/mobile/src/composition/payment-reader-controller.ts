import type { Country } from "@shared/country";
import { createReaderController } from "@mobile/features/payment-reader/application/reader-controller";
import { walletNotificationRulesFor } from "@mobile/features/payment-reader/composition";
import { readerEnvironment } from "@mobile/features/payment-reader/infrastructure/reader-environment";
import { notificationReader } from "@mobile/modules/notification-reader";
import { paymentReader } from "./payment-reader";

/** The reader is offered by a build that has its native module (Android), for a company in a country with a reader. */
export function isPaymentReaderOffered(country: Country): boolean {
  return notificationReader.isAvailable() && walletNotificationRulesFor(country) !== null;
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
