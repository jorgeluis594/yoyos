import type { Result } from "@shared/result";

export type TicketLanguage = "es" | "pt";
/** The ticket as core drew it; `pdf` is base64. */
export type TicketFile = Readonly<{ fileName: string; pdf: string }>;
/** `CANCELLED` is not shown: whoever asked for the ticket is no longer waiting for it. */
export type TicketError = Readonly<{ code: "CANCELLED" | "NO_CONNECTION" | "INVOICING_UNAVAILABLE" | "FAILED"; message: string }>;

export type TicketSource = Readonly<{
  download: (orderId: string, language: TicketLanguage, signal: AbortSignal) => Promise<Result<TicketFile, TicketError>>;
}>;
