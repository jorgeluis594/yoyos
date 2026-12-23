import { localizedPath } from "@core/app/locale";
import { privateFetch } from "@core/app/lib/private-fetch";

/** Under the page's own locale: without the prefix the access guard redirects. */
export const ticketUrl = (orderId: string) => localizedPath(window.location.pathname, `/orders/${encodeURIComponent(orderId)}/ticket`);

let frame: HTMLIFrameElement | null = null;
let shown: string | null = null;

/** Opens the PDF in a tab: what touch devices do, from the person's tap, because they cannot print a hidden frame. */
export function openTicket(orderId: string): void {
  window.open(ticketUrl(orderId), "_blank", "noopener");
}

/** Opens the browser's print dialog with the ticket, from a hidden frame. `false` when the ticket could not be read. */
export async function printTicket(orderId: string): Promise<boolean> {
  let pdf: Blob;
  try {
    const response = await privateFetch(ticketUrl(orderId), { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/pdf")) return false;
    pdf = await response.blob();
  } catch { return false; }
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
  return true;
}
