import { data, redirect, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { storeUrl } from "@core/src/features/catalog";
import { legacyListingAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogRouteError, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { contentData, storeHomeData } from "@core/app/storefront/storefront-data";
import { useHomeSearch } from "@core/app/storefront/use-home-search";

export const headers = () => catalogHeaders;
/** A published store renders its fixed theme; the error boundary (a hidden store, a failed read) follows the buyer's system preference. */
export const handle = { colorScheme: (page: unknown) => (page as { storeName?: string } | undefined)?.storeName ? "fixed" : "system" } satisfies ColorSchemeHandle;
/** The hero's connection opens from the document head instead of when the browser parses the `<img>`. Without data the error boundary writes its own title. */
export const meta = ({ data: page }: MetaArgs<typeof loader>) => !page ? [{ name: "robots", content: "noindex, nofollow" }] : [
  ...catalogMeta(page.storeName),
  ...page.content.hero ? [{ tagName: "link" as const, rel: "preload", as: "image", href: page.content.hero.url, fetchPriority: "high" as const }] : [],
];

const listing = "/productos";

/**
 * The store home at `/`. Only a layout with a store home, loaded content with the sections switch on and at least one offered product show it; every
 * other answer is a redirect to the listing, decided in this order so that no read is wasted: the legacy `/?q=…` addresses before any read, the layout from
 * the appearance, the switch from the content, the sections from the browse.
 */
export async function loader({ context, request }: LoaderFunctionArgs) {
  bindRequestOperation({ operation: "show_store_home" });
  const storefront = context.get(storefrontContext);
  if (storefront?.kind !== "published") throw data(null, { status: 404, headers: catalogHeaders });
  // An old listing address keeps its parameters; the listing cleans malformed values as it always did.
  const legacy = legacyListingAddress(new URL(request.url).searchParams);
  if (legacy) {
    bindRequestOperation({ homeView: "legacy_address", storefrontContent: "unused" });
    throw redirect(legacy, { status: 301, headers: catalogHeaders });
  }
  const { kind, appearance } = await catalogBrowse.storeAppearance(storefront.companyId);
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme });
  if (!storefrontLayouts[appearance.theme].storeHome) {
    bindRequestOperation({ homeView: "no_home", storefrontContent: "unused" });
    throw redirect(listing, { headers: catalogHeaders });
  }
  const read = await storefrontContent.read(storefront.companyId);
  if (read.kind !== "loaded") {
    bindRequestOperation({ homeView: "no_content", storefrontContent: read.kind });
    throw redirect(listing, { headers: catalogHeaders });
  }
  bindRequestOperation({ storefrontContent: "loaded" });
  if (!read.content.homeSections) {
    bindRequestOperation({ homeView: "sections_off" });
    throw redirect(listing, { headers: catalogHeaders });
  }
  const result = await catalogBrowse.storeHome(storefront);
  if (!result.success) {
    const missing = result.error.code === "CATALOG_UNAVAILABLE";
    bindRequestOperation({ outcome: missing ? "unavailable" : "technical_failure" });
    throw data(null, { status: missing ? 404 : 503, headers: catalogHeaders });
  }
  if (result.data.kind === "empty") {
    bindRequestOperation({ homeView: "empty" });
    throw redirect(listing, { headers: catalogHeaders });
  }
  bindRequestOperation({ homeView: "sections" });
  const { newest, sections, more } = result.data;
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ storeName: result.data.storeName, appearance, companyId: storefront.companyId, content: contentData(read.content, storeUrl(storefront.subdomain).href),
    sections: { newest, sections, more } }, { headers: catalogHeaders });
}

export default function CatalogHome() {
  const page = useLoaderData<typeof loader>();
  const search = useHomeSearch();
  const { storeHome: StoreHome } = storefrontLayouts[page.appearance.theme];
  // The loader only returns for a theme with a store home, so a layout without one never reaches this render.
  return StoreHome ? <StoreHome data={storeHomeData(page)} companyId={page.companyId} search={search} /> : null;
}

export const ErrorBoundary = CatalogRouteError;
