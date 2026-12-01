import type { Money } from "@shared/money";

/** One tier: from `minQuantity` units, every unit of the line costs `unitPrice`. */
export type VolumePrice = Readonly<{ minQuantity: number; unitPrice: Money }>;
/** What a variant costs now. `volumePrices` sorted by `minQuantity`, valid, same currency as `salePrice`. */
export type VariantPricing = Readonly<{ salePrice: Money; volumePrices: readonly VolumePrice[] }>;
