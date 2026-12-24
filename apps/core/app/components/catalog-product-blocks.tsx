import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { optionState } from "@core/src/features/catalog/presentation/variant-selection";
import { promotedUnitPrice } from "@core/src/features/catalog/domain/promoted-catalog";
import type { CatalogPrice, CatalogProduct } from "@core/src/features/products/domain/catalog-product";
import type { Money } from "@shared/money";
import { CatalogProductCategories, useCatalogText } from "@core/app/components/catalog-categories";
import { CatalogPriceText, headingFont } from "@core/app/components/catalog-sections";
import { Button } from "@core/app/components/ui/button";
import type { ProductPurchase } from "@core/app/storefront/use-product-purchase";

const priceFont = { fontFamily: "var(--store-font-body, inherit)", fontWeight: "var(--store-weight-price, 600)" };

/** Returns to the list entry when coming from it, so search, pages and scroll come back as they were. */
export function CatalogBackLink() {
  const text = useCatalogText();
  const location = useLocation();
  const navigate = useNavigate();
  const fromCatalog = (location.state as { fromCatalog?: boolean } | null)?.fromCatalog === true;
  return <Button asChild={!fromCatalog} variant="ghost" className="self-start" onClick={fromCatalog ? () => navigate(-1) : undefined}>
    {fromCatalog ? <span>{text("catalogCategories.backToCatalog")}</span> : <Link to="/">{text("catalogCategories.backToCatalog")}</Link>}
  </Button>;
}

/** The price of one unit of a variant, with its regular price when a promotion takes something off. */
export function unitCatalogPrice(regular: Money, variant: Readonly<{ promotions?: CatalogProduct["variants"][number]["promotions"] }>): CatalogPrice {
  const amount = promotedUnitPrice(regular, variant.promotions ?? []);
  return { kind: "single", amount, ...amount.amount < regular.amount ? { regular } : {} };
}

/** Name, categories, price (of the selected variant when there is one) and «Agotado». */
export function CatalogProductSummary({ product, purchase, priceCaption }: Readonly<{ product: CatalogProduct; purchase: ProductPurchase; priceCaption?: ReactNode }>) {
  const text = useCatalogText();
  const { variant } = purchase;
  return <>
    <h1 className="text-2xl font-semibold text-balance" style={headingFont}>{product.name}</h1>
    <CatalogProductCategories categories={product.categories} />
    {priceCaption}
    <p className="text-xl font-semibold" style={priceFont}><CatalogPriceText price={variant ? unitCatalogPrice(variant.price, variant) : product.price} /></p>
    {product.soldOut && <p className="text-sm font-medium text-muted-foreground">{text("catalogProduct.soldOut")}</p>}
  </>;
}

/** One fieldset per attribute; a product with a single variant offers none. */
export function CatalogVariantPicker({ product, purchase }: Readonly<{ product: CatalogProduct; purchase: ProductPurchase }>) {
  const text = useCatalogText();
  const { selection, select } = purchase;
  if (product.variants.length <= 1) return null;
  return <>{product.attributes.map(({ name, values }) => <fieldset key={name} className="flex flex-col gap-2">
    <legend className="mb-2 text-sm font-medium">{name}{selection[name] ? `: ${selection[name]}` : ""}</legend>
    <div className="flex flex-wrap gap-2">
      {values.map((value) => {
        const state = optionState(product, selection, name, value);
        return <Button key={value} type="button" variant={selection[name] === value ? "default" : "outline"} aria-pressed={selection[name] === value}
          disabled={state !== "available"} onClick={() => select(name, value)}>
          {value}{state === "sold_out" && text("catalogProduct.optionSoldOut")}
        </Button>;
      })}
    </div>
  </fieldset>)}</>;
}

export function CatalogQuantityPicker({ purchase }: Readonly<{ purchase: ProductPurchase }>) {
  const text = useCatalogText();
  const { quantity, max, setQuantity } = purchase;
  return <div className="flex items-center gap-3">
    <span className="text-sm font-medium" id="quantity-label">{text("catalogProduct.quantity")}</span>
    <div data-store-part="catalog-quantity" className="flex items-center rounded-[var(--radius-control)] border" role="group" aria-labelledby="quantity-label">
      <Button type="button" variant="ghost" size="icon" aria-label={text("catalogProduct.removeOne")} disabled={quantity <= 1} onClick={() => setQuantity(quantity - 1)}>−</Button>
      <output className="w-8 text-center tabular-nums" aria-live="polite">{quantity}</output>
      <Button type="button" variant="ghost" size="icon" aria-label={text("catalogProduct.addOne")} disabled={quantity >= max} onClick={() => setQuantity(quantity + 1)}>+</Button>
    </div>
  </div>;
}

export function CatalogAddToCart({ purchase }: Readonly<{ purchase: ProductPurchase }>) {
  const text = useCatalogText();
  return <Button type="button" size="lg" className="h-11" disabled={!purchase.variant || purchase.max === 0} onClick={purchase.add}>{text("catalogProduct.addToCart")}</Button>;
}

export function CatalogPurchaseNotice({ purchase }: Readonly<{ purchase: ProductPurchase }>) {
  return <p role="status" data-store-part="catalog-notice" className="text-sm font-medium has-[span:empty]:hidden"><span key={purchase.notice.id}>{purchase.notice.text}</span></p>;
}

export function CatalogProductDescription({ product }: Readonly<{ product: CatalogProduct }>) {
  return product.description ? <p className="whitespace-pre-line text-muted-foreground">{product.description}</p> : null;
}

/** «Este producto ya no está disponible», common to every theme inside the shell. */
export function CatalogUnavailableProduct() {
  const text = useCatalogText();
  return <section className="flex flex-col items-start gap-4 py-6">
    <h1 className="text-2xl font-semibold" style={headingFont}>{text("catalogProduct.unavailable")}</h1>
    <Button asChild><Link to="/">{text("catalogCategories.backToCatalog")}</Link></Button>
  </section>;
}
