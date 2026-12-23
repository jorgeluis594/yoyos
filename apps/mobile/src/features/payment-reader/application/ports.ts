import type { AppError, Result } from "@shared/result";
import type { Country } from "@shared/country";
import type { WalletProvider } from "@shared/wallet-providers";
import type { CapturedNotification, ReadPayment } from "../domain/read-payment";
import type { QueueEntryStatus } from "../domain/reader-status";

export type ReaderError = AppError;

/** A capture waiting in the native queue. */
export type QueuedCapture = CapturedNotification & Readonly<{ status: QueueEntryStatus }>;

export type ReaderConfiguration = Readonly<{
  enabled: boolean;
  /** Opaque to the native side: identifies the account the queue belongs to. `null` until the reader is configured. */
  ownerKey: string | null;
  packages: readonly string[];
  maxAgeMs: number;
}>;

export type NativeReader = Readonly<{
  configure: (configuration: ReaderConfiguration & Readonly<{ ownerKey: string }>) => Promise<Result<void, ReaderError>>;
  readConfiguration: () => Promise<Result<ReaderConfiguration, ReaderError>>;
  listCaptured: () => Promise<Result<readonly QueuedCapture[], ReaderError>>;
  remove: (ids: readonly string[]) => Promise<Result<void, ReaderError>>;
  markFailed: (ids: readonly string[], kind: "retryable" | "refused") => Promise<Result<void, ReaderError>>;
  resetFailed: () => Promise<Result<void, ReaderError>>;
  clear: () => Promise<Result<void, ReaderError>>;
}>;

/** Why a send did not end in an answer of core that settles the payment. */
export type SendFailureKind =
  /** The phone has no connection: nothing reached core. */
  | "no_connection"
  /** No signed-in session (or it changed during the call): keep everything. */
  | "no_session"
  /** `429`, `5xx` or an answer that is not understood: core may accept it later. */
  | "retryable"
  /** Any other `4xx`: resending the same payment will not help. */
  | "refused"
  /** Core says this account may not use the reader: nothing it read is to be sent. */
  | "not_allowed";

export type SendFailure = Readonly<{ code: SendFailureKind; message: string }>;
export type SendAnswer = Readonly<{ status: "created" | "duplicate" | "expired"; receivedAt: Date }>;
export type WalletPaymentSender = (payment: ReadPayment, signal: AbortSignal) => Promise<Result<SendAnswer, SendFailure>>;

export type LastReceived = Readonly<{ at: Date; provider: WalletProvider }>;

/** Local state of one account on this phone, kept apart per `ownerKey`. */
export type ReaderStateStore = Readonly<{
  readLastReceived: (ownerKey: string) => Promise<LastReceived | null>;
  writeLastReceived: (ownerKey: string, value: LastReceived) => Promise<void>;
  /** The country whose notification rules read this account's queue. */
  readCountry: (ownerKey: string) => Promise<Country | null>;
  /** `false` when the country could not be saved: the reader could not read the queue later. */
  writeCountry: (ownerKey: string, country: Country) => Promise<boolean>;
  clear: (ownerKey: string) => Promise<void>;
}>;
