import { CatalogHomeCategories, CatalogHomeResults, CatalogHomeSearch, CatalogHomeShell } from "@core/app/components/catalog-home-blocks";
import type { HomeLayoutProps } from "@core/app/storefront/layout-types";

/** Diamond's listing at `/productos`: bar, header, search, category row, grid and the floating chat button. It has no hero and no sections; those are the store home's. */
export function RosaHome({ data, view }: HomeLayoutProps) {
  return <CatalogHomeShell store={data.store} view={view} chrome={data.content}>
    <CatalogHomeSearch view={view} />
    <CatalogHomeCategories catalog={data.catalog} view={view} />
    <CatalogHomeResults catalog={data.catalog} view={view} />
  </CatalogHomeShell>;
}
