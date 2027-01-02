/** Whether a person can answer a chat from here. */
export type ChatAnswerState =
  | Readonly<{ kind: "open"; until: Date }>
  | Readonly<{ kind: "linked_phone" }> | Readonly<{ kind: "disconnected" }> | Readonly<{ kind: "other_number" }>
  | Readonly<{ kind: "window_closed" }> | Readonly<{ kind: "never_wrote" }> | Readonly<{ kind: "unknown" }>;

/** The number of the business with the provider: connected, cut (it keeps the number) or none. */
export type AnswerConnection =
  | Readonly<{ kind: "not_connected" }>
  | Readonly<{ kind: "connected" | "disconnected"; phoneNumber: string }>;

const windowMs = 24 * 60 * 60_000;

/** The first rule that fits: the chat's own number, then a linked phone, then the connection, then the 24 hours. */
export function chatAnswerState({ connection, chatNumber, lastBuyerAt, now }: Readonly<{
  connection: AnswerConnection;
  /** `ofStoreNumber` is about the number of `connection`; `linkedIdentity`: a linked phone knows the person. */
  chatNumber: Readonly<{ ofStoreNumber: boolean; linkedIdentity: boolean }>;
  /** The buyer's last message, shown or not. */
  lastBuyerAt: Date | null;
  now: Date;
}>): Exclude<ChatAnswerState, { kind: "unknown" }> {
  if (connection.kind === "not_connected" || !chatNumber.ofStoreNumber) {
    if (chatNumber.linkedIdentity) return { kind: "linked_phone" };
    return { kind: connection.kind === "not_connected" ? "disconnected" : "other_number" };
  }
  if (connection.kind === "disconnected") return { kind: "disconnected" };
  if (!lastBuyerAt) return { kind: "never_wrote" };
  const until = new Date(lastBuyerAt.getTime() + windowMs);
  return now < until ? { kind: "open", until } : { kind: "window_closed" };
}
