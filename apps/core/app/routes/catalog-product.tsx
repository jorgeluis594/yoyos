import { data, isRouteErrorResponse, useLoaderData, type LoaderFunctionArgs, type MetaArgs } from "react-router";
import { catalogBrowse } from "@core/src/features/catalog/browse-composition";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { storeUrl } from "@core/src/features/catalog";
import { catalogProductPathSchema } from "@core/src/features/catalog/presentation/browse-schemas";
import { bindRequestOperation } from "@core/src/shared/infrastructure/logger";
import type { ColorSchemeHandle } from "@core/app/color-scheme";
import { storefrontContext } from "@core/app/storefront-context";
import { CatalogLoadError, CatalogMessage, CatalogShell, catalogHeaders, catalogMeta } from "@core/app/components/catalog-sections";
import { CatalogUnavailableProduct } from "@core/app/components/catalog-product-blocks";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { contentData, productData } from "@core/app/storefront/storefront-data";
import { useProductPurchase } from "@core/app/storefront/use-product-purchase";

export const headers = () => catalogHeaders;
/** A published store renders its fixed theme, also on «Este producto ya no está disponible»; «Catálogo no disponible» and the load error follow the system. */
export const handle = { colorScheme: (page: unknown) => (page as { storeName?: string } | undefined)?.storeName ? "fixed" : "system" } satisfies ColorSchemeHandle;
export const meta = ({ data: page }: MetaArgs<typeof loader>) =>
  catalogMeta(!page ? "Catálogo no disponible" : page.kind === "found" ? `${page.product.name} · ${page.storeName}` : page.storeName);

export async function loader({ params, context }: LoaderFunctionArgs) {
  bindRequestOperation({ operation: "get_catalog_product" });
  const storefront = context.get(storefrontContext);
  if (storefront?.kind !== "published") throw data(null, { status: 404, headers: catalogHeaders });
  const path = catalogProductPathSchema.safeParse(params);
  const look = catalogBrowse.storeAppearance(storefront.companyId);
  const content = storefrontContent.read(storefront.companyId);
  // Payment names overlap the product read; the unavailable page never waits for them.
  const paymentNames = look.then(({ appearance }) => storefrontLayouts[appearance.theme].modules.paymentMethods ? storefrontContent.paymentMethodNames(storefront.companyId) : null);
  const result = await catalogBrowse.getProduct(path.success ? path.data.productId : null, storefront);
  if (!result.success) {
    const code = result.error.code;
    bindRequestOperation({ outcome: code === "CATALOG_UNAVAILABLE" ? "unavailable" : "technical_failure" });
    throw data(null, { status: code === "CATALOG_UNAVAILABLE" ? 404 : 503, headers: catalogHeaders });
  }
  const { kind, appearance } = await look;
  const renders = storefrontLayouts[appearance.theme].modules.homeContent;
  const read = renders ? await content : { kind: "none" } as const;
  bindRequestOperation({ storeAppearance: kind, storeTheme: appearance.theme, storefrontContent: renders ? read.kind : "unused" });
  const view = read.kind === "loaded" ? contentData(read.content, storeUrl(storefront.subdomain).href) : null;
  // A missing product is data, not a thrown response, so the page keeps the store name, the theme and the fixed scheme.
  if (result.data.kind === "unavailable") {
    bindRequestOperation({ outcome: "unavailable" });
    return data({ ...result.data, companyId: storefront.companyId, appearance, content: view, paymentMethods: null }, { status: 404, headers: catalogHeaders });
  }
  return data({ ...result.data, companyId: storefront.companyId, appearance, content: view, paymentMethods: await paymentNames }, { headers: catalogHeaders });
}

export default function CatalogProductPage() {
  const page = useLoaderData<typeof loader>();
  return page.kind === "found"
    ? <FoundProduct page={page} />
    : <CatalogShell appearance={page.appearance} storeName={page.storeName} chrome={page.content}>
      <CatalogUnavailableProduct />
    </CatalogShell>;
}

/** Runs the purchase hook only for a found product, then hands the standard data to the theme's layout. */
function FoundProduct({ page }: Readonly<{ page: Extract<ReturnType<typeof useLoaderData<typeof loader>>, { kind: "found" }> }>) {
  const data = productData(page);
  const purchase = useProductPurchase(page.companyId, data.product);
  const { product: Product } = storefrontLayouts[data.store.appearance.theme];
  return <Product data={data} companyId={page.companyId} purchase={purchase} />;
}

export function ErrorBoundary({ error }: { error: unknown }) {
  if (isRouteErrorResponse(error) && error.status === 404) return <CatalogMessage title="Catálogo no disponible" />;
  return <CatalogLoadError />;
}
