import type { Money } from "@shared/money";
import type { VolumePrice } from "@shared/volume-prices";
import type { VariantId } from "@core/src/features/products/domain/product";

export type CatalogItem = Readonly<{ variantId: VariantId; productName: string; variantAttributes: Readonly<Record<string, string>>; sku: string | null; unitPrice: Money }>;

/** An item of the seller sale: the catalog fields plus the variant's tiers. `CatalogItem` stays free of tiers because it is also the reading, QR and pending item type. */
export type SaleItem = CatalogItem & Readonly<{ volumePrices: readonly VolumePrice[] }>;
