import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState } from "@shared/discounts";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import type { DiscountError } from "@core/src/features/discounts/domain/discount";
import { checkAmountBelowPrices, parsePromotion, samePromotion, type PromotionContent, type StoredPromotion } from "@core/src/features/discounts/domain/promotion";

export type SavePromotionInput = PromotionContent & Readonly<{ id: string; version: number | null }>;

export type SavePromotionDependencies = Readonly<{
  transaction: <T>(work: () => Promise<Result<T, DiscountError>>) => Promise<Result<T, DiscountError>>;
  /** Holds back every other write of this discount until the transaction ends, then reads it. */
  lockPromotion: (id: string) => Promise<Result<StoredPromotion | null, DiscountError>>;
  readProducts: (ids: readonly string[]) => Promise<Result<readonly PricedProduct[], DiscountError>>;
  writePromotion: (promotion: StoredPromotion) => Promise<Result<void, DiscountError>>;
  today: () => string;
  now: () => Date;
}>;

export type SavedPromotion = Readonly<{ promotion: StoredPromotion; created: boolean }>;

/** Creates or edits a promotion. Repeating a creation with the same content answers the stored one. */
export async function savePromotion(input: SavePromotionInput, deps: SavePromotionDependencies): Promise<Result<SavedPromotion, DiscountError>> {
  const parsed = parsePromotion(input);
  if (!parsed.success) return parsed;
  const content = parsed.data;
  return deps.transaction<SavedPromotion>(async () => {
    const locked = await deps.lockPromotion(input.id);
    if (!locked.success) return locked;
    const stored = locked.data;
    const changed = () => err<DiscountError>({ code: "DISCOUNT_CHANGED", message: "The discount changed since it was read" });
    if (input.version === null && stored) return samePromotion(stored, content) ? ok({ promotion: stored, created: false }) : changed();
    if (input.version !== null) {
      if (!stored) return err<DiscountError>({ code: "DISCOUNT_NOT_FOUND", message: "Discount not found" });
      if (discountState(stored, deps.today()) === "ended") return err<DiscountError>({ code: "DISCOUNT_ENDED", message: "The discount ended" });
      if (stored.version !== input.version) return changed();
    }
    const products = await deps.readProducts(content.productIds);
    if (!products.success) return products;
    const sellable = new Set(products.data.filter((product) => product.sellable).map((product) => product.id as string));
    const missing = content.productIds.filter((id) => !sellable.has(id));
    if (missing.length > 0) return err<DiscountError>({ code: "PRODUCTS_UNAVAILABLE", productIds: missing, message: "Some products are not available" });
    const below = checkAmountBelowPrices(content.value, products.data);
    if (!below.success) return below;
    const promotion: StoredPromotion = { ...content, id: input.id, version: (stored?.version ?? 0) + 1,
      switchedOff: stored?.switchedOff ?? false, createdAt: stored?.createdAt ?? deps.now() };
    const written = await deps.writePromotion(promotion);
    return written.success ? ok({ promotion, created: !stored }) : written;
  });
}
