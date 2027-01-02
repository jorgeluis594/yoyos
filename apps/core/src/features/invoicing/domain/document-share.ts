/** The public link of a document Yoyos issued by itself, and whether a seller already opened the buyer's chat with it. */
export type DocumentShare = Readonly<{ id: string; handedOverAt: Date | null }>;

/** What the order says about getting the document to the buyer. Only `to_send` and `no_phone` until Yoyos sends it by itself. */
export type SendLine = "sent" | "window_closed" | "to_send" | "not_sent" | "in_doubt" | "no_phone";

/** No line once a seller handed the link over; the button stays. */
export function sendLineOf(share: Pick<DocumentShare, "handedOverAt">, phone: string | null): SendLine | null {
  if (share.handedOverAt) return null;
  return phone ? "to_send" : "no_phone";
}
