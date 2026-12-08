import { log } from "@core/src/shared/infrastructure/logger";

/** Key of the `pgp_sym_encrypt` that seals sender names. Passed as a query parameter and never logged. `null` when it is not configured. */
export function readSenderKey(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const key = env.WALLET_PAYMENT_SENDER_KEY;
  return key === undefined || key.trim() === "" ? null : key;
}

export function senderKeyConfigured(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return readSenderKey(env) !== null;
}

/** Web and worker call this once at startup: without the key ingestion and candidate reads answer 503. `true` when it logged. */
export function warnIfSenderKeyMissing(env: Readonly<Record<string, string | undefined>> = process.env, warn: (fields: Readonly<Record<string, unknown>>, message: string) => void = log.error.bind(log)): boolean {
  if (senderKeyConfigured(env)) return false;
  warn({ event: "wallet_payment_key_missing" }, "wallet_payment_key_missing: WALLET_PAYMENT_SENDER_KEY is not set, so read payments cannot be stored or listed");
  return true;
}
