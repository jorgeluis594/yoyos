import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { CatalogGallery } from "@core/app/components/catalog-gallery";
import { CatalogAddToCart, CatalogBackLink, CatalogProductDescription, CatalogProductSummary, CatalogPurchaseNotice, CatalogQuantityPicker, CatalogVariantPicker } from "@core/app/components/catalog-product-blocks";
import { CatalogShell } from "@core/app/components/catalog-sections";
import { CatalogChatOrder, CatalogPaymentMethods, CatalogUnitPriceCaption } from "@core/app/components/catalog-storefront-blocks";
import type { ProductLayoutProps } from "@core/app/storefront/layout-types";

/** Diamond's product page: the announcement on top, «Precio unitario» over the price, the payment methods line and **Pedir por WhatsApp** under the cart button; no floating chat, since the order button sits next to the purchase. */
export function RosaProduct({ data, companyId, purchase }: ProductLayoutProps) {
  const { store, product, content, paymentMethods } = data;
  return <CatalogShell appearance={store.appearance} storeName={store.name} chrome={content && { announcement: content.announcement, chat: null }} cart={<CatalogCartButton companyId={companyId} />}>
    <CatalogBackLink />
    <article className="grid gap-6 md:grid-cols-2 md:gap-10">
      <CatalogGallery name={product.name} photoUrls={product.photoUrls} />
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <CatalogProductSummary product={product} purchase={purchase} priceCaption={<CatalogUnitPriceCaption />} />
          <CatalogPaymentMethods methods={paymentMethods} />
        </div>
        <CatalogVariantPicker product={product} purchase={purchase} />
        <CatalogQuantityPicker purchase={purchase} />
        <CatalogAddToCart purchase={purchase} />
        {content?.chat && <CatalogChatOrder chat={content.chat} product={product} purchase={purchase} />}
        <CatalogPurchaseNotice purchase={purchase} />
        <CatalogProductDescription product={product} />
      </div>
    </article>
  </CatalogShell>;
}
