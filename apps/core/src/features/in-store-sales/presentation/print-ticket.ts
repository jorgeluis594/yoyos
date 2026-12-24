import { localizedPath } from "@core/app/locale";
import { requestFile } from "@core/app/lib/request";

/** Under the page's own locale: without the prefix the access guard redirects. */
export const ticketUrl = (orderId: string) => localizedPath(window.location.pathname, `/orders/${encodeURIComponent(orderId)}/ticket`);

let frame: HTMLIFrameElement | null = null;
let shown: string | null = null;

/** Opens the PDF in a tab: what touch devices do, from the person's tap, because they cannot print a hidden frame. */
export function openTicket(orderId: string): void {
  window.open(ticketUrl(orderId), "_blank", "noopener");
}

/** Opens the browser's print dialog with the ticket, from a hidden frame; fails when the ticket could not be read. */
export const printTicketMutation = { mutationFn: async (orderId: string) => {
  const { blob, headers } = await requestFile(ticketUrl(orderId), { headers: { Accept: "application/pdf" } });
  if (!headers.get("Content-Type")?.startsWith("application/pdf")) throw new Error("The answer is not a ticket");
  print(blob);
} };

function print(pdf: Blob) {
  frame?.remove();
  if (shown) URL.revokeObjectURL(shown);
  const url = shown = URL.createObjectURL(pdf);
  const next = frame = document.createElement("iframe");
  next.setAttribute("aria-hidden", "true");
  next.tabIndex = -1;
  next.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
  next.addEventListener("load", () => {
    try { next.contentWindow!.focus(); next.contentWindow!.print(); }
    catch { window.open(url, "_blank", "noopener"); }
    // The focus must leave the frame, or the next scan would type into it.
    setTimeout(() => { next.blur(); window.focus(); }, 0);
  });
  next.src = url;
  document.body.appendChild(next);
}
