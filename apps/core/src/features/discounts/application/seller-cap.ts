import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { DiscountError } from "@core/src/features/discounts/domain/discount";
import { parseSellerCapPercent, type SellerCap } from "@core/src/features/discounts/domain/seller-cap";

export type SellerCapDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, DiscountError>>) => Promise<Result<T, DiscountError>>;
  /** Holds back every other write of the cap until the transaction ends, then reads it. */
  lockSellerCap: () => Promise<Result<SellerCap, DiscountError>>;
  writeSellerCap: (cap: SellerCap) => Promise<Result<void, DiscountError>>;
}>;

export const readSellerCap = (deps: Readonly<{ findSellerCap: () => Promise<Result<SellerCap, DiscountError>> }>) => deps.findSellerCap();

export async function saveSellerCap(input: SellerCap, deps: SellerCapDependencies): Promise<Result<SellerCap, DiscountError>> {
  const percent = parseSellerCapPercent(input.percent);
  if (!percent.success) return percent;
  return deps.transaction<SellerCap>(async () => {
    const stored = await deps.lockSellerCap();
    if (!stored.success) return stored;
    if (stored.data.version !== input.version) return err<DiscountError>({ code: "DISCOUNT_CHANGED", message: "The cap changed since it was read" });
    const cap = { percent: percent.data, version: stored.data.version + 1 };
    const written = await deps.writeSellerCap(cap);
    return written.success ? ok(cap) : written;
  });
}
