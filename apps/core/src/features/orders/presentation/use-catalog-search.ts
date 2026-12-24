import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { z } from "zod";
import { orderCatalogSchema } from "@shared/contracts/orders";
import { catalogResultLimit } from "@shared/catalog-search";
import type { VariantPricing } from "@shared/volume-prices";
import { requestJson } from "@core/app/lib/request";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";

export type CatalogProduct = z.infer<typeof orderCatalogSchema>[number];
export type CatalogVariant = CatalogProduct["variants"][number];
/** The one adapter of the catalog's bare-number tiers (the product's currency) to the shared pricing. */
export function pricingOfCatalog(product: CatalogProduct, variant: CatalogVariant): VariantPricing {
  const money = (amount: number) => ({ amount, currency: product.currency });
  return { salePrice: money(variant.price),
    volumePrices: [...variant.volumePrices].sort((a, b) => a.minQuantity - b.minQuantity).map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) })) };
}

export type CatalogStatus = "idle" | "loading" | "ready" | "error";

/** What the picker reads: the request policy lives in the hook, so the cache outlives the dialog. */
export type CatalogSearch = Readonly<{
  text: string; inStock: boolean; status: CatalogStatus; products: readonly CatalogProduct[];
  open: () => void; close: () => void; setText: (text: string) => void; setInStock: (inStock: boolean) => void; retry: () => void;
}>;

export const catalogSearchDebounceMs = 250;
export { catalogResultLimit };

const catalogKey = ["orders", "catalog"];

/** Whose units the picker shows: the branch of a new sale or a saved order's warehouse; `null` reads what the person sees. */
export type CatalogScope = Readonly<{ branchId: string }> | Readonly<{ orderId: string }> | null;

/** The units these variants have in another branch, to read the lines of a sale again when its branch changes. */
export const branchStockQuery = (variantIds: readonly string[], branchId: string) => ({
  queryKey: ["orders", "line-stock", branchId, ...variantIds], staleTime: 0,
  queryFn: ({ signal }: Readonly<{ signal: AbortSignal }>) =>
    requestJson(`/api/orders/catalog?${new URLSearchParams({ variantIds: variantIds.join(","), branchId })}`, orderCatalogSchema, { signal, headers: discountHeaders }),
});

/**
 * Debounced catalog search for the product picker: the answer of the latest search is shown, the previous results stay while a new
 * one loads, and only the empty text is kept (per `inStock`) until the catalog epoch changes. Nothing is requested while closed.
 */
export function useCatalogSearch({ catalogEpoch, scope = null, debounceMs = catalogSearchDebounceMs }:
  Readonly<{ catalogEpoch: number; scope?: CatalogScope; debounceMs?: number }>): CatalogSearch {
  const scopeKey = scope === null ? null : "orderId" in scope ? `order:${scope.orderId}` : `branch:${scope.branchId}`;
  const [text, setTextState] = useState("");
  const [asked, setAsked] = useState("");
  const [inStock, setInStockState] = useState(false);
  const [isOpen, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const query = text.trim();
  useEffect(() => {
    if (!isOpen || asked === query) return;
    const timer = setTimeout(() => setAsked(query), debounceMs);
    return () => clearTimeout(timer);
  }, [isOpen, asked, query, debounceMs]);
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: [...catalogKey, catalogEpoch, asked, inStock, scopeKey],
    queryFn: ({ signal }) => requestJson(`/api/orders/catalog?${new URLSearchParams({ search: asked, ...(inStock ? { inStock: "true" } : {}), ...scope })}`, orderCatalogSchema, { signal, headers: discountHeaders }),
    enabled: isOpen,
    ...(asked === "" ? { staleTime: Infinity, gcTime: Infinity } : {}),
    // The results of another epoch show old stock.
    placeholderData: (previous, last) => last?.queryKey[2] === catalogEpoch && last.queryKey[5] === scopeKey ? previous : undefined,
  });
  // The next page must not start from this one's stock.
  useEffect(() => () => queryClient.removeQueries({ queryKey: catalogKey }), [queryClient]);

  const open = useCallback(() => { setTextState(""); setAsked(""); setOpen(true); }, []);
  const close = useCallback(() => { setOpen(false); void queryClient.cancelQueries({ queryKey: catalogKey }); }, [queryClient]);
  const setText = useCallback((next: string) => {
    setTextState(next);
    // The empty search is asked at once; a failed one is asked again by a text that ends the same.
    if (isError && next.trim() === asked) void refetch();
    else if (next.trim() === "") setAsked("");
  }, [isError, asked, refetch]);
  const setInStock = useCallback((next: boolean) => { setInStockState(next); setAsked(query); }, [query]);
  const retry = useCallback(() => void refetch(), [refetch]);

  const status: CatalogStatus = !isOpen && !data ? "idle" : asked !== query || isFetching ? "loading" : isError ? "error" : data ? "ready" : "idle";
  const products = useMemo(() => data ?? [], [data]);
  return useMemo(() => ({ text, inStock, status, products, open, close, setText, setInStock, retry }),
    [text, inStock, status, products, open, close, setText, setInStock, retry]);
}
