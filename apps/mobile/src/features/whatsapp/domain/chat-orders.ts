import type { Money } from "@shared/money";

export type OrderMarkKind = "created" | "changed";

/** What shows under an incoming message that changed an order. */
export type OrderMark = Readonly<{ kind: OrderMarkKind; orderId: string; number: number }>;

/** The order the strip shows under the chat header. */
export type OrderInProgress = Readonly<{ id: string; number: number; total: Money; paymentStatus: "pending" | "paid"; balanceDue: Money }>;

/** Marks by core message id, and the chat's order in progress (null when it has none). */
export type ChatOrders = Readonly<{ marks: ReadonlyMap<string, OrderMark>; orderInProgress: OrderInProgress | null }>;
