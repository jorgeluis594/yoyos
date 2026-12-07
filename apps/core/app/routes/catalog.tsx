import { data, redirect, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { storeUrl } from "@core/src/features/catalog";
import { catalogAddress, parseCatalogQuery } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogRouteError, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { contentData, homeData } from "@core/app/storefront/storefront-data";
import { useCatalogSearch } from "@core/app/storefront/use-catalog-search";

export const headers = () => catalogHeaders;
/** A published store renders its fixed theme; the error boundary (the loader threw) follows the buyer's system preference. */
export const handle = { colorScheme: (page: unknown) => (page as { storeName?: string } | undefined)?.storeName ? "fixed" : "system" } satisfies ColorSchemeHandle;
/** Without data the error boundary writes its own translated title, so only robots is emitted. */
export const meta = ({ data: page }: MetaArgs<typeof loader>) => page ? catalogMeta(page.storeName) : [{ name: "robots", content: "noindex, nofollow" }];

/** The listing at `/productos`: today's catalog (search, category, page), with the announcement and chat of a content-rendering layout and never the hero. */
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
  // Appearance and content never fail and are only returned on success, so they load alongside the products.
  const look = catalogBrowse.storeAppearance(storefront.companyId);
  const content = storefrontContent.read(storefront.companyId);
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
  const renders = storefrontLayouts[appearance.theme].modules.homeContent;
  const read = renders ? await content : { kind: "none" } as const;
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme, storefrontContent: renders ? read.kind : "unused" });
  // The listing never shows the hero: only the announcement and the chat travel.
  const chrome = read.kind === "loaded" ? contentData(read.content, storeUrl(storefront.subdomain).href) : null;
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ ...result.data, content: chrome && { announcement: chrome.announcement, chat: chrome.chat },
    companyId: storefront.companyId, appearance, q: query.q, page: query.page, categoryId }, { headers: catalogHeaders });
}

export default function Catalog() {
  const page = useLoaderData<typeof loader>();
  const data = homeData(page);
  const search = useCatalogSearch(data.catalog);
  const { home: Home } = storefrontLayouts[data.store.appearance.theme];
  return <Home data={data} view={{ kind: "live", companyId: page.companyId, search }} />;
}

export const ErrorBoundary = CatalogRouteError;
