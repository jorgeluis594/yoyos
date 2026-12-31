/** Whether the linked number receives through the official connection, and in which business. */
export type LinkedNumberResult = "free" | "connected_here" | "connected_elsewhere";
export type LinkedNumberAnswer = LinkedNumberResult | "failed";
/** Why the app ended a link by itself. */
export type NumberRejection = "connected_here" | "connected_elsewhere" | "not_checked";
export type NumberCheckDecision =
  | Readonly<{ kind: "keep" }>
  | Readonly<{ kind: "unlink"; reason: NumberRejection }>
  | Readonly<{ kind: "retry_later" }>;

/**
 * What to do with a link once its number was checked, or could not be. A check that fails only stops a link never
 * checked before, and only in a business with the official connection: elsewhere it almost never applies.
 */
export function decideNumberCheck(input: Readonly<{ answer: LinkedNumberAnswer; officialAllowed: boolean; checked: boolean }>): NumberCheckDecision {
  if (input.answer === "free") return { kind: "keep" };
  if (input.answer !== "failed") return { kind: "unlink", reason: input.answer };
  if (input.checked) return { kind: "retry_later" };
  return input.officialAllowed ? { kind: "unlink", reason: "not_checked" } : { kind: "keep" };
}
