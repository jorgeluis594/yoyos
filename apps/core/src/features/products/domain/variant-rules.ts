import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ProductBusinessError } from "@core/src/features/products/domain/errors";
import type { OptionId, OptionValueId, Product, ProductVariant, VariantId } from "@core/src/features/products/domain/product";
import { emptiedValues } from "@core/src/features/products/domain/product-structure";

export type DeletionRejection = Extract<ProductBusinessError, { code: "VARIANT_NOT_FOUND" | "VARIANT_HAS_ORDERS" | "VARIANT_HAS_STOCK" | "LAST_VARIANT" }>;

const notFound = () => ({ code: "VARIANT_NOT_FOUND" as const, message: "Variant does not exist" });

export type VariantDeletionPlan = Readonly<{ variantId: VariantId; deleteValueIds: readonly OptionValueId[]; deleteOptionIds: readonly OptionId[] }>;

function findVariant(product: Product, variantId: VariantId): ProductVariant | undefined {
  return product.variants.find((variant) => variant.id === variantId);
}

/** A variant is deleted only if no order references it, its stock is 0 and it is not the last one; values and options left empty go with it. */
export function planVariantDeletion(product: Product, variantId: VariantId, hasOrders: boolean): Result<VariantDeletionPlan, DeletionRejection> {
  const variant = findVariant(product, variantId);
  if (!variant) return err(notFound());
  if (hasOrders) return err({ code: "VARIANT_HAS_ORDERS", message: "Variant has orders" });
  if (variant.stock.quantity > 0) return err({ code: "VARIANT_HAS_STOCK", message: "Variant has stock" });
  if (product.variants.length === 1) return err({ code: "LAST_VARIANT", message: "Product needs at least one variant" });
  const emptied = emptiedValues(product.options, product.variants.filter((other) => other.id !== variantId));
  return ok({ variantId, deleteValueIds: [...emptied.valueIds], deleteOptionIds: [...emptied.optionIds] });
}
