import { variantPricesResponseSchema } from "@shared/contracts/orders";
import type { VariantPricing } from "@shared/volume-prices";
import { privateFetch } from "@core/app/lib/private-fetch";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";

/** Sale price and tiers of the company's variants, any status: the estimate of kept lines. `null` when the read fails; the screen then keeps the stored prices. */
export async function readVariantPrices(variantIds: readonly string[], signal?: AbortSignal): Promise<Readonly<Record<string, VariantPricing>> | null> {
  if (variantIds.length === 0) return {};
  try {
    const response = await privateFetch(`/api/orders/variant-prices?${new URLSearchParams({ variantIds: variantIds.join(",") })}`, { credentials: "same-origin", cache: "no-store", headers: discountHeaders, signal });
    if (!response.ok) return null;
    const parsed = variantPricesResponseSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return Object.fromEntries(parsed.data.map((entry) => [entry.variantId, { salePrice: entry.salePrice, volumePrices: [...entry.volumePrices].sort((a, b) => a.minQuantity - b.minQuantity) }]));
  } catch { return null; }
}
