import type { ReaderIntent } from "./reader-status";

/** Identifies the account a queue and the reader's local state belong to on this phone. */
export function readerOwnerKey(userId: string, companyId: string): string {
  return `${userId}:${companyId}`;
}

/** Stored as owner when the reader belongs to nobody (after a sign-out or when another account signs in). */
export const noReaderOwner = "none";

/** What the account chose, from the owner and the on/off flag the native side keeps. */
export function readerIntent(configuration: Readonly<{ enabled: boolean; ownerKey: string | null }>, accountKey: string): ReaderIntent {
  if (configuration.ownerKey !== accountKey) return "never";
  return configuration.enabled ? "on" : "turned_off";
}

export function hasReaderOwner(ownerKey: string | null): ownerKey is string {
  return ownerKey !== null && ownerKey !== noReaderOwner;
}
