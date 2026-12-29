import type { Result } from "@shared/result";

export type WhatsAppErrorCode =
  | "MODULE_UNAVAILABLE" | "NOT_INITIALIZED" | "INVALID_INPUT" | "INVALID_NATIVE_RESPONSE" | "NATIVE_CALL_FAILED"
  | "CONNECTION_FAILED" | "SESSION_EXPIRED" | "SESSION_STORAGE_FAILED" | "SESSION_STORAGE_LIMIT_REACHED"
  | "SESSION_STATE_INVALID" | "IDENTITY_UNAVAILABLE" | "ACCOUNT_NOT_CONNECTED" | "RECOVERY_BUFFER_FULL"
  | "HISTORY_LIMIT_REACHED" | "STORAGE_LIMIT_REACHED" | "IMAGE_UNAVAILABLE" | "IMAGE_DOWNLOAD_FAILED"
  | "IMAGE_DELETE_FAILED" | "REMOTE_LOGOUT_UNCONFIRMED";

export type WhatsAppError = { code: WhatsAppErrorCode; message: string };
export type ConnectionState = "disconnected" | "connecting" | "awaitingQr" | "connected" | "reconnecting" | "sessionExpired";
export type WhatsAppOptions = { maxImageStorageBytes?: number; maxRecoveryBufferBytes?: number };
export type ImageReference = { messageId: string; downloadReference: string };
export type ReceivedMessage = {
  id: string; accountId: string; whatsappMessageId: string; chatId: string;
  direction: "incoming" | "outgoing"; text?: string;
  /** Unix milliseconds. Absent when WhatsApp's own time was missing or invalid: the date is unknown (never 0 and never
   * the reception time; IT-MSG-07, decision 2026-10-10). Order by arrival, deduplicate by `id`. */
  timestamp?: number;
  image?: { mimeType?: string; size?: number; reference: ImageReference };
};
export type DownloadedImage = { uri: string; mimeType: string; size: number };
/** Content whose chat LID is not known yet: `ReceivedMessage` needs `id` and `chatId`, which do not exist until then. */
export type UnresolvedMessage = { accountId: string; phoneId: string; whatsappMessageId: string; draft: string };
export type IdentityMappingPair = { phoneId: string; lid: string };
export type ContactProfilePair = { chatId: string; username: string };
/** The identity of a message to send, created before its first attempt and reused by every retry. */
export type OutgoingIdentity = { id: string; whatsappMessageId: string };
/**
 * What is known about one attempt. `not_sent`: the message certainly did not leave. `refused`: WhatsApp answered with
 * an error code. `unconfirmed`: it was handed to the connection and no answer is known. `timestamp` is WhatsApp's time
 * in Unix milliseconds, or null when its answer brought none.
 */
export type SendOutcome =
  | Readonly<{ kind: "accepted"; timestamp: number | null }>
  | Readonly<{ kind: "not_sent" }>
  | Readonly<{ kind: "refused"; code: number }>
  | Readonly<{ kind: "unconfirmed" }>;
export type InboxEntry =
  // `history`: WhatsApp delivered it as history on linking; absent means new.
  | { sequence: number; kind: "message"; message: ReceivedMessage; history?: true }
  | { sequence: number; kind: "unresolvedMessage"; message: UnresolvedMessage; history?: true }
  | { sequence: number; kind: "identityMappings"; accountId: string; mappings: readonly IdentityMappingPair[] }
  | { sequence: number; kind: "contactProfiles"; accountId: string; profiles: readonly ContactProfilePair[] }
  | { sequence: number; kind: "messageDelivery"; accountId: string; chatId: string; whatsappMessageIds: readonly string[] }
  | { sequence: number; kind: "unreadable" };
export type WhatsAppEvents = {
  qr: { value: string; expiresAt: number };
  /** `accountId` is the connected number, sent with `connected`; iOS does not send it. */
  connectionChanged: { state: ConnectionState; accountId?: string };
  inboxChanged: Record<string, never>;
  error: WhatsAppError;
};
export interface WhatsAppClient {
  initialize(options?: WhatsAppOptions): Promise<Result<void, WhatsAppError>>;
  connect(): Promise<Result<void, WhatsAppError>>;
  disconnect(): Promise<Result<void, WhatsAppError>>;
  logout(): Promise<Result<void, WhatsAppError>>;
  /**
   * Deletes the session, inbox, images and keys kept on the phone, asking nothing of WhatsApp. `MODULE_UNAVAILABLE` when
   * this build cannot (iOS). The client needs `initialize` again afterwards.
   */
  deleteLocalData(): Promise<Result<void, WhatsAppError>>;
  /** Oldest entries first. `limit` and array sizes outside 1..100 are `INVALID_INPUT` without a native call. */
  readInbox(limit: number): Promise<Result<readonly InboxEntry[], WhatsAppError>>;
  deleteInboxEntries(sequences: readonly number[]): Promise<Result<void, WhatsAppError>>;
  /** One message per item in order, or null when Go rejects the draft. */
  completeMessages(items: readonly { draft: string; chatId: string }[]): Promise<Result<readonly (ReceivedMessage | null)[], WhatsAppError>>;
  downloadImage(reference: ImageReference): Promise<Result<DownloadedImage, WhatsAppError>>;
  deleteDownloadedImage(messageId: string): Promise<Result<void, WhatsAppError>>;
  /** False when the native module of this build cannot send (iOS). */
  supportsSending(): boolean;
  /** Needs no connection. */
  newOutgoingMessage(input: { accountId: string; chatId: string }): Promise<Result<OutgoingIdentity, WhatsAppError>>;
  /** Plain text to one individual chat. A failed native call is reported as an outcome, never as an error. */
  sendText(input: { accountId: string; chatId: string; whatsappMessageId: string; text: string; timeoutMs: number }): Promise<Result<SendOutcome, WhatsAppError>>;
  addListener<E extends keyof WhatsAppEvents>(event: E, listener: (payload: WhatsAppEvents[E]) => void): { remove(): void };
}
