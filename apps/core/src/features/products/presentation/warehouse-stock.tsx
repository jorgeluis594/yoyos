import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { productStockByWarehouseResponseSchema, type ProductStockByWarehouseResponse } from "@shared/contracts/products";
import { requestJson } from "@core/app/lib/request";
import { Button } from "@core/app/components/ui/button";
import { Skeleton } from "@core/app/components/ui/skeleton";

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

/** «Stock por almacén»: one line per warehouse with the variant's units. A failed read shows a retry, never a 0. */
export function StockByWarehouse({ variantId }: Readonly<{ variantId: string }>) {
  const { t } = useTranslation();
  const stock = useWarehouseStock();
  if (!stock) return null;
  const units = stock.data?.variants.find((variant) => variant.variantId === variantId)?.units;
  const names = new Map(stock.data?.warehouses.map((warehouse) => [warehouse.id, warehouse.name]));
  return <div className="grid gap-1 text-sm">
    <p className="font-medium">{t("warehouseStock.title")}</p>
    {stock.failed ? <div className="flex flex-wrap items-center gap-2"><p>{t("warehouseStock.loadError")}</p>
      <Button type="button" variant="outline" size="sm" onClick={stock.retry}>{t("warehouseStock.retry")}</Button></div>
      : !units ? <Skeleton className="h-10 w-40" />
      : <ul className="grid gap-0.5">{units.map(({ warehouseId, quantity }) => <li key={warehouseId} className="flex justify-between gap-4">
        <span className="min-w-0 break-words text-muted-foreground">{names.get(warehouseId)}</span><span className="tabular-nums">{quantity}</span></li>)}</ul>}
  </div>;
}
