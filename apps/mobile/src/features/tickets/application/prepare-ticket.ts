import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TicketError, TicketFile, TicketLanguage, TicketSource } from "@mobile/features/tickets/application/contracts";

const requestTimeoutMs = 15_000;

/**
 * Downloads the ticket. A preparation cancelled meanwhile answers `CANCELLED` whatever arrived, so nothing is opened. The limit
 * covers the whole preparation, also what does not take the signal, as renewing the session: past it, it is a lost connection.
 */
export function createPrepareTicket(source: TicketSource) {
  return async function prepareTicket(orderId: string, language: TicketLanguage, signal: AbortSignal): Promise<Result<TicketFile, TicketError>> {
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener("abort", abort);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<Result<TicketFile, TicketError>>((resolve) => {
      timeout = setTimeout(() => {
        // Answered before aborting, so what the abort makes the download answer does not win.
        resolve(err({ code: "NO_CONNECTION", message: "The ticket took too long" }));
        abort();
      }, requestTimeoutMs);
    });
    try {
      const downloaded = await Promise.race([source.download(orderId, language, request.signal), expired]);
      return signal.aborted ? err({ code: "CANCELLED", message: "The ticket is no longer wanted" }) : downloaded;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
    }
  };
}
