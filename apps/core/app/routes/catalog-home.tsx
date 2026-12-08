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
const noContent = { announcement: null, hero: null, chatPhone: null } as const;

/**
 * The store home at `/`. A layout with a store home always shows it: without loaded content it has no announcement, banner image or chat, and a store
 * that offers nothing shows its empty message. Only a legacy `/?q=…` address (before any read) and a layout without a store home redirect to the listing.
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
  const [read, result] = await Promise.all([storefrontContent.read(storefront.companyId), catalogBrowse.storeHome(storefront)]);
  bindRequestOperation({ storefrontContent: read.kind });
  if (!result.success) {
    const missing = result.error.code === "CATALOG_UNAVAILABLE";
    bindRequestOperation({ outcome: missing ? "unavailable" : "technical_failure" });
    throw data(null, { status: missing ? 404 : 503, headers: catalogHeaders });
  }
  const { newest, sections, more } = result.data;
  bindRequestOperation({ homeView: newest.length ? "sections" : "empty" });
  const content = read.kind === "loaded" ? read.content : noContent;
  // The company id keys the buyer's cart, so a subdomain another company takes later reads another cart.
  return data({ storeName: result.data.storeName, appearance, companyId: storefront.companyId, content: contentData(content, storeUrl(storefront.subdomain).href),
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
