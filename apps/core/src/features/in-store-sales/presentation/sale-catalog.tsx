import { memo, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "@core/app/components/ui/button";
import { Skeleton } from "@core/app/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import { formatCurrency } from "@core/app/format-currency";
import { cn } from "@core/app/lib/utils";
import { priceRange, unitsInStock, unitsText } from "@core/src/features/in-store-sales/presentation/catalog-product";
import { catalogQuery } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import { ProductPhoto } from "@core/src/features/in-store-sales/presentation/product-photo";
import type { CatalogJson, CatalogProductJson } from "@core/src/features/in-store-sales/presentation/schemas";

/** Initial value, adjustable: the pause in typing before a search is sent. */
export const searchPauseMs = 250;

type OnProduct = (product: CatalogProductJson, card: HTMLElement) => void;
const everything = "all";
const cards = "grid grid-cols-2 gap-2.5 md:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] md:gap-3";

/** The products that can be sold, in parts, by category and by the text of the search. */
export function SaleCatalog({ text: typed, branchId, units, openProductId, onProduct }: Readonly<{
  text: string;
  /** The branch whose warehouse the units are read from. */
  branchId: string | null;
  /** The units of each product in the sale. */
  units: ReadonlyMap<string, number>;
  openProductId: string | null;
  onProduct: OnProduct;
}>) {
  const { t } = useTranslation();
  const query = typed.trim();
  const [asked, setText] = useState(query);
  // Clearing the search brings the whole catalog back at once.
  const text = query === "" ? "" : asked;
  useEffect(() => {
    const timer = setTimeout(() => setText(query), query === "" ? 0 : searchPauseMs);
    return () => clearTimeout(timer);
  }, [query]);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const catalog = useInfiniteQuery({ ...catalogQuery({ text, categoryId, branchId }), placeholderData: keepPreviousData });
  const { data, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = catalog;
  // The categories stay on screen while another list loads.
  const read = data?.pages[0]?.categories ?? null;
  const [known, setKnown] = useState<NonNullable<CatalogJson["categories"]>>([]);
  if (read && read !== known) setKnown(read);

  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { if (list.current) list.current.scrollTop = 0; }, [text, categoryId]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!end.current || !hasNextPage || isFetching || isFetchNextPageError || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) void fetchNextPage(); }, { root: list.current, rootMargin: "800px" });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  // The cards keep the same handler, so a change in the sale draws again only the ones it touches.
  const latest = useRef(onProduct);
  useEffect(() => { latest.current = onProduct; });
  const choose = useCallback<OnProduct>((product, card) => latest.current(product, card), []);

  const products = data?.pages.flatMap((page) => page.products) ?? [];
  return <div className="flex min-h-0 flex-1 flex-col">
    {(known.length > 0 || categoryId !== null) && <div className="shrink-0 overflow-x-auto px-3 pt-3 md:px-4 md:pt-4">
      <ToggleGroup type="single" className="w-max" aria-label={t("inStoreSale.catalog.categories")} value={categoryId ?? everything}
        onValueChange={(value) => { if (value) setCategoryId(value === everything ? null : value); }}>
        {[{ id: everything, name: t("inStoreSale.catalog.all") }, ...known].map((category) => <ToggleGroupItem key={category.id} value={category.id}
          className="h-touch border border-border bg-card px-4.5 text-[0.9375rem] data-[state=on]:border-primary data-[state=on]:bg-accent data-[state=on]:text-accent-foreground">{category.name}</ToggleGroupItem>)}
      </ToggleGroup>
    </div>}
    <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-3 md:px-4" aria-busy={isFetching}>
      {data ? <ul className={cards} aria-label={t("inStoreSale.catalog.title")}>
        {products.map((product) => <li key={product.productId} className="min-w-0">
          <ProductCard product={product} count={units.get(product.productId) ?? 0} open={product.productId === openProductId} onProduct={choose} /></li>)}
      </ul> : catalog.isError ? <div role="alert" className="flex flex-col items-start gap-3">
        <p>{t("inStoreSale.catalog.failed")}</p>
        <Button type="button" variant="outline" className="min-h-touch" onClick={() => void catalog.refetch()}>{t("inStoreSale.catalog.retry")}</Button>
      </div> : <div role="status" aria-label={t("inStoreSale.catalog.loading")} className={cards}>
        {Array.from({ length: 10 }, (_, index) => <Skeleton key={index} className="h-58" />)}
      </div>}
      {data && products.length === 0 && <p role="status" className="py-8 text-center text-muted-foreground">
        {text ? t("inStoreSale.catalog.notFound", { query: text }) : t("inStoreSale.catalog.empty")}</p>}
      {isFetchNextPageError && <div role="alert" className="flex flex-wrap items-center gap-3 py-4">
        <span>{t("inStoreSale.catalog.failed")}</span>
        <Button type="button" variant="outline" className="min-h-touch" onClick={() => void fetchNextPage()}>{t("inStoreSale.catalog.retry")}</Button>
      </div>}
      <div ref={end} />
    </div>
  </div>;
}

const ProductCard = memo(function ProductCard({ product, count, open, onProduct }: Readonly<{ product: CatalogProductJson; count: number; open: boolean; onProduct: OnProduct }>) {
  const { t, i18n } = useTranslation();
  const stock = unitsInStock(product.variants);
  const { from, same } = priceRange(product.variants);
  const price = formatCurrency(from.amount, from.currency, i18n.language);
  return <Button type="button" variant="outline" data-product={product.productId} disabled={stock === 0} aria-expanded={product.variants.length > 1 ? open : undefined}
    className={cn("relative h-full w-full flex-col items-stretch justify-start gap-0 overflow-hidden rounded-md bg-card p-0 text-left whitespace-normal hover:bg-card aria-expanded:bg-card dark:bg-card dark:hover:bg-card dark:aria-expanded:bg-card",
      open && "border-primary ring-1 ring-primary")}
    onClick={(event) => onProduct(product, event.currentTarget)}>
    <ProductPhoto name={product.name} url={product.imageUrl} className="h-37.5 w-full" />
    {count > 0 && <span className="absolute top-2 right-2 grid h-7 min-w-7 place-items-center rounded-sm bg-primary px-1.5 text-sm font-semibold text-primary-foreground tabular-nums">
      <span aria-hidden="true">{count}</span><span className="sr-only">{t("inStoreSale.catalog.inSale", { count })}</span></span>}
    <span className="flex flex-1 flex-col justify-between gap-1 px-2.5 pt-2.5 pb-3">
      <span className="line-clamp-2 min-h-9 leading-4.5 break-words">{product.name}</span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-[0.9375rem] font-semibold tabular-nums">{same ? price : t("inStoreSale.catalog.from", { price })}</span>
        <span className="text-xs font-normal text-muted-foreground tabular-nums">{stock === 0 ? t("inStoreSale.catalog.soldOut") : t("inStoreSale.catalog.stock", { stock: unitsText(stock) })}</span>
      </span>
    </span>
  </Button>;
});
