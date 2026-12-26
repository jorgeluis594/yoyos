import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { productStockByWarehouseResponseSchema, type ProductStockByWarehouseResponse } from "@shared/contracts/products";
import { requestJson } from "@core/app/lib/request";

type Value = Readonly<{
  /** Every variant of the product in every warehouse the person sees; absent while it loads or when it failed. */
  data: ProductStockByWarehouseResponse | undefined;
  failed: boolean;
  retry: () => void;
  /** Called by whatever shows the figures: nothing is asked until then. */
  want: () => void;
}>;

const Context = createContext<Value | null>(null);

/** The units of one product per warehouse, read once for all the places of the page that show them. `revision` changes with the figures the page loaded. */
export function WarehouseStockProvider({ productId, revision, children }: Readonly<{ productId: string; revision: string; children: ReactNode }>) {
  const [wanted, setWanted] = useState(false);
  const query = useQuery({
    queryKey: ["products", productId, "stock", revision],
    enabled: wanted,
    queryFn: ({ signal }) => requestJson(`/api/products/${productId}/stock`, productStockByWarehouseResponseSchema, { signal }),
  });
  const { data, isError, isFetching, refetch } = query;
  const value = useMemo<Value>(() => ({ data, failed: isError && !isFetching, retry: () => void refetch(), want: () => setWanted(true) }), [data, isError, isFetching, refetch]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** `null` outside a product page, and on one that names no warehouse. */
export function useWarehouseStock(): Value | null {
  const value = useContext(Context);
  const want = value?.want;
  useEffect(() => { want?.(); }, [want]);
  return value;
}

/** The warehouses of one variant that hold units, for why it cannot be deleted; empty while unknown. */
export function heldUnits(data: ProductStockByWarehouseResponse | undefined, variantId: string): readonly Readonly<{ name: string; quantity: number }>[] {
  const names = new Map(data?.warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  return data?.variants.find((variant) => variant.variantId === variantId)?.units
    .flatMap(({ warehouseId, quantity }) => quantity > 0 ? [{ name: names.get(warehouseId) ?? "", quantity }] : []) ?? [];
}

/** One variant's units in a warehouse, or in all of the person's (`null`); `undefined` while unknown, never a 0 that was not read. */
export function unitsIn(data: ProductStockByWarehouseResponse | undefined, variantId: string, warehouseId: string | null): number | undefined {
  const units = data?.variants.find((variant) => variant.variantId === variantId)?.units;
  return warehouseId === null ? units?.reduce((sum, unit) => sum + unit.quantity, 0) : units?.find((unit) => unit.warehouseId === warehouseId)?.quantity;
}

/** What these variants add up to in a warehouse, or in all of the person's (`null`); `undefined` when one of them is unknown. */
export function unitsOf(data: ProductStockByWarehouseResponse | undefined, variantIds: readonly string[], warehouseId: string | null): number | undefined {
  if (!data) return undefined;
  return variantIds.map((variantId) => unitsIn(data, variantId, warehouseId)).reduce<number | undefined>((sum, units) => sum === undefined || units === undefined ? undefined : sum + units, 0);
}
