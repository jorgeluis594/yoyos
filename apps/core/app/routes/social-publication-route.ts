import { data } from "react-router";
import { lostResponse, lostResponseStatus } from "@core/app/routes/lost-response";

/** What the panel's pages can share with the browser; everything that touches core is in `social-publication-route.server.ts`. */
export const listNotices = ["created", "saved", "deleted", "already-deleted"] as const;
export type ListNotice = (typeof listNotices)[number];

/** `base` or `base?page=2&notice=saved`; page 1 is the list without a page. */
export function listPath(base: string, page?: number, notice?: ListNotice): string {
  const query = new URLSearchParams({ ...(page !== undefined && page > 1 ? { page: String(page) } : {}), ...(notice ? { notice } : {}) }).toString();
  return query ? `${base}?${query}` : base;
}

/** A request that never reached the server, or got a gateway failure, answers as data so the form can say which; other answers (redirects, 4xx) are the router's. */
export async function clientActionOf<Answer>(serverAction: () => Promise<Answer>) {
  try { return await serverAction(); }
  catch (cause) {
    const lost = lostResponse(cause);
    if (!lost) throw cause;
    return data({ lost }, { status: lostResponseStatus });
  }
}
