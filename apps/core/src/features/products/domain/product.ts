import type { Currency, Money } from "@shared/money";
import type { VolumePrice } from "@shared/volume-prices";

export type ProductId = string & { readonly __brand: "ProductId" };
export type VariantId = string & { readonly __brand: "VariantId" };
export type ImageId = string & { readonly __brand: "ImageId" };

/** Ordered image ids of a product; position 0 is the primary. At most productPhotoLimits.maxPhotos, no repeats. */
export type ProductPhotos = readonly ImageId[] & { readonly __brand: "ProductPhotos" };

export type OptionId = string & { readonly __brand: "OptionId" };
export type OptionValueId = string & { readonly __brand: "OptionValueId" };
export type OptionText = string & { readonly __brand: "OptionText" };
export type VariantStatus = "active" | "inactive";

/** `photoIds` are the value's own ordered photos: at most the limit, no repeats, and never an image of the product's general list or of another value. */
export type ProductOptionValue = Readonly<{ id: OptionValueId; name: OptionText; photoIds: ProductPhotos }>;
export type ProductOption = Readonly<{ id: OptionId; name: OptionText; values: readonly [ProductOptionValue, ...ProductOptionValue[]] }>;
export type ProductStock = Readonly<{ variantId: VariantId; quantity: number }>;
/** A tier as the request sends it; core checks it with shared/volume-prices.ts when it starts writing tiers. */
export type RawVolumePrice = Readonly<{ minQuantity: number; unitPrice: number }>;
export type ProductVariant = Readonly<{
  id: VariantId;
  productId: ProductId;
  combination: Readonly<Record<OptionId, OptionValueId>>;
  sku?: string;
  salePrice: Money;
  /** Sorted by minimum quantity; at most volumePriceLimits.maxTiers, all in the product's currency. */
  volumePrices: readonly VolumePrice[];
  purchasePrice?: Money;
  qrCode: string;
  status: VariantStatus;
  stock: ProductStock;
}>;
export type Product = Readonly<{
  id: ProductId;
  name: string;
  description?: string;
  photoIds: ProductPhotos;
  currency: Currency;
  qrCode: string;
  status: "active";
  /** The seller hides the product from buyers: the public catalog and message reading. The seller still sells it. */
  hidden: boolean;
  createdAt: Date;
  updatedAt: Date;
  structureVersion: number;
  options: readonly ProductOption[];
  variants: readonly [ProductVariant, ...ProductVariant[]];
}>;
