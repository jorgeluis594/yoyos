import { priceLine, type DiscountValue } from "@shared/discounts";
import type { Currency, Money } from "@shared/money";
import type { VolumePrice } from "@shared/volume-prices";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

/** Public read model: never carries SKU, purchase price, stock quantity or QR. */
/** `volumePrices`: the variant's tiers sorted by minimum quantity, empty when it has none. */
/** `photoIndex`: position of the variant's chosen photo in `CatalogProduct.photoUrls` (resolved photos only), null without one. */
export type CatalogVariant = Readonly<{ id: VariantId; attributes: Readonly<Record<string, string>>; price: Money; maxQuantity: number; volumePrices: readonly VolumePrice[]; photoIndex: number | null;
  /** The values of the promotions active today, without their name or dates; absent when there is none. `price` and the tiers stay regular. */
  promotions?: readonly DiscountValue[] }>;
/** `amount` is what is charged; `regular` is the price it had before a promotion, absent when none takes anything off. */
export type CatalogPrice = Readonly<{ kind: "single" | "from"; amount: Money; regular?: Money }>;
export type CatalogAttribute = Readonly<{ name: string; values: readonly string[] }>;
export type CatalogProduct = Readonly<{
  id: ProductId;
  name: string;
  description: string | null;
  /** Every photo in saved order, primary first; photos whose URL cannot be resolved are left out. */
  photoUrls: readonly string[];
  price: CatalogPrice;
  soldOut: boolean;
  attributes: readonly CatalogAttribute[];
  variants: readonly CatalogVariant[];
  /** Every category in assignment order; empty when the product has none. */
  categories: readonly CatalogProductCategory[];
}>;
export type CatalogProductCategory = Readonly<{ id: CategoryId; name: string }>;
/** List card: the list never sends variants, so no stock-derived quantity reaches it. */
export type CatalogCard = Pick<CatalogProduct, "id" | "name" | "price" | "soldOut"> & Readonly<{ imageUrl: string | null }>;
/** A card as the products read it, with every regular price of its variants, so the catalog can apply promotions before it is sent. */
export type ListedCatalogCard = CatalogCard & Readonly<{ variantPrices: readonly Money[] }>;

export type StoredCatalogOption = Readonly<{ name: string; values: readonly string[] }>;
export type StoredCatalogVariant = Readonly<{ id: VariantId; attributes: Readonly<Record<string, string>>; salePrice: number; stock: number;
  /** The variant's chosen photo, one of the product's photos. */
  photoId: ImageId | null;
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[] }>;
export type StoredCatalogProduct = Readonly<{
  id: ProductId; name: string; description: string | null; photoIds: readonly ImageId[]; currency: Currency;
  /** Options in saved order with their values in saved order, including values no active variant uses. */
  options: readonly StoredCatalogOption[];
  /** Active variants only. */
  variants: readonly [StoredCatalogVariant, ...StoredCatalogVariant[]];
  categories: readonly CatalogProductCategory[];
}>;
/** List card computed in SQL over active variants, so the list never loads variant rows. */
export type StoredCatalogCard = Readonly<{
  id: ProductId; name: string; imageId: ImageId | null; currency: Currency;
  /** The distinct sale prices of the active variants. */
  prices: readonly number[]; soldOut: boolean;
}>;

export const maxCartQuantity = 99;

/** What one unit costs with the best of these promotions, by the same engine that prices the order. */
export function promotedUnitPrice(regular: Money, promotions: readonly DiscountValue[]): Money {
  return priceLine({ regularUnitPrice: regular, promotions: promotions.map((value, index) => ({ id: String(index), name: "", value })), manual: null }).unitPrice;
}

/** The lowest price charged among the variants; with a promotion, `regular` is the price of the variant that gives it. */
function catalogPrice(regulars: readonly Money[], promotions: readonly DiscountValue[]): CatalogPrice {
  const priced = regulars.map((regular) => ({ regular, price: promotedUnitPrice(regular, promotions) }))
    .sort((a, b) => a.price.amount - b.price.amount || a.regular.amount - b.regular.amount);
  const lowest = priced[0]!;
  const kind = priced.every(({ price }) => price.amount === lowest.price.amount) ? "single" : "from";
  return { kind, amount: lowest.price, ...lowest.price.amount < lowest.regular.amount ? { regular: lowest.regular } : {} };
}

/** The card the buyer gets: reduced price and nothing else of the variants. */
export const promoteCard = ({ variantPrices, ...card }: ListedCatalogCard, promotions: readonly DiscountValue[]): CatalogCard =>
  ({ ...card, price: catalogPrice(variantPrices, promotions) });

export function promoteProduct(product: CatalogProduct, promotions: readonly DiscountValue[]): CatalogProduct {
  if (!promotions.length) return product;
  return { ...product, price: catalogPrice(product.variants.map((variant) => variant.price), promotions),
    variants: product.variants.map((variant) => ({ ...variant, promotions })) };
}

/** `urls` holds the resolved photos; `photoUrls` keeps the saved order and leaves out the unresolved ones. */
export function toCatalogProduct(product: StoredCatalogProduct, urls: ReadonlyMap<ImageId, string>): CatalogProduct {
  const { currency } = product;
  const resolvedIds = product.photoIds.filter((id) => urls.has(id));
  const photoUrls = resolvedIds.map((id) => urls.get(id)!);
  const photoIndexOf = (photoId: ImageId | null) => { const index = photoId === null ? -1 : resolvedIds.indexOf(photoId); return index < 0 ? null : index; };
  const variants = product.variants.map((variant) => ({ id: variant.id, attributes: variant.attributes,
    price: { amount: variant.salePrice, currency }, maxQuantity: Math.min(variant.stock, maxCartQuantity),
    photoIndex: photoIndexOf(variant.photoId),
    volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { amount: tier.unitPrice, currency } })) }));
  const attributes = product.options
    .map(({ name, values }) => ({ name, values: values.filter((value) => product.variants.some((variant) => variant.attributes[name] === value)) }))
    .filter(({ values }) => values.length > 0);
  return {
    id: product.id, name: product.name, description: product.description, photoUrls,
    price: catalogPrice(variants.map((variant) => variant.price), []),
    soldOut: variants.every((variant) => variant.maxQuantity === 0),
    attributes,
    variants,
    categories: product.categories,
  };
}

export function toCatalogCard(card: StoredCatalogCard, imageUrl: string | null): ListedCatalogCard {
  const variantPrices = card.prices.map((amount) => ({ amount, currency: card.currency }));
  return { id: card.id, name: card.name, imageUrl, soldOut: card.soldOut, price: catalogPrice(variantPrices, []), variantPrices };
}
