import { useEffect, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { data, isRouteErrorResponse, Link, redirect, useLoaderData, useLocation, useNavigation, useNavigationType, useSubmit, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { catalogAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogGrid, CatalogLoadError, CatalogMessage, CatalogProductCard, CatalogSearchField, CatalogShell, ProductGridSkeleton, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { CatalogCategoryRow, useCatalogText } from "@core/app/components/catalog-categories";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { Button } from "@core/app/components/ui/button";
import { cn } from "@core/app/lib/utils";
import type { CategoryId } from "@core/src/features/products/domain/category";

const unavailableTitle = "Catálogo no disponible";
export const headers = () => catalogHeaders;
/** A published store renders its fixed theme; «Catálogo no disponible» and the load error (the loader threw) follow the buyer's system preference. */
export const handle = { colorScheme: (page: unknown) => (page as { storeName?: string } | undefined)?.storeName ? "fixed" : "system" } satisfies ColorSchemeHandle;
export const meta = ({ data: page }: MetaArgs<typeof loader>) => catalogMeta(page?.storeName ?? unavailableTitle);

export async function loader({ context, request }: LoaderFunctionArgs) {
  bindRequestOperation({ operation: "browse_catalog" });
  const storefront = context.get(storefrontContext);
  if (storefront?.kind !== "published") throw data(null, { status: 404, headers: catalogHeaders });
  const query = parseCatalogQuery(new URL(request.url).searchParams);
  bindRequestOperation({ categoryFilter: query.category.kind !== "none" });
  // A malformed category id is dropped: the same search on its first page.
  if (query.category.kind === "invalid") {
    bindRequestOperation({ outcome: "unknown_category" });
    throw redirect(catalogAddress({ q: query.search ? query.q : "", categoryId: null, page: 1 }), { headers: catalogHeaders });
  }
  const categoryId = query.category.kind === "id" ? query.category.id : null;
  // Appearance never fails and is only returned on success, so it can load alongside the products.
  const look = catalogBrowse.storeAppearance(storefront.companyId);
  const result = await catalogBrowse.browse({ search: query.search, page: query.page, categoryId }, storefront);
  if (!result.success) {
    const missing = result.error.code === "CATALOG_UNAVAILABLE";
    bindRequestOperation({ outcome: missing ? "unavailable" : "technical_failure" });
    throw data(null, { status: missing ? 404 : 503, headers: catalogHeaders });
  }
  // A deleted or foreign category (an old link) shows the same search without it.
  if (result.data.kind === "unknown_category") {
    bindRequestOperation({ outcome: "unknown_category" });
    throw redirect(catalogAddress({ q: query.search ? query.q : "", categoryId: null, page: 1 }), { headers: catalogHeaders });
  }
  // A page past the last one (an old link, or products hidden since) goes back to the first instead of showing an empty store.
  if (query.page > 1 && !result.data.items.length) throw redirect(catalogAddress({ q: query.search ? query.q : "", categoryId, page: 1 }), { headers: catalogHeaders });
  const { kind, appearance } = await look;
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme });
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ ...result.data, companyId: storefront.companyId, appearance, q: query.q, page: query.page, categoryId }, { headers: catalogHeaders });
}

const searchTerm = (value: string) => (value.trim().length >= 2 ? value.trim() : "");

export default function Catalog() {
  const { storeName, companyId, appearance, items, hasMore, q, page, categories, total, active: activeCategory, categoryId } = useLoaderData<typeof loader>();
  const text = useCatalogText();
  const navigation = useNavigation();
  const location = useLocation();
  const navigationType = useNavigationType();
  const submit = useSubmit();
  const [typed, setText] = useState(q);
  // Back or Forward lands on another address of this mounted route (a chip pushes entries): the field shows that address's search, so the debounce never resubmits the old text.
  const [syncedKey, setSyncedKey] = useState(location.key);
  if (syncedKey !== location.key) {
    setSyncedKey(location.key);
    if (navigationType === "POP") setText(q);
  }
  const active = searchTerm(q);
  useEffect(() => {
    const term = searchTerm(typed);
    if (term === active) return;
    const timer = setTimeout(() => submit({ ...(categoryId ? { categoria: categoryId } : {}), ...(term ? { q: term } : {}) }, { method: "get", replace: true, preventScrollReset: true }), 300);
    return () => clearTimeout(timer);
  }, [typed, active, categoryId, submit]);
  const pending = navigation.state === "loading" && navigation.location.pathname === location.pathname ? navigation.location : null;
  const searching = pending !== null && (new URLSearchParams(pending.search).get("q") ?? "") !== active;
  // The first page carries no `page`, so it is the same address the store link opens.
  const pageLink = (target: number) => `?${new URLSearchParams({ ...(categoryId ? { categoria: categoryId } : {}), ...(active ? { q: active } : {}), ...(target > 1 ? { page: String(target) } : {}) })}`;
  // A category keeps the search and drops the page.
  const categoryLink = (target: CategoryId | null) => `?${new URLSearchParams({ ...(target ? { categoria: target } : {}), ...(active ? { q: active } : {}) })}`;
  const turning = pending !== null && !searching;

  return <CatalogShell appearance={appearance} storeName={storeName} cart={<CatalogCartButton companyId={companyId} />}>
    <form role="search" onSubmit={(event) => event.preventDefault()}>
      <CatalogSearchField name="q" value={typed} onChange={(event) => setText(event.target.value)} />
    </form>
    <CatalogCategoryRow categories={categories} total={total} activeId={categoryId} linkFor={categoryLink} />
    {searching ? <ProductGridSkeleton /> : items.length ? <>
      <CatalogGrid>
        {items.map((item) => <li key={item.id}><CatalogProductCard item={item} to={`/productos/${item.id}`} /></li>)}
      </CatalogGrid>
      {(page > 1 || hasMore) && <nav aria-label="Páginas del catálogo" aria-busy={turning} className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 pt-2">
        <PageLink to={page > 1 && !turning ? pageLink(page - 1) : null} className="justify-self-start"><ChevronLeft aria-hidden="true" />Anterior</PageLink>
        <span data-store-part="catalog-page" aria-current="page" className="text-sm tabular-nums">{turning ? "Cargando…" : `Página ${page}`}</span>
        <PageLink to={hasMore && !turning ? pageLink(page + 1) : null} className="justify-self-end">Siguiente<ChevronRight aria-hidden="true" /></PageLink>
      </nav>}
    </> : active ? <div data-store-part="catalog-empty" className="flex flex-col items-center gap-3 py-12 text-center">
      <p>{activeCategory ? text("catalogCategories.emptySearch", { search: active, name: activeCategory.name }) : `No encontramos productos con "${active}"`}</p>
      <Button variant="outline" onClick={() => setText("")}>Borrar búsqueda</Button>
    </div> : activeCategory ? <div data-store-part="catalog-empty" className="flex flex-col items-center gap-3 py-12 text-center">
      <p>{text("catalogCategories.emptyCategory", { name: activeCategory.name })}</p>
      <Button variant="outline" asChild><Link to={categoryLink(null)}>{text("catalogCategories.seeAllProducts")}</Link></Button>
    </div> : <p data-store-part="catalog-empty" className="py-12 text-center text-muted-foreground">Esta tienda todavía no tiene productos publicados</p>}
  </CatalogShell>;
}

/** A step of the pagination; without a destination (first or last page, or a page loading) it stays in place, disabled, so the row never jumps. */
function PageLink({ to, className, children }: Readonly<{ to: string | null; className?: string; children: ReactNode }>) {
  return <Button data-store-part="catalog-more" asChild={to !== null} variant="outline" className={cn("h-11 px-4", className)} disabled={to === null}>
    {to !== null ? <Link to={to}>{children}</Link> : children}
  </Button>;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  if (isRouteErrorResponse(error) && error.status === 404) return <CatalogMessage title={unavailableTitle} />;
  return <CatalogLoadError />;
}
