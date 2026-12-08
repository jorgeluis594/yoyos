import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { CatalogHomeSections, CatalogStoreHomeSearch } from "@core/app/components/catalog-home-blocks";
import { CatalogShell } from "@core/app/components/catalog-sections";
import { CatalogHero } from "@core/app/components/catalog-storefront-blocks";
import type { StoreHomeLayoutProps } from "@core/app/storefront/layout-types";

/** Diamond's store home at `/`: bar, header, hero, search and the sections. It has no category row and no grid; the listing at `/productos` has them. */
export function RosaStoreHome({ data, companyId, search }: StoreHomeLayoutProps) {
  const { store, content, sections } = data;
  return <CatalogShell appearance={store.appearance} storeName={store.name} chrome={content} cart={<CatalogCartButton companyId={companyId} />}>
    {content.hero && <CatalogHero hero={content.hero} />}
    <CatalogStoreHomeSearch search={search} />
    <CatalogHomeSections sections={sections} titleClassName="uppercase tracking-wide" />
  </CatalogShell>;
}
