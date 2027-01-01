/** What the provider tells later about a message Yoyos sent. */
export type MessageStatus = Readonly<{
  externalNumberId: string;
  externalMessageId: string;
  /** The reference sent with the message, when the provider gives it back. */
  reference: string | null;
  at: Date;
}> & (
  | Readonly<{ kind: "sent" | "delivered" | "read" }>
  | Readonly<{ kind: "failed"; failure: "payment" | "window_closed" | "other"; providerErrorCode: string | null }>
);
