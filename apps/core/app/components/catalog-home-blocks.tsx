import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { previewCardCount } from "@core/src/features/catalog/application/preview-catalog-cards";
import { CatalogCartButton, CatalogCartButtonFace } from "@core/app/components/catalog-cart";
import { CatalogCategoryRow, useCatalogText } from "@core/app/components/catalog-categories";
import { CatalogGrid, CatalogProductCard, CatalogSearchField, CatalogShell, ProductGridSkeleton } from "@core/app/components/catalog-sections";
import { Button } from "@core/app/components/ui/button";
import { cn } from "@core/app/lib/utils";
import type { HomeView } from "@core/app/storefront/layout-types";
import type { CatalogListing, StoreProfile } from "@core/app/storefront/storefront-data";

/** The shell of the home: the live cart button and home link, or the inert cart face of the editor preview. */
export function CatalogHomeShell({ store, view, children }: Readonly<{ store: StoreProfile; view: HomeView; children: ReactNode }>) {
  return view.kind === "live"
    ? <CatalogShell appearance={store.appearance} storeName={store.name} cart={<CatalogCartButton companyId={view.companyId} />}>{children}</CatalogShell>
    : <CatalogShell appearance={store.appearance} storeName={store.name} linkHome={false} cart={<CatalogCartButtonFace units={view.cartUnits} tabIndex={-1} />}>{children}</CatalogShell>;
}

/** The search field: bound to the search control when live, a read-only field in a `div` in the preview. */
export function CatalogHomeSearch({ view }: Readonly<{ view: HomeView }>) {
  if (view.kind === "preview") return <div><CatalogSearchField value="" readOnly tabIndex={-1} /></div>;
  const { search } = view;
  return <form role="search" onSubmit={(event) => event.preventDefault()}>
    <CatalogSearchField name="q" value={search.typed} onChange={(event) => search.type(event.target.value)} />
  </form>;
}

/** The category row; the preview has none. */
export function CatalogHomeCategories({ catalog, view }: Readonly<{ catalog: CatalogListing; view: HomeView }>) {
  if (view.kind === "preview") return null;
  return <CatalogCategoryRow categories={catalog.categories} total={catalog.total} activeId={catalog.categoryId} linkFor={view.search.categoryLink} />;
}

/** The grid with its pagination and empty states when live; inert cards or the loading skeleton in the preview. */
export function CatalogHomeResults({ catalog, view }: Readonly<{ catalog: CatalogListing; view: HomeView }>) {
  return view.kind === "live" ? <LiveResults catalog={catalog} search={view.search} /> : <PreviewResults catalog={catalog} loading={view.loading} />;
}

function PreviewResults({ catalog, loading }: Readonly<{ catalog: CatalogListing; loading: boolean }>) {
  const { t } = useTranslation();
  if (!loading) return <CatalogGrid>{catalog.items.map((card) => <li key={card.id}><CatalogProductCard item={card} /></li>)}</CatalogGrid>;
  // The editor's own string follows the request language, unlike the catalog's.
  return <>
    <ProductGridSkeleton count={previewCardCount} />
    <p className="text-center text-sm text-muted-foreground">{t("storePreview.loading")}</p>
  </>;
}

function LiveResults({ catalog, search }: Readonly<{ catalog: CatalogListing; search: Extract<HomeView, { kind: "live" }>["search"] }>) {
  const text = useCatalogText();
  const { items, hasMore, page, active: activeCategory } = catalog;
  const { active, turning, pageLink, categoryLink } = search;
  if (search.searching) return <ProductGridSkeleton />;
  if (items.length) return <>
    <CatalogGrid>
      {items.map((item) => <li key={item.id}><CatalogProductCard item={item} to={`/productos/${item.id}`} /></li>)}
    </CatalogGrid>
    {(page > 1 || hasMore) && <nav aria-label={text("catalogHome.pagesLabel")} aria-busy={turning} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 pt-2">
      <PageLink to={page > 1 && !turning ? pageLink(page - 1) : null} className="justify-self-start"><ChevronLeft aria-hidden="true" />{text("catalogHome.previous")}</PageLink>
      <span data-store-part="catalog-page" aria-current="page" className="text-sm tabular-nums">{turning ? text("catalogHome.loading") : text("catalogHome.page", { page })}</span>
      <PageLink to={hasMore && !turning ? pageLink(page + 1) : null} className="justify-self-end">{text("catalogHome.next")}<ChevronRight aria-hidden="true" /></PageLink>
    </nav>}
  </>;
  if (active) return <div data-store-part="catalog-empty" className="flex flex-col items-center gap-3 py-12 text-center">
    <p>{activeCategory ? text("catalogCategories.emptySearch", { search: active, name: activeCategory.name }) : text("catalogHome.emptySearch", { search: active })}</p>
    <Button variant="outline" onClick={search.clear}>{text("catalogHome.clearSearch")}</Button>
  </div>;
  if (activeCategory) return <div data-store-part="catalog-empty" className="flex flex-col items-center gap-3 py-12 text-center">
    <p>{text("catalogCategories.emptyCategory", { name: activeCategory.name })}</p>
    <Button variant="outline" asChild><Link to={categoryLink(null)}>{text("catalogCategories.seeAllProducts")}</Link></Button>
  </div>;
  return <p data-store-part="catalog-empty" className="py-12 text-center text-muted-foreground">{text("catalogHome.emptyStore")}</p>;
}

/** A step of the pagination; without a destination (first or last page, or a page loading) it stays in place, disabled, so the row never jumps. */
function PageLink({ to, className, children }: Readonly<{ to: string | null; className?: string; children: ReactNode }>) {
  return <Button data-store-part="catalog-more" asChild={to !== null} variant="outline" className={cn("h-11 px-4", className)} disabled={to === null}>
    {to !== null ? <Link to={to}>{children}</Link> : children}
  </Button>;
}
