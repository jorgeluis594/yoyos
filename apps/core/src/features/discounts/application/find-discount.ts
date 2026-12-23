import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState, type DiscountState } from "@shared/discounts";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";
import type { DiscountError, DiscountKind } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";

export type FoundDiscount =
  | Readonly<{ kind: "promotion"; state: DiscountState; promotion: StoredPromotion; products: readonly PricedProduct[] }>
  | Readonly<{ kind: "free_delivery"; state: DiscountState; freeDelivery: StoredFreeDelivery }>;

export type FindDiscountDependencies = Readonly<{
  readPromotions: (ids: readonly string[]) => Promise<Result<readonly StoredPromotion[], DiscountError>>;
  readFreeDeliveries: (ids: readonly string[]) => Promise<Result<readonly StoredFreeDelivery[], DiscountError>>;
  readProducts: (ids: readonly string[]) => Promise<Result<readonly PricedProduct[], DiscountError>>;
  today: () => string;
}>;

/** One discount with what its screen shows. The screen also uses it to verify a lost answer. */
export async function findDiscount({ kind, id }: Readonly<{ kind: DiscountKind; id: string }>, deps: FindDiscountDependencies): Promise<Result<FoundDiscount, DiscountError>> {
  const notFound = () => err<DiscountError>({ code: "DISCOUNT_NOT_FOUND", message: "Discount not found" });
  if (kind === "free_delivery") {
    const read = await deps.readFreeDeliveries([id]);
    if (!read.success) return read;
    const [freeDelivery] = read.data;
    return freeDelivery ? ok({ kind, state: discountState(freeDelivery, deps.today()), freeDelivery }) : notFound();
  }
  const read = await deps.readPromotions([id]);
  if (!read.success) return read;
  const [promotion] = read.data;
  if (!promotion) return notFound();
  const products = await deps.readProducts(promotion.productIds);
  if (!products.success) return products;
  return ok({ kind, state: discountState(promotion, deps.today()), promotion, products: products.data });
}
