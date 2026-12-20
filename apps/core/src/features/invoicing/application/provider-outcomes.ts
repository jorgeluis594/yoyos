import type { ProviderRecord, TaxAuthorityAnswer } from "@core/src/features/invoicing/domain/tax-submission";

export type UnknownStage = "deadline" | "connection_cut" | "http_status" | "unreadable_body" | "number_mismatch" | "token_unreadable";

/** Why a document stayed or became `unconfirmed` after a send, for the logs: the unknown stages plus «number already used» on a resend. */
export type UnconfirmedStage = UnknownStage | "duplicate_on_resend";
/** Why a send certainly did not reach the provider, for the logs. */
export type NotSentStage = "unreadable_token" | "connection" | "token_refused";

/**
 * What a provider's status code means for the core. The adapter maps the code; the core decides only on this union and never reads the raw code.
 * `unknown` is a code the adapter does not recognise: it carries the code for the log and the answer to store when the document does exist.
 */
export type TaxAuthorityState =
  | Readonly<{ kind: "answer"; answer: TaxAuthorityAnswer }>
  | Readonly<{ kind: "rejected"; description: string }>
  | Readonly<{ kind: "unknown"; code: string; fallback: TaxAuthorityAnswer }>;

/** Every answer of sending a document as data: the adapter never throws, and the use case decides the state. */
export type SendOutcome =
  | Readonly<{ outcome: "issued"; provider: ProviderRecord; taxAuthority: TaxAuthorityAnswer; providerDurationMs: number }>
  | Readonly<{ outcome: "rejected"; reason: "provider_rejected" | "duplicate_number" | "tax_authority_rejected"; providerMessage: string | null; provider: ProviderRecord | null; providerStatusCode: number | null }>
  /** `probe` says how the refusal was seen: the HTTP status itself, or an account check after the provider said it failed. */
  | Readonly<{ outcome: "token_refused"; probe: "status_code" | "account_check" }>
  | Readonly<{ outcome: "not_reached"; stage: "unreadable_token" | "connection" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage; providerStatusCode: number | null }>;

/** Every answer of looking a document up as data (used by the checks). */
export type LookupOutcome =
  | Readonly<{ outcome: "found"; provider: ProviderRecord; taxAuthority: TaxAuthorityState }>
  | Readonly<{ outcome: "not_found" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage; providerStatusCode: number | null }>;

/** The structured log the use cases write to; the composition passes the process logger. */
export type InvoicingLog = Readonly<{
  info: (fields: Readonly<Record<string, unknown>>, message: string) => void;
  warn: (fields: Readonly<Record<string, unknown>>, message: string) => void;
  error: (fields: Readonly<Record<string, unknown>>, message: string) => void;
}>;

/** A stored provider file read as a stream (the PDF is passed through to the seller, never buffered). */
export type ReadableFile = Readonly<{ body: ReadableStream<Uint8Array>; contentType: string | null }>;
export type FileUnavailable = Readonly<{ code: "FILE_UNAVAILABLE"; message: string; stage: "first_byte_timeout" | "idle_timeout" | "status" | "unreachable" | "not_issued"; providerStatusCode: number | null }>;
export type XmlFetchFailed = Readonly<{ code: "XML_FETCH_FAILED"; message: string; providerStatusCode?: number }>;
export type ProviderFileOptions = Readonly<{ firstByteMs: number; idleMs: number; signal?: AbortSignal }>;
