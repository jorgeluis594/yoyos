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

/** The shared files of earlier tickets. A file that cannot be removed is left for the next time. */
function clear() {
  try {
    const stored = folder();
    if (stored.exists) stored.delete();
  } catch {
    // Nothing to tell the person: the cache is the phone's to empty too.
  }
}

async function print(ticket: TicketFile): Promise<Result<undefined, TicketError>> {
  try {
    // No file: on Android this ends when the print screen opens, before the PDF is read.
    await Print.printAsync({ uri: `data:application/pdf;base64,${ticket.pdf}` });
    return ok(undefined);
  } catch (cause) {
    // iOS rejects when the person closes the print screen.
    if ((cause as { code?: unknown } | null)?.code === "ERR_PRINT_INCOMPLETE") return ok(undefined);
    return failed("Could not open the print screen");
  }
}

/** The file stays until the next ticket or the next start: the receiving app may still be reading it when the sheet closes. */
async function share(ticket: TicketFile): Promise<Result<undefined, TicketError>> {
  if (!ticketName.test(ticket.fileName)) return failed("Unexpected ticket name");
  try {
    clear();
    folder().create({ intermediates: true, idempotent: true });
    const file = new File(folder(), ticket.fileName);
    file.create({ overwrite: true });
    file.write(ticket.pdf, { encoding: "base64" });
    await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
    return ok(undefined);
  } catch {
    return failed("Could not share the ticket");
  }
}

export const ticketOutput = { print, share, clear };
