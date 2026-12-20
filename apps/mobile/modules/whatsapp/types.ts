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
export type InboxEntry =
  | { sequence: number; kind: "message"; message: ReceivedMessage }
  | { sequence: number; kind: "unresolvedMessage"; message: UnresolvedMessage }
  | { sequence: number; kind: "identityMappings"; accountId: string; mappings: readonly IdentityMappingPair[] }
  | { sequence: number; kind: "contactProfiles"; accountId: string; profiles: readonly ContactProfilePair[] }
  | { sequence: number; kind: "unreadable" };
export type WhatsAppEvents = {
  qr: { value: string; expiresAt: number };
  connectionChanged: { state: ConnectionState };
  inboxChanged: Record<string, never>;
  error: WhatsAppError;
};
export interface WhatsAppClient {
  initialize(options?: WhatsAppOptions): Promise<Result<void, WhatsAppError>>;
  connect(): Promise<Result<void, WhatsAppError>>;
  disconnect(): Promise<Result<void, WhatsAppError>>;
  logout(): Promise<Result<void, WhatsAppError>>;
  /** Oldest entries first. `limit` and array sizes outside 1..100 are `INVALID_INPUT` without a native call. */
  readInbox(limit: number): Promise<Result<readonly InboxEntry[], WhatsAppError>>;
  deleteInboxEntries(sequences: readonly number[]): Promise<Result<void, WhatsAppError>>;
  /** One message per item in order, or null when Go rejects the draft. */
  completeMessages(items: readonly { draft: string; chatId: string }[]): Promise<Result<readonly (ReceivedMessage | null)[], WhatsAppError>>;
  downloadImage(reference: ImageReference): Promise<Result<DownloadedImage, WhatsAppError>>;
  deleteDownloadedImage(messageId: string): Promise<Result<void, WhatsAppError>>;
  addListener<E extends keyof WhatsAppEvents>(event: E, listener: (payload: WhatsAppEvents[E]) => void): { remove(): void };
}
