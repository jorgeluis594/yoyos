import type { Currency, Money } from "@shared/money";
import type { VolumePrice } from "@shared/volume-prices";
import type { CategoryId } from "@core/src/features/products/domain/category";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";

/** Public read model: never carries SKU, purchase price, stock quantity or QR. */
/** `volumePrices`: the variant's tiers sorted by minimum quantity, empty when it has none. */
export type CatalogVariant = Readonly<{ id: VariantId; attributes: Readonly<Record<string, string>>; price: Money; maxQuantity: number; volumePrices: readonly VolumePrice[] }>;
export type CatalogAttribute = Readonly<{ name: string; values: readonly string[] }>;
export type CatalogProduct = Readonly<{
  id: ProductId;
  name: string;
  description: string | null;
  /** Every photo in saved order, primary first; photos whose URL cannot be resolved are left out. */
  photoUrls: readonly string[];
  /** Photos of the shown option values: only values with at least one resolved photo, options then values in saved order. */
  valuePhotos: readonly CatalogValuePhotos[];
  price: Readonly<{ kind: "single" | "from"; amount: Money }>;
  soldOut: boolean;
  attributes: readonly CatalogAttribute[];
  variants: readonly CatalogVariant[];
  /** Every category in assignment order; empty when the product has none. */
  categories: readonly CatalogProductCategory[];
}>;
export type CatalogValuePhotos = Readonly<{ option: string; value: string; photoUrls: readonly string[] }>;
export type CatalogProductCategory = Readonly<{ id: CategoryId; name: string }>;
/** List card: the list never sends variants, so no stock-derived quantity reaches it. */
export type CatalogCard = Pick<CatalogProduct, "id" | "name" | "price" | "soldOut"> & Readonly<{ imageUrl: string | null }>;

export type StoredCatalogValue = Readonly<{ name: string; photoIds: readonly ImageId[] }>;
export type StoredCatalogOption = Readonly<{ name: string; values: readonly StoredCatalogValue[] }>;
export type StoredCatalogVariant = Readonly<{ id: VariantId; attributes: Readonly<Record<string, string>>; salePrice: number; stock: number;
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
  id: ProductId; name: string; imageId: ImageId | null; currency: Currency; minPrice: number; maxPrice: number; soldOut: boolean;
}>;

export const maxCartQuantity = 99;

/** `valueUrls` resolves the value photo ids; an id missing from it did not resolve and is left out. */
export function toCatalogProduct(product: StoredCatalogProduct, photoUrls: readonly string[], valueUrls: ReadonlyMap<ImageId, string> = new Map()): CatalogProduct {
  const { currency } = product;
  const amounts = product.variants.map((variant) => variant.salePrice);
  const lowest = Math.min(...amounts);
  const variants = product.variants.map((variant) => ({ id: variant.id, attributes: variant.attributes,
    price: { amount: variant.salePrice, currency }, maxQuantity: Math.min(variant.stock, maxCartQuantity),
    volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: { amount: tier.unitPrice, currency } })) }));
  const shown = product.options
    .map(({ name, values }) => ({ name, values: values.filter((value) => product.variants.some((variant) => variant.attributes[name] === value.name)) }))
    .filter(({ values }) => values.length > 0);
  const attributes = shown.map(({ name, values }) => ({ name, values: values.map((value) => value.name) }));
  const valuePhotos = shown.flatMap(({ name, values }) => values.flatMap((value) => {
    const urls = value.photoIds.flatMap((id) => valueUrls.get(id) ?? []);
    return urls.length ? [{ option: name, value: value.name, photoUrls: urls }] : [];
  }));
  return {
    id: product.id, name: product.name, description: product.description, photoUrls, valuePhotos,
    price: { kind: amounts.every((amount) => amount === lowest) ? "single" : "from", amount: { amount: lowest, currency } },
    soldOut: variants.every((variant) => variant.maxQuantity === 0),
    attributes,
    variants,
    categories: product.categories,
  };
}

export const toCatalogCard = (card: StoredCatalogCard, imageUrl: string | null): CatalogCard => ({ id: card.id, name: card.name, imageUrl, soldOut: card.soldOut,
  price: { kind: card.minPrice === card.maxPrice ? "single" : "from", amount: { amount: card.minPrice, currency: card.currency } } });

/** The value photo ids worth resolving: only values an active variant uses are shown, so only those cost a lookup. */
export function shownValuePhotoIds(product: StoredCatalogProduct): readonly ImageId[] {
  return product.options.flatMap(({ name, values }) => values
    .filter((value) => product.variants.some((variant) => variant.attributes[name] === value.name))
    .flatMap((value) => value.photoIds));
}
