import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

/** Why a typed adjustment quantity cannot be sent. The clients map each reason to their own text. */
export type AdjustmentQuantityIssue = "REQUIRED" | "NOT_A_NUMBER" | "NOT_WHOLE" | "ZERO" | "TOO_LARGE" | "BELOW_STOCK";

/** A quantity at or above this magnitude is not a count of units; it also keeps every sum inside the safe integer range. */
export const maxAdjustmentQuantity = 1_000_000_000;

/** «+5», «5», «-2» and «−2» (typographic minus) are whole numbers with sign; blanks around are ignored. */
export function parseAdjustmentQuantity(typed: string): Result<number, Readonly<{ reason: AdjustmentQuantityIssue; message: string }>> {
  const refuse = (reason: AdjustmentQuantityIssue) => err({ reason, message: `Invalid adjustment quantity: ${reason}` });
  const text = typed.trim().replace("−", "-");
  if (text === "") return refuse("REQUIRED");
  if (/^[+-]?\d+[.,]\d*$/.test(text)) return refuse("NOT_WHOLE");
  if (!/^[+-]?\d+$/.test(text)) return refuse("NOT_A_NUMBER");
  const quantity = Number(text);
  if (quantity === 0) return refuse("ZERO");
  if (Math.abs(quantity) > maxAdjustmentQuantity) return refuse("TOO_LARGE");
  return ok(quantity);
}

/** The stock the variant would have after the adjustment. */
export const resultingStock = (stock: number, quantity: number): number => stock + quantity;

/** What blocks a row, or null when it can be sent: the quantity itself, or a subtraction larger than the stock shown. */
export function adjustmentRowIssue(typed: string, stock: number): AdjustmentQuantityIssue | null {
  const parsed = parseAdjustmentQuantity(typed);
  if (!parsed.success) return parsed.error.reason;
  return resultingStock(stock, parsed.data) < 0 ? "BELOW_STOCK" : null;
}
