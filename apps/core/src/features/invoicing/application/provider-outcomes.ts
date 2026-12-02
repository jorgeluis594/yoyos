import type { Result } from "@shared/result";
import type { ProviderRecord, SunatAnswer } from "@core/src/features/invoicing/domain/receipt";

export type UnknownStage = "deadline" | "connection_cut" | "http_status" | "unreadable_body" | "number_mismatch" | "token_unreadable";

/** Every answer of `POST /documentos` as data: the adapter never throws, and the use case decides the state. */
export type SendOutcome =
  | Readonly<{ outcome: "issued"; provider: ProviderRecord; sunat: SunatAnswer; providerDurationMs: number }>
  | Readonly<{ outcome: "rejected"; reason: "provider_rejected" | "duplicate_number" | "sunat_rejected"; providerMessage: string | null; provider: ProviderRecord | null; providerStatusCode: number | null }>
  /** `probe` says how the refusal was seen: the HTTP status itself, or the `GET /empresas` check after `exito: false`. */
  | Readonly<{ outcome: "token_refused"; probe: "status_code" | "empresas" }>
  | Readonly<{ outcome: "not_reached"; stage: "unreadable_token" | "connection" }>
  | Readonly<{ outcome: "unknown"; stage: UnknownStage; providerStatusCode: number | null }>;

/** Every answer of `POST /consulta` as data (used by the checks). */
export type LookupOutcome =
  | Readonly<{ outcome: "found"; provider: ProviderRecord; tipoEstado: string; description: string }>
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
