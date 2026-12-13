import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { CatalogGallery } from "@core/app/components/catalog-gallery";
import { galleryJumpTarget } from "@core/src/features/catalog/presentation/gallery-jump";
import { CatalogAddToCart, CatalogBackLink, CatalogProductDescription, CatalogProductSummary, CatalogPurchaseNotice, CatalogQuantityPicker, CatalogVariantPicker } from "@core/app/components/catalog-product-blocks";
import { CatalogShell } from "@core/app/components/catalog-sections";
import type { ProductLayoutProps } from "@core/app/storefront/layout-types";

export function BoutiqueProduct({ data, companyId, purchase }: ProductLayoutProps) {
  const { store, product } = data;
  return <CatalogShell appearance={store.appearance} storeName={store.name} cart={<CatalogCartButton companyId={companyId} />}>
    <CatalogBackLink />
    <article className="grid gap-6 md:grid-cols-2 md:gap-10">
      <CatalogGallery name={product.name} photoUrls={product.photoUrls} jumpTo={galleryJumpTarget(product, purchase.selection)} />
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <CatalogProductSummary product={product} purchase={purchase} />
        </div>
        <CatalogVariantPicker product={product} purchase={purchase} />
        <CatalogQuantityPicker purchase={purchase} />
        <CatalogAddToCart purchase={purchase} />
        <CatalogPurchaseNotice purchase={purchase} />
        <CatalogProductDescription product={product} />
      </div>
    </article>
  </CatalogShell>;
}
