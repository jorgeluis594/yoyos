import { data, isRouteErrorResponse, redirect, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent, type StorefrontContentRead } from "@core/src/features/catalog/content-composition";
import { planHomeSections } from "@core/src/features/catalog/domain/home-sections";
import { storeUrl } from "@core/src/features/catalog";
import { catalogAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogLoadError, CatalogMessage, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { contentData, homeData, type HomeFront } from "@core/app/storefront/storefront-data";
import { useCatalogSearch } from "@core/app/storefront/use-catalog-search";

const unavailableTitle = "Catálogo no disponible";
export const headers = () => catalogHeaders;
/** A published store renders its fixed theme; «Catálogo no disponible» and the load error (the loader threw) follow the buyer's system preference. */
export const handle = { colorScheme: (page: unknown) => (page as { storeName?: string } | undefined)?.storeName ? "fixed" : "system" } satisfies ColorSchemeHandle;
/** The hero's connection opens from the document head instead of when the browser parses the `<img>`; only the front with a hero asks for it. */
export const meta = ({ data: page }: MetaArgs<typeof loader>) => [
  ...catalogMeta(page?.storeName ?? unavailableTitle),
  ...page?.front.kind === "front" && page.content?.hero
    ? [{ tagName: "link" as const, rel: "preload", as: "image", href: page.content.hero.url, fetchPriority: "high" as const }]
    : [],
];

/** The log value of what the store's content read answered; `unused` when the rendered layout never reads it. */
const contentLog = (renders: boolean, read: StorefrontContentRead) => renders ? read.kind : "unused";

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
  // `vista=todos` is a view of the bare catalog: a search or a category replaces it, as their addresses do.
  const all = query.all && query.q === "" && categoryId === null;
  const bare = query.q === "" && categoryId === null && !all && query.page === 1;
  // Appearance and content never fail and are only returned on success, so they load alongside the products.
  const look = catalogBrowse.storeAppearance(storefront.companyId);
  const content = storefrontContent.read(storefront.companyId);
  // A public store answers false from its appearance alone, so its first page never waits for the content read.
  const wantsHomeSections = async () => {
    if (!bare || !storefrontLayouts[(await look).appearance.theme].modules.homeContent) return false;
    const read = await content;
    return read.kind === "loaded" && read.content.homeSections;
  };
  const result = await catalogBrowse.browse({ search: query.search, page: query.page, categoryId, all }, storefront, wantsHomeSections);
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
  const renders = storefrontLayouts[appearance.theme].modules.homeContent;
  const read = renders ? await content : { kind: "none" } as const;
  const { sections, ...listing } = result.data;
  // A search keeps today's row («Todos» keeps the text and is current): only a listing without search text carries the sections target.
  const sectionsHome = query.q === "" && read.kind === "loaded" && read.content.homeSections && planHomeSections(listing.categories) !== null;
  const front: HomeFront = !bare ? { kind: "listing", sectionsHome } : { kind: "front", sections: sections && { newest: listing.items.slice(0, 8), sections } };
  // The grid is not shown when the sections are, so only the cards «Nuevo ingreso» shows travel.
  const items = front.kind === "front" && front.sections ? front.sections.newest : listing.items;
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme, storefrontContent: contentLog(renders, read),
    homeView: front.kind === "listing" ? "listing" : front.sections ? "sections" : "grid" });
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ ...listing, items, front, content: read.kind === "loaded" ? contentData(read.content, storeUrl(storefront.subdomain).href) : null,
    companyId: storefront.companyId, appearance, q: query.q, page: query.page, categoryId, all }, { headers: catalogHeaders });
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
