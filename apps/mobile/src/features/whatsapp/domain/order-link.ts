/** An order's link as core has it now, with the message that carries it to the buyer. */
export type OrderLinkMessage =
  | Readonly<{ kind: "ready"; number: number; url: string; text: string; reviewDue: boolean }>
  | Readonly<{ kind: "cancelled"; number: number }>
  | Readonly<{ kind: "store_link_required"; number: number }>;
