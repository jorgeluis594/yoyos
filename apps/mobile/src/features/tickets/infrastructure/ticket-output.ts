import { Directory, File, Paths } from "expo-file-system";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { TicketError, TicketFile } from "@mobile/features/tickets/application/contracts";

/** The name becomes a path in the cache, so only core's own form is written. */
const ticketName = /^ticket-\d+\.pdf$/;
const folder = () => new Directory(Paths.cache, "tickets");
const failed = (message: string) => err({ code: "FAILED" as const, message });

/** The files of earlier tickets. A file that cannot be removed is left for the next time. */
function clear() {
  try {
    const stored = folder();
    if (stored.exists) stored.delete();
  } catch {
    // Nothing to tell the person: the cache is the phone's to empty too.
  }
}

/** Writes the ticket under its own name, which the print job and the receiving app show, after removing the earlier one. */
function store(ticket: TicketFile) {
  clear();
  folder().create({ intermediates: true, idempotent: true });
  const file = new File(folder(), ticket.fileName);
  file.create({ overwrite: true });
  file.write(ticket.pdf, { encoding: "base64" });
  return file;
}

/**
 * Opens the print or the share screen over the stored file. The file stays until the next ticket or the next start: the PDF may
 * still be read after the promise ends, by Android's print screen or by the app that received it.
 */
async function open(ticket: TicketFile, screen: (uri: string) => Promise<unknown>, failure: string): Promise<Result<undefined, TicketError>> {
  if (!ticketName.test(ticket.fileName)) return failed("Unexpected ticket name");
  try {
    await screen(store(ticket).uri);
    return ok(undefined);
  } catch (cause) {
    // iOS rejects when the person closes the print screen.
    if ((cause as { code?: unknown } | null)?.code === "ERR_PRINT_INCOMPLETE") return ok(undefined);
    return failed(failure);
  }
}

const print = (ticket: TicketFile) => open(ticket, (uri) => Print.printAsync({ uri }), "Could not open the print screen");

const share = (ticket: TicketFile) => open(ticket, (uri) => Sharing.shareAsync(uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" }), "Could not share the ticket");

export const ticketOutput = { print, share, clear };
