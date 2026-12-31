/**
 * When a chat order stops taking products, chosen by each company: `confirmation_or_payment` closes it on the buyer's confirmation, any payment not
 * voided or a stock deduction; `dispatch` only when it is sent, delivered, cancelled or has a live tax document. Passed to every place that asks.
 */
export type OrderClosing = "confirmation_or_payment" | "dispatch";
export const orderClosings = ["confirmation_or_payment", "dispatch"] as const satisfies readonly OrderClosing[];
