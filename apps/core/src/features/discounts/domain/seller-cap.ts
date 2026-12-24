import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { invalid, type DiscountError } from "@core/src/features/discounts/domain/discount";

/** `percent` null: sellers cannot give discounts. Version 0: never saved. */
export type SellerCap = Readonly<{ percent: number | null; version: number }>;

export function parseSellerCapPercent(percent: number | null): Result<number | null, DiscountError> {
  return percent === null || (Number.isInteger(percent) && percent >= 1 && percent <= 100) ? ok(percent) : err(invalid("percent"));
}
