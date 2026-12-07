import { CatalogHomeCategories, CatalogHomeResults, CatalogHomeSearch, CatalogHomeSections, CatalogHomeShell } from "@core/app/components/catalog-home-blocks";
import { CatalogHero } from "@core/app/components/catalog-storefront-blocks";
import type { HomeLayoutProps } from "@core/app/storefront/layout-types";

/** Diamond's home: bar, header, hero (bare `/` only), search, row, then the sections or today's grid. Uppercase section titles are this layout's. */
export function RosaHome({ data, view }: HomeLayoutProps) {
  const { front, content, catalog } = data;
  const sections = front.kind === "front" && view.kind === "live" ? front.sections : null;
  return <CatalogHomeShell store={data.store} view={view} chrome={content}>
    {front.kind === "front" && content?.hero && <CatalogHero hero={content.hero} />}
    <CatalogHomeSearch view={view} />
    <CatalogHomeCategories catalog={catalog} view={view} allTarget={sections || (front.kind === "listing" && front.sectionsHome) ? "sections" : "filter"} />
    {sections ? <CatalogHomeSections sections={sections} titleClassName="uppercase tracking-wide" /> : <CatalogHomeResults catalog={catalog} view={view} />}
  </CatalogHomeShell>;
}
