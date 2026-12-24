import type { BranchId } from "@core/src/features/branches/domain/branch";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildPendingCatalogOrder, type OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { BuildOrderError, BuildOrderItem, CompanyId, OrderId, OrderItemId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { resolveLineUnitPrice, type VolumePrice } from "@shared/volume-prices";
import { priceLine, type Promotion } from "@shared/discounts";
import type { Money } from "@shared/money";

export type CartQuantity = number & { readonly __brand: "CartQuantity" };
/** `expectedUnitPrice` is what the cart showed for one unit; a page opened before it existed sends none and nothing is compared. */
export type CartLine = Readonly<{ variantId: VariantId; quantity: CartQuantity; expectedUnitPrice?: Money }>;
/** `available` is the stock capped at 99, the cart maximum; the exact quantity is never exposed. */
export type SellableVariant = Omit<BuildOrderItem, "id" | "quantity"> & Readonly<{ available: number; volumePrices: readonly VolumePrice[] }>;
/** The variant a catalog order is priced from: its product is what a promotion reaches. */
export type OfferedVariant = SellableVariant & Readonly<{ productId: string }>;
export type LineIssue = Readonly<{ variantId: VariantId } & (
  | { reason: "unavailable" }
  | { reason: "sold_out" }
  | { reason: "insufficient"; available: number }
  | { reason: "other_currency" }
)>;

export const maxCartQuantity = 99;
export const maxCartLines = 30;

export function parseCartQuantity(value: unknown): Result<CartQuantity, Readonly<{ code: "INVALID_QUANTITY"; message: string }>> {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= maxCartQuantity
    ? ok(value as CartQuantity) : err({ code: "INVALID_QUANTITY", message: "Quantity must be a whole number from 1 to 99" });
}

/** A catalog order the buyer has not confirmed yet; sellers treat it as non-existent. */
export function isPendingCatalogOrder(order: Pick<OrderAggregate, "fromCatalog" | "checkoutConfirmedAt">) {
  return order.fromCatalog && order.checkoutConfirmedAt === null;
}

/** Every line that cannot be sold as asked, all at once, so the buyer fixes the cart in one pass. The order takes the currency of the first sellable line. */
export function checkCartAvailability(lines: readonly CartLine[], variants: readonly SellableVariant[]): readonly LineIssue[] {
  const byId = new Map(variants.map((variant) => [variant.variantId, variant]));
  const currency = lines.map((line) => byId.get(line.variantId)?.unitPrice.currency).find(Boolean);
  return lines.flatMap((line): LineIssue[] => {
    const variant = byId.get(line.variantId);
    if (!variant) return [{ variantId: line.variantId, reason: "unavailable" }];
    if (variant.unitPrice.currency !== currency) return [{ variantId: line.variantId, reason: "other_currency" }];
    if (variant.available <= 0) return [{ variantId: line.variantId, reason: "sold_out" }];
    return line.quantity > variant.available ? [{ variantId: line.variantId, reason: "insufficient", available: variant.available }] : [];
  });
}

export type CatalogPromotions = ReadonlyMap<ProductId, readonly Promotion[]>;
export type PricedCartLine = Omit<BuildOrderItem, "id"> & Readonly<{ quantity: CartQuantity }>;

/**
 * Lines must have passed `checkCartAvailability`; prices come from the variants (sale price and tiers) and the active promotions, never from
 * the cart.
 */
export function priceCartLines(lines: readonly CartLine[], variants: readonly OfferedVariant[], promotions: CatalogPromotions): readonly PricedCartLine[] {
  const byId = new Map(variants.map((variant) => [variant.variantId, variant]));
  return lines.map((line) => {
    const variant = byId.get(line.variantId)!;
    const { variantId, productName, variantAttributes, sku } = variant;
    const regular = resolveLineUnitPrice({ kind: "new", pricing: { salePrice: variant.unitPrice, volumePrices: variant.volumePrices } }, line.quantity);
    const { unitPrice, promotion } = priceLine({ regularUnitPrice: regular, promotions: promotions.get(variant.productId as ProductId) ?? [], manual: null });
    const discounts = promotion ? { discounts: { regularUnitPrice: regular, promotion, manual: null, orderShare: { amount: 0, currency: regular.currency } } } : {};
    return { variantId, productName, variantAttributes, sku, unitPrice, quantity: line.quantity, ...discounts };
  });
}

/** Whether some line costs something else than the cart showed. `priced` follows the order of `lines`. */
export function cartPricesChanged(lines: readonly CartLine[], priced: readonly PricedCartLine[]): boolean {
  return lines.some((line, index) => line.expectedUnitPrice !== undefined &&
    (line.expectedUnitPrice.amount !== priced[index]!.unitPrice.amount || line.expectedUnitPrice.currency !== priced[index]!.unitPrice.currency));
}

export type BuildCatalogOrderInput = Readonly<{ id: OrderId; companyId: CompanyId; branchId: BranchId; number: OrderNumber; lines: readonly PricedCartLine[];
  itemIds: readonly OrderItemId[]; now: Date }>;

export function buildCatalogOrder(input: BuildCatalogOrderInput): Result<OrderAggregate, BuildOrderError> {
  return buildPendingCatalogOrder({ id: input.id, companyId: input.companyId, branchId: input.branchId, number: input.number, customer: { kind: "general_public" },
    createdAt: input.now, items: input.lines.map((line, index) => ({ ...line, id: input.itemIds[index]! })) });
}
