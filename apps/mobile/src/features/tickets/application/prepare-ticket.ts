import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TicketError, TicketFile, TicketLanguage, TicketSource } from "@mobile/features/tickets/application/contracts";

const requestTimeoutMs = 15_000;

/** Downloads the ticket. A preparation cancelled meanwhile answers `CANCELLED` whatever arrived, so nothing is opened. */
export function createPrepareTicket(source: TicketSource) {
  return async function prepareTicket(orderId: string, language: TicketLanguage, signal: AbortSignal): Promise<Result<TicketFile, TicketError>> {
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort);
    const timeout = setTimeout(abort, requestTimeoutMs);
    try {
      const downloaded = await source.download(orderId, language, request.signal);
      return signal.aborted ? err({ code: "CANCELLED", message: "The ticket is no longer wanted" }) : downloaded;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  };
}
