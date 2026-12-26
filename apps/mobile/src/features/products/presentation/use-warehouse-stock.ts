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

/** One variant's units in one warehouse; a warehouse without a row holds 0. */
export const unitsIn = (data: ProductWarehouseStock, variantId: string, warehouseId: string): number =>
  data.variants.find((variant) => variant.variantId === variantId)?.units.find((unit) => unit.warehouseId === warehouseId)?.quantity ?? 0;
