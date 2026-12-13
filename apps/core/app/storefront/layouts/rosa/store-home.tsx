import { Fragment } from "react";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { CatalogStoreHomeSearch } from "@core/app/components/catalog-home-blocks";
import { CatalogShell } from "@core/app/components/catalog-sections";
import { useCatalogText } from "@core/app/components/catalog-text";
import { catalogAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import type { StoreHomeLayoutProps } from "@core/app/storefront/layout-types";
import { RosaCarouselSection, RosaCategoryTiles, RosaGridSection, RosaHeader, RosaHero, RosaNewestSection, RosaPageEnd, RosaPromoBanner, RosaSeeAll, RosaTrustStrip } from "@core/app/storefront/layouts/rosa/rosa-blocks";

/** After this many category carousels the client's banner breaks the run of products; with fewer it closes the products. */
const promoAfter = 2;

/**
 * The rosa store home at `/`, an online shop more than a catalog: bar, the brand band with the search and the cart, the banner,
 * category tiles, «Nuevo ingreso», one carousel per category (or «Más productos» when no category has a section) with the promo,
 * **Ver todos los productos**, the trust strip, the footer and, on a phone, the tab bar; a store that offers nothing shows the banner and its empty
 * message instead of the sections. The listing at `/productos` owns filters and pages.
 */
export function RosaStoreHome({ data, companyId, search }: StoreHomeLayoutProps) {
  const text = useCatalogText();
  const { store, content, sections } = data;
  const header = <RosaHeader store={store} banner cart={<CatalogCartButton companyId={companyId} />} search={<CatalogStoreHomeSearch search={search} />} />;
  return <CatalogShell appearance={store.appearance} storeName={store.name} chrome={{ announcement: content.announcement, chat: null }}
    header={header} footer={<RosaPageEnd store={store} companyId={companyId} chat={content.chat} />}>
    <RosaHero hero={content.hero} items={[...sections.newest, ...sections.more]} />
    {sections.newest.length === 0
      ? <p data-store-part="catalog-empty" className="py-12 text-center text-muted-foreground">{text("catalogHome.emptyStore")}</p>
      : <div className="flex flex-col gap-8 pt-3">
      <RosaCategoryTiles sections={sections.sections} />
      <RosaNewestSection title={text("catalogStorefront.newest")} items={sections.newest} />
      {sections.sections.map(({ category, items }, index) => <Fragment key={category.id}>
        <RosaCarouselSection title={category.name} to={catalogAddress({ q: "", categoryId: category.id, page: 1 })} items={items} />
        {index === promoAfter - 1 && <RosaPromoBanner />}
      </Fragment>)}
      {sections.more.length > 0 && <RosaGridSection title={text("rosaStorefront.moreProducts")} items={sections.more} />}
      {sections.sections.length < promoAfter && <RosaPromoBanner />}
      <RosaSeeAll />
      <RosaTrustStrip />
    </div>}
  </CatalogShell>;
}
