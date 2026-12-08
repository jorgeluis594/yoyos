import type { AppError, Result } from "@shared/result";
import type { Money } from "@shared/money";
import type { WalletProvider } from "@shared/wallet-providers";

/** A notification the native reader captured, as it was posted; `postedAt` is epoch milliseconds. */
export type CapturedNotification = Readonly<{
  id: string;
  packageName: string;
  title: string;
  text: string;
  postedAt: number;
}>;

/** A payment read from a notification; `id` is the capture id, which core uses to ignore resends. */
export type ReadPayment = Readonly<{
  id: string;
  provider: WalletProvider;
  amount: Money;
  senderName: string;
  code: string | null;
  occurredAt: Date;
}>;

export type ReadPaymentParseError = AppError & Readonly<{ code: "INVALID_AMOUNT" | "INVALID_SENDER" | "INVALID_CODE" }>;

/** The notification rules of one country: which apps to read and how to turn their texts into payments. `null` means the notification is not a received payment. */
export type WalletNotificationRules = Readonly<{
  packages: readonly string[];
  parse: (notification: CapturedNotification) => Result<ReadPayment | null, ReadPaymentParseError>;
}>;

/** A read payment lives one hour: core matches only payments received in the last hour. */
export const readPaymentMaxAgeMs = 3_600_000;

export function isTooOld(readAt: Date, now: Date): boolean {
  return now.getTime() - readAt.getTime() > readPaymentMaxAgeMs;
}
