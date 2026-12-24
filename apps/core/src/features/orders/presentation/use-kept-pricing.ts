import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { variantPricesResponseSchema } from "@shared/contracts/orders";
import { maxOrderLines } from "@shared/orders-edit";
import { requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import { withPricing, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";

const pricingSchema = variantPricesResponseSchema.transform((entries) => Object.fromEntries(entries.map((entry) =>
  [entry.variantId, { salePrice: entry.salePrice, volumePrices: [...entry.volumePrices].sort((a, b) => a.minQuantity - b.minQuantity) }])));

/** Sale price and tiers of the company's variants, any status: the estimate of kept and corrected lines. */
export const variantPricesQuery = (variantIds: readonly string[]) => ({
  queryKey: ["orders", "variant-prices", variantIds],
  queryFn: ({ signal }: Readonly<{ signal?: AbortSignal }>) =>
    requestJson(`/api/orders/variant-prices?${new URLSearchParams({ variantIds: variantIds.join(",") })}`, pricingSchema, { signal, headers: discountHeaders }),
});

/**
 * Reads the current sale price and tiers of the saved lines once the seller starts editing the products (kept lines are estimated with them).
 * Each variant is read once per editing session; a failed read leaves the stored prices, and the save still works.
 */
export function useKeptPricing(state: OrderViewState, onChange: (state: OrderViewState) => void, editingItems: boolean): void {
  const queryClient = useQueryClient();
  const latest = useRef(state);
  const change = useRef(onChange);
  useEffect(() => { latest.current = state; change.current = onChange; });
  const requested = useRef(new Set<string>());
  const saved = state.base?.items.saved ?? null;
  useEffect(() => {
    // Editing the products starts again after a save or a discard: the prices are read again then.
    if (!editingItems) requested.current.clear();
    if (!editingItems || saved === null) return;
    const missing = [...new Set(saved.map((line) => line.variantId))].filter((id) => !requested.current.has(id)).slice(0, maxOrderLines);
    if (missing.length === 0) return;
    missing.forEach((id) => requested.current.add(id));
    let alive = true;
    void queryClient.fetchQuery(variantPricesQuery(missing)).catch(() => null).then((prices) => {
      if (!alive) { missing.forEach((id) => requested.current.delete(id)); return; }
      if (prices) change.current(withPricing(latest.current, prices));
    });
    return () => { alive = false; };
  }, [editingItems, saved, queryClient]);
}
