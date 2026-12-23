import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { Country } from "@shared/country";
import type { TransportError } from "@mobile/shared/application/transport-error";
import { createDeliveryRunner } from "./application/deliver-read-payments";
import { disableReader } from "./application/disable-reader";
import { enableReader } from "./application/enable-reader";
import { reconcileOnSignIn, releaseReaderOnSignOut } from "./application/reconcile-reader-account";
import { startReaderTriggers } from "./application/reader-triggers";
import type { WalletNotificationRules } from "./domain/read-payment";
import { peruWalletNotifications } from "./infrastructure/countries/peru/wallet-notifications";
import { nativeReader } from "./infrastructure/native-reader";
import { readerTriggerSources } from "./infrastructure/reader-triggers";
import { createReaderStateStore, type SecureValueStorage } from "./infrastructure/reader-state-store";
import { createWalletPaymentApi } from "./infrastructure/wallet-payment-api";

/** The notification rules of a country, or `null` when the reader is not offered there. */
export function walletNotificationRulesFor(country: Country): WalletNotificationRules | null {
  return country === "PE" ? peruWalletNotifications : null;
}

export type PaymentReaderDependencies = Readonly<{
  request: (path: string, init?: RequestInit) => Promise<Result<unknown, TransportError>>;
  storage: SecureValueStorage;
  now?: () => Date;
}>;

/** Wires the reader's use cases to the native module, core's API and the secure storage. */
export function createPaymentReader(dependencies: PaymentReaderDependencies) {
  const store = createReaderStateStore(dependencies.storage);
  const runner = createDeliveryRunner({
    native: nativeReader,
    send: createWalletPaymentApi(dependencies.request),
    store,
    rulesFor: walletNotificationRulesFor,
    now: dependencies.now ?? (() => new Date()),
    release: () => releaseReaderOnSignOut(accountDependencies),
  });
  const drain = runner.requestDrain;
  const accountDependencies = { native: nativeReader, store, drain };
  return {
    /** Sends what the native queue holds; the Headless JS task and every trigger call this. */
    drain,
    startTriggers: () => startReaderTriggers({ drain, ...readerTriggerSources }),
    enable: async (input: Readonly<{ ownerKey: string; country: Country }>) => {
      const rules = walletNotificationRulesFor(input.country);
      if (rules === null) return err({ code: "UNSUPPORTED_COUNTRY", message: "The reader is not offered in this country" });
      return enableReader({ native: nativeReader, store }, { ...input, rules });
    },
    disable: (ownerKey: string) => disableReader({ native: nativeReader, store }, ownerKey),
    reconcileOnSignIn: (accountKey: string) => reconcileOnSignIn(accountDependencies, accountKey),
    releaseOnSignOut: () => releaseReaderOnSignOut(accountDependencies),
    store,
    native: nativeReader,
  };
}
