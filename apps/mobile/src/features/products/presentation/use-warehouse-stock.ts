import { useCallback, useEffect, useState } from "react";
import { stock } from "@mobile/features/products/composition";
import type { ProductWarehouseStock } from "../application/stock-operations";

type Read = Readonly<{ productId: string; revision: unknown; data: ProductWarehouseStock | null }>;

export type WarehouseStock = Readonly<{
  /** Every variant of the product in every warehouse the person sees; `null` while it loads or when it failed. */
  data: ProductWarehouseStock | null;
  failed: boolean;
  retry: () => void;
}>;

/** The units of one product per warehouse. `productId` null asks nothing; a new `revision` reads again and drops the figures read before. */
export function useWarehouseStock(productId: string | null, revision: unknown): WarehouseStock {
  const [read, setRead] = useState<Read | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (productId === null) return;
    let current = true;
    void stock.readProductStock(productId).then((result) => {
      if (current) setRead({ productId, revision, data: result.success ? result.data : null });
    });
    return () => { current = false; };
  }, [productId, revision, attempt]);
  const retry = useCallback(() => { setRead(null); setAttempt((value) => value + 1); }, []);
  const answer = read && read.productId === productId && read.revision === revision ? read : null;
  return { data: answer?.data ?? null, failed: answer !== null && answer.data === null, retry };
}

/** One variant's units in a warehouse, or in all of the person's (`null`); `undefined` while unknown, never a 0 that was not read. */
export function unitsIn(data: ProductWarehouseStock | null, variantId: string, warehouseId: string | null): number | undefined {
  const units = data?.variants.find((variant) => variant.variantId === variantId)?.units;
  return warehouseId === null ? units?.reduce((sum, unit) => sum + unit.quantity, 0) : units?.find((unit) => unit.warehouseId === warehouseId)?.quantity;
}

/** What these variants add up to in a warehouse, or in all of the person's (`null`); `undefined` when one of them is unknown. */
export function unitsOf(data: ProductWarehouseStock | null, variantIds: readonly string[], warehouseId: string | null): number | undefined {
  if (!data) return undefined;
  return variantIds.map((variantId) => unitsIn(data, variantId, warehouseId)).reduce<number | undefined>((sum, units) => sum === undefined || units === undefined ? undefined : sum + units, 0);
}
