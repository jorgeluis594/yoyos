import { CatalogHomeCategories, CatalogHomeResults, CatalogHomeSearch, CatalogHomeShell } from "@core/app/components/catalog-home-blocks";
import type { HomeLayoutProps } from "@core/app/storefront/layout-types";

export function BoutiqueHome({ data, view }: HomeLayoutProps) {
  return <CatalogHomeShell store={data.store} view={view}>
    <CatalogHomeSearch view={view} />
    <CatalogHomeCategories catalog={data.catalog} view={view} />
    <CatalogHomeResults catalog={data.catalog} view={view} />
  </CatalogHomeShell>;
}
