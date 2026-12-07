import { err, ok } from "@shared/functional";
import type { Country } from "@shared/country";
import type { Result } from "@shared/result";
import { readPaymentMaxAgeMs, type WalletNotificationRules } from "../domain/read-payment";
import type { NativeReader, ReaderError, ReaderStateStore } from "./ports";

/** Turns the reader on for this account: the native listener starts capturing the country's wallet apps. */
export async function enableReader(
  dependencies: Readonly<{ native: Pick<NativeReader, "configure">; store: Pick<ReaderStateStore, "writeCountry"> }>,
  input: Readonly<{ ownerKey: string; country: Country; rules: WalletNotificationRules }>,
): Promise<Result<void, ReaderError>> {
  await dependencies.store.writeCountry(input.ownerKey, input.country);
  const configured = await dependencies.native.configure({
    enabled: true,
    ownerKey: input.ownerKey,
    packages: input.rules.packages,
    maxAgeMs: readPaymentMaxAgeMs,
  });
  return configured.success ? ok(undefined) : err(configured.error);
}
