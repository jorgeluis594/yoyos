/** What the loader could say about the order's link: the brand-host URL, the missing subdomain, or a failed read. */
export type OrderLink =
  | Readonly<{ kind: "ready"; url: string; sendUrl: string | null }>
  | Readonly<{ kind: "subdomain_required"; appearancePath: string | null }>
  | Readonly<{ kind: "unavailable" }>;
/**
 * The seller's review of a chat order, as the header needs it. `gated` hides the URL: the copy and open icons ask for the review first (`onRequest`) and the link is taken
 * on the click after it (`onTaken`). `blocked` keeps the icons `aria-disabled` while product edits are unsaved.
 */
export type OrderLinkReview = Readonly<{
  gated: boolean; counts: string | null; blocked: boolean;
  /** «Mientras revisabas, un mensaje agregó…», announced politely until the next review. */
  statusLine: string | null;
  onRequest: (action: "copy" | "open" | "send") => void;
  onTaken: (action: "copy" | "open" | "send") => void;
}>;
