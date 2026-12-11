import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";

export type PriceCentsError = Readonly<{ reason: "INVALID_PRICE" | "INVALID_PRECISION"; message: string }>;

/**
 * Integer cents of a price an assistant sent as text or number: digits with an optional decimal part («59.90», «59,9», 59.9).
 * More than two decimals is an error, never a rounding. The range is the product rules' business, not this parser's.
 */
export function parsePriceCents(raw: unknown): Result<number, PriceCentsError> {
  const text = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : typeof raw === "string" ? raw.trim().replace(/^(\d+),(\d+)$/, "$1.$2") : "";
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return err({ reason: "INVALID_PRICE", message: "Price is not a number" });
  const decimals = (match[2] ?? "").replace(/0+$/, "");
  if (decimals.length > 2) return err({ reason: "INVALID_PRECISION", message: "Price has too many decimals" });
  const cents = Number(match[1]) * 100 + Number(decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? ok(cents) : err({ reason: "INVALID_PRICE", message: "Price is too large" });
}
