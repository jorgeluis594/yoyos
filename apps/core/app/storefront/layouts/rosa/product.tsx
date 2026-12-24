import { useRef, type ReactNode } from "react";
import { ChevronDown, ChevronLeft } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router";
import { catalogAddress } from "@core/src/features/catalog/presentation/browse-schemas";
import { CatalogCartButton } from "@core/app/components/catalog-cart";
import { CatalogGallery } from "@core/app/components/catalog-gallery";
import { galleryJumpTarget } from "@core/src/features/catalog/presentation/gallery-jump";
import { CatalogAddToCart, CatalogPurchaseNotice, CatalogQuantityPicker, CatalogVariantPicker, unitCatalogPrice } from "@core/app/components/catalog-product-blocks";
import { CatalogPriceText, CatalogShell, formatCatalogAmount, formatCatalogPrice, headingFont } from "@core/app/components/catalog-sections";
import { CatalogChatOrder, CatalogUnitPriceCaption } from "@core/app/components/catalog-storefront-blocks";
import { useCatalogText } from "@core/app/components/catalog-text";
import { Button } from "@core/app/components/ui/button";
import { ReducedPrice } from "@core/app/components/ui/reduced-price";
import { cn } from "@core/app/lib/utils";
import { resolveUnitPrice, type VolumePrice } from "@shared/volume-prices";
import type { DiscountValue } from "@shared/discounts";
import { promotedUnitPrice } from "@core/src/features/catalog/domain/promoted-catalog";
import type { Money } from "@shared/money";
import type { ProductLayoutProps } from "@core/app/storefront/layout-types";
import { RosaFooter, RosaHeader } from "@core/app/storefront/layouts/rosa/rosa-blocks";

const priceFont = { fontFamily: "var(--store-font-body, inherit)", fontWeight: "var(--store-weight-price, 600)" };

/**
 * The rosa product page: the white header, the gallery, the name large with its categories as chips, «Precio unitario» over the price,
 * options, quantity, **Agregar al carrito** and **Pedir por WhatsApp**, then the description, the payment methods and the shipping note
 * as folding cards. On a phone the cart button with the price stays at the bottom; there is no tab bar, so the purchase leads.
 */
export function RosaProduct({ data, companyId, purchase }: ProductLayoutProps) {
  const text = useCatalogText();
  const { store, product, content, paymentMethods } = data;
  const methods = paymentMethods ?? [];
  // The tiers of the chosen variant, or of the only one; with several variants they show once one is chosen.
  const tiered = purchase.variant ?? (product.variants.length === 1 ? product.variants[0]! : null);
  const tiers = tiered?.volumePrices ?? [];
  const price = purchase.variant ? unitCatalogPrice(resolveUnitPrice({ salePrice: purchase.variant.price, volumePrices: purchase.variant.volumePrices }, purchase.quantity), purchase.variant) : product.price;
  const buying = useRef<HTMLDivElement>(null);
  // With options still to choose, the bar takes the buyer to them instead of looking broken.
  const choose = !purchase.variant && product.attributes.length > 0;
  const stickyAdd = () => {
    if (!choose) return purchase.add();
    const field = buying.current?.querySelector("fieldset");
    field?.scrollIntoView({ behavior: "smooth", block: "center" });
    field?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  };
  return <CatalogShell appearance={store.appearance} storeName={store.name} chrome={content && { announcement: content.announcement, chat: null }}
    header={<RosaHeader store={store} cart={<CatalogCartButton companyId={companyId} />} />}
    footer={<RosaFooter store={store} chat={content?.chat ?? null} className="pb-24 md:pb-0" />}>
    <BackLink />
    <article className="grid gap-6 md:grid-cols-2 md:gap-10">
      <div className="min-w-0 self-start rounded-[var(--radius-card)] bg-card p-3 shadow-sm"><CatalogGallery name={product.name} photoUrls={product.photoUrls} jumpTo={galleryJumpTarget(product, purchase.selection)} /></div>
      <div ref={buying} className="flex flex-col gap-5">
        <div className="flex flex-col gap-3">
          <h1 className="text-3xl leading-tight text-balance [overflow-wrap:anywhere]" style={{ ...headingFont, fontWeight: 700 }}>{product.name}</h1>
          {product.categories.length > 0 && <ul data-store-part="catalog-product-categories" className="flex flex-wrap gap-2">
            {product.categories.map(({ id, name }) => <li key={id}>
              <Link to={catalogAddress({ q: "", categoryId: id, page: 1 })} className="inline-flex min-h-9 items-center rounded-full border border-[var(--link)] bg-card px-3 text-sm hover:bg-accent [overflow-wrap:anywhere]">{name}</Link>
            </li>)}
          </ul>}
          <div className="flex flex-col gap-0.5 pt-1">
            <CatalogUnitPriceCaption />
            <p className="text-3xl" style={priceFont}><CatalogPriceText price={price} /></p>
            {product.soldOut && <p className="text-sm font-medium text-muted-foreground">{text("catalogProduct.soldOut")}</p>}
          </div>
        </div>
        {tiered && tiers.length > 0 && <VolumePrices salePrice={tiered.price} promotions={tiered.promotions} tiers={tiers} quantity={purchase.variant ? purchase.quantity : null} />}
        <CatalogVariantPicker product={product} purchase={purchase} />
        <CatalogQuantityPicker purchase={purchase} />
        <CatalogAddToCart purchase={purchase} />
        {content?.chat && <CatalogChatOrder chat={content.chat} product={product} purchase={purchase} />}
        <CatalogPurchaseNotice purchase={purchase} />
        <div className="flex flex-col gap-3">
          {product.description && <Fold title={text("rosaStorefront.description")} open>{product.description}</Fold>}
          {methods.length > 0 && <Fold part="rosa-payments" title={text("rosaStorefront.payments")} open>{methods.join(" · ")}</Fold>}
          <Fold title={text("rosaStorefront.shipping")} open>{text("rosaStorefront.shippingText")}</Fold>
        </div>
      </div>
    </article>
    <div data-store-part="rosa-sticky-cart" className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <Button type="button" size="lg" className="h-12 w-full" disabled={!choose && (!purchase.variant || purchase.max === 0)} onClick={stickyAdd}>{text("rosaStorefront.stickyAdd", { price: formatCatalogPrice(price, text("catalogDiscounts.from")) })}</Button>
    </div>
  </CatalogShell>;
}

/** «‹ Volver al catálogo» in the link color; back to the list entry when coming from it, so search, pages and scroll come back as they were. */
function BackLink() {
  const text = useCatalogText();
  const navigate = useNavigate();
  const fromCatalog = (useLocation().state as { fromCatalog?: boolean } | null)?.fromCatalog === true;
  const className = "inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-[var(--link)] underline-offset-4 hover:underline";
  const content = <><ChevronLeft aria-hidden="true" className="size-4" />{text("catalogCategories.backToCatalog")}</>;
  return fromCatalog
    ? <button type="button" className={className} onClick={() => navigate(-1)}>{content}</button>
    : <Link to="/" className={className}>{content}</Link>;
}

/**
 * «Precio por cantidad»: the sale price up to the first tier, then each tier, on a white card. `quantity` marks the row the buyer's
 * quantity reaches («Tu precio»); null while no variant is chosen, so nothing is marked.
 */
function VolumePrices({ salePrice, promotions = [], tiers, quantity }: Readonly<{ salePrice: Money; promotions?: readonly DiscountValue[]; tiers: readonly VolumePrice[]; quantity: number | null }>) {
  const text = useCatalogText();
  const rows = [{ from: 1, unitPrice: salePrice }, ...tiers.map((tier) => ({ from: tier.minQuantity, unitPrice: tier.unitPrice }))]
    .map((row, index, all) => ({ ...row, to: index + 1 < all.length ? all[index + 1]!.from - 1 : null }));
  const label = ({ from, to }: { from: number; to: number | null }) => to === null ? text("rosaStorefront.volumeFrom", { from })
    : from === to ? text("rosaStorefront.volumeOne", { count: from }) : text("rosaStorefront.volumeRange", { from, to });
  const reached = (row: { from: number; to: number | null }) => quantity !== null && quantity >= row.from && (row.to === null || quantity <= row.to);
  return <section data-store-part="rosa-volume-prices" aria-labelledby="rosa-volume-title" className="rounded-[var(--radius-card)] bg-card p-4 shadow-sm">
    <h2 id="rosa-volume-title" className="mb-2 font-semibold">{text("rosaStorefront.volumeTitle")}</h2>
    <table className="w-full text-sm">
      <thead className="sr-only"><tr><th scope="col">{text("rosaStorefront.volumeQuantity")}</th><th scope="col">{text("rosaStorefront.volumeUnitPrice")}</th></tr></thead>
      <tbody>
        {rows.map((row) => {
          const current = reached(row);
          return <tr key={row.from} aria-current={current ? "true" : undefined} className={cn("border-t border-border first:border-t-0", current && "bg-accent")}>
            <th scope="row" className="py-2.5 pl-2 text-left font-normal">
              {label(row)}
              {current && <span className="ml-2 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">{text("rosaStorefront.volumeCurrent")}</span>}
            </th>
            <td className={cn("py-2.5 pr-2 text-right font-semibold tabular-nums", current && "text-[var(--link)]")}><RowPrice regular={row.unitPrice} price={promotedUnitPrice(row.unitPrice, promotions)} /></td>
          </tr>;
        })}
      </tbody>
    </table>
  </section>;
}

function RowPrice({ regular, price }: Readonly<{ regular: Money; price: Money }>) {
  const text = useCatalogText();
  if (price.amount >= regular.amount) return formatCatalogAmount(regular);
  const [before, now] = [formatCatalogAmount(regular), formatCatalogAmount(price)];
  return <ReducedPrice className="justify-end" regular={before} price={now} spokenText={text("catalogDiscounts.priceBeforeAndNow", { before, now })} />;
}

/** A white card that folds its text under the title. */
function Fold({ title, open = false, part, children }: Readonly<{ title: string; open?: boolean; part?: string; children: ReactNode }>) {
  return <details data-store-part={part} open={open} className="group rounded-[var(--radius-card)] bg-card shadow-sm">
    <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 font-semibold [&::-webkit-details-marker]:hidden">
      {title}<ChevronDown aria-hidden="true" className="size-5 shrink-0 transition-transform group-open:rotate-180" />
    </summary>
    <div className="px-4 pb-4 text-sm whitespace-pre-line text-muted-foreground">{children}</div>
  </details>;
}
