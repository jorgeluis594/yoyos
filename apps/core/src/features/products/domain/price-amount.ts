import { err } from "@shared/functional";
import type { Result } from "@shared/result";
import { parsePriceCents, type PriceCents } from "@core/src/features/products/domain/product-search";

export type PriceAmountError = Readonly<{ reason: "INVALID_PRICE" | "INVALID_PRECISION"; message: string }>;

/**
 * Cents of a price an assistant sent as text or number: digits with an optional decimal part («59.90», «59,9», 59.9).
 * More than two written decimals is an error, never a rounding or a reinterpretation («1,500» is not 1.50). The whole-cent amount goes through the stored range of `parsePriceCents`.
 */
export function parsePriceAmount(raw: unknown): Result<PriceCents, PriceAmountError> {
  const text = typeof raw === "number" ? (Number.isFinite(raw) ? String(raw) : "") : typeof raw === "string" ? raw.trim().replace(/^(\d+),(\d+)$/, "$1.$2") : "";
  const match = /^(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) return err({ reason: "INVALID_PRICE", message: "Price is not a number" });
  const decimals = match[2] ?? "";
  if (decimals.length > 2) return err({ reason: "INVALID_PRECISION", message: "Price has too many decimals" });
  const cents = parsePriceCents(Number(match[1]) * 100 + Number(decimals.padEnd(2, "0")));
  return cents.success ? cents : err({ reason: "INVALID_PRICE", message: cents.error.message });
}
