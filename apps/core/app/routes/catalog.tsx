import { data, isRouteErrorResponse, redirect, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { catalogAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogLoadError, CatalogMessage, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { homeData } from "@core/app/storefront/storefront-data";
import { useCatalogSearch } from "@core/app/storefront/use-catalog-search";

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
  if (query.page > 1 && !result.data.items.length) throw redirect(catalogAddress({ q: query.search ? query.q : "", categoryId, page: 1, all: query.all }), { headers: catalogHeaders });
  const { kind, appearance } = await look;
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme });
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ ...result.data, companyId: storefront.companyId, appearance, q: query.q, page: query.page, categoryId, all: query.all }, { headers: catalogHeaders });
}

export default function Catalog() {
  const page = useLoaderData<typeof loader>();
  const data = homeData(page);
  const search = useCatalogSearch(data.catalog);
  const { home: Home } = storefrontLayouts[data.store.appearance.theme];
  return <Home data={data} view={{ kind: "live", companyId: page.companyId, search }} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  if (isRouteErrorResponse(error) && error.status === 404) return <CatalogMessage title={unavailableTitle} />;
  return <CatalogLoadError />;
}
