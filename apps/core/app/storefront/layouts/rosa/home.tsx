import { CatalogHomeCategories, CatalogHomeResults, CatalogHomeSearch, CatalogHomeShell } from "@core/app/components/catalog-home-blocks";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { useCatalogText } from "@core/app/components/catalog-text";
import type { HomeLayoutProps } from "@core/app/storefront/layout-types";
import { RosaHeader, RosaListingBand, RosaPageEnd, RosaTileCard } from "@core/app/storefront/layouts/rosa/rosa-blocks";

/**
 * The rosa listing at `/productos`: bar, the white header, a pink band with the breadcrumb, the title (the category's name when one
 * is applied) and the search, then the category chips, the product count, the white cards, the pages, the footer and the phone's
 * tab bar. The editor preview keeps only the catalog.
 */
export function RosaHome({ data, view }: HomeLayoutProps) {
  const text = useCatalogText();
  const { store, catalog, content } = data;
  if (view.kind === "preview") return <CatalogHomeShell store={store} view={view} chrome={content}>
    <CatalogHomeSearch view={view} />
    <CatalogHomeResults catalog={catalog} view={view} />
  </CatalogHomeShell>;
  const title = catalog.active?.name ?? text("rosaStorefront.listingTitle");
  const count = catalog.active?.count ?? catalog.total;
  const header = <RosaHeader store={store} cart={<CatalogCartButton companyId={view.companyId} />}
    below={<RosaListingBand title={title} category={catalog.active}><CatalogHomeSearch view={view} /></RosaListingBand>} />;
  return <CatalogHomeShell store={store} view={view} chrome={content && { announcement: content.announcement, chat: null }}
    header={header} footer={<RosaPageEnd store={store} companyId={view.companyId} chat={content?.chat ?? null} />}>
    <CatalogHomeCategories catalog={catalog} view={view} />
    {!catalog.q && count > 0 && <p data-store-part="rosa-count" className="text-sm text-muted-foreground">{text("rosaStorefront.productCount", { count })}</p>}
    <CatalogHomeResults catalog={catalog} view={view} Card={RosaTileCard} />
  </CatalogHomeShell>;
}
