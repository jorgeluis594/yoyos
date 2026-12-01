/** Volume price rule shared by core, web and mobile. Pure: no transport schema, no app imports. */

import Decimal from "decimal.js";
import type { Money } from "@shared/money";

export const volumePriceLimits = { maxTiers: 5, minQuantity: 2, maxQuantity: 9_999 } as const;

/** Same ceiling as the sale price of a variant in core's products validation. */
export const maxVolumeUnitPrice = 999_999_999.99;

/** One tier: from `minQuantity` units, every unit of the line costs `unitPrice`. */
export type VolumePrice = Readonly<{ minQuantity: number; unitPrice: Money }>;
/** What a variant costs now. `volumePrices` sorted by `minQuantity`, valid, same currency as `salePrice`. */
export type VariantPricing = Readonly<{ salePrice: Money; volumePrices: readonly VolumePrice[] }>;

/** How the line exists before this change, with what is known of its variant now. A new line cannot exist without pricing. */
export type LineBasis =
  | Readonly<{ kind: "new"; pricing: VariantPricing }>
  /** `pricing` null: the variant's current pricing is unknown or not read (lowered line of a variant the read did not return). */
  | Readonly<{ kind: "kept"; unitPrice: Money; quantity: number; pricing: VariantPricing | null }>;

/** The price of the tier with the highest minimum `quantity` reaches; below the first tier, the sale price. */
export function resolveUnitPrice(pricing: VariantPricing, quantity: number): Money {
  let reached: VolumePrice | null = null;
  for (const tier of pricing.volumePrices) {
    if (tier.minQuantity <= quantity && (reached === null || tier.minQuantity > reached.minQuantity)) reached = tier;
  }
  return reached === null ? pricing.salePrice : reached.unitPrice;
}

/**
 * The single line rule. new → resolveUnitPrice(pricing). kept with the same quantity → the stored unit price.
 * kept with another quantity → resolveUnitPrice(pricing) when `pricing` has tiers, the stored unit price otherwise.
 * Total: every caller gets a price; "variant not available" is decided by the caller before building the basis.
 */
export function resolveLineUnitPrice(basis: LineBasis, quantity: number): Money {
  if (basis.kind === "new") return resolveUnitPrice(basis.pricing, quantity);
  if (basis.quantity === quantity) return basis.unitPrice;
  return basis.pricing !== null && basis.pricing.volumePrices.length > 0 ? resolveUnitPrice(basis.pricing, quantity) : basis.unitPrice;
}

export type VolumePriceIssueReason =
  | "REQUIRED" // one field of the row empty («Completa la cantidad y el precio.»)
  | "INVALID_MIN_QUANTITY" // not an integer in 2..9,999
  | "DUPLICATE_MIN_QUANTITY"
  | "INVALID_PRICE" // ≤ 0 or above 999,999,999.99
  | "INVALID_PRECISION" // more than 2 decimals
  | "NOT_BELOW_SALE_PRICE"
  | "NOT_DECREASING"
  | "TOO_MANY_VOLUME_PRICES";
export type VolumePriceRow = Readonly<{ minQuantity: number | null; unitPrice: number | null }>;
export type VolumePriceIssue = Readonly<{
  tierIndex: number | null; // null for TOO_MANY_VOLUME_PRICES
  field: "minQuantity" | "unitPrice" | null;
  reason: VolumePriceIssueReason;
  /** For NOT_DECREASING: the tier it must be cheaper than. For NOT_BELOW_SALE_PRICE: the sale price. */
  reference?: Readonly<{ minQuantity: number | null; unitPrice: number }>;
}>;

type ValidTier = Readonly<{ index: number; minQuantity: number; unitPrice: number }>;

function isValidMinQuantity(value: number): boolean {
  return Number.isInteger(value) && value >= volumePriceLimits.minQuantity && value <= volumePriceLimits.maxQuantity;
}

function priceReason(value: number): VolumePriceIssueReason | null {
  if (!Number.isFinite(value) || value <= 0 || value > maxVolumeUnitPrice) return "INVALID_PRICE";
  return new Decimal(value).decimalPlaces() > 2 ? "INVALID_PRECISION" : null;
}

/**
 * Every issue at once, in row order. Rows with both fields null are ignored. `salePrice` null skips NOT_BELOW_SALE_PRICE
 * (the panel with an empty sale price). DUPLICATE marks the later row; NOT_DECREASING marks the higher minimum, comparing after sorting by minimum.
 */
export function checkVolumePrices(rows: readonly VolumePriceRow[], salePrice: number | null): readonly VolumePriceIssue[] {
  const issues: VolumePriceIssue[] = [];
  const filled = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.minQuantity !== null || row.unitPrice !== null);
  const seen = new Set<number>();
  const valid: ValidTier[] = [];

  for (const { row, index } of filled) {
    const { minQuantity, unitPrice } = row;
    let minOk = false;
    let priceOk = false;
    if (minQuantity === null) issues.push({ tierIndex: index, field: "minQuantity", reason: "REQUIRED" });
    else if (!isValidMinQuantity(minQuantity)) issues.push({ tierIndex: index, field: "minQuantity", reason: "INVALID_MIN_QUANTITY" });
    else if (seen.has(minQuantity)) issues.push({ tierIndex: index, field: "minQuantity", reason: "DUPLICATE_MIN_QUANTITY" });
    else {
      seen.add(minQuantity);
      minOk = true;
    }
    if (unitPrice === null) issues.push({ tierIndex: index, field: "unitPrice", reason: "REQUIRED" });
    else {
      const reason = priceReason(unitPrice);
      if (reason !== null) issues.push({ tierIndex: index, field: "unitPrice", reason });
      else if (salePrice !== null && unitPrice >= salePrice) {
        issues.push({ tierIndex: index, field: "unitPrice", reason: "NOT_BELOW_SALE_PRICE", reference: { minQuantity: null, unitPrice: salePrice } });
      } else priceOk = true;
    }
    if (minOk && priceOk && minQuantity !== null && unitPrice !== null) valid.push({ index, minQuantity, unitPrice });
  }

  const byMinimum = [...valid].sort((a, b) => a.minQuantity - b.minQuantity);
  for (let i = 1; i < byMinimum.length; i += 1) {
    const lower = byMinimum[i - 1];
    const higher = byMinimum[i];
    if (higher.unitPrice >= lower.unitPrice) {
      issues.push({ tierIndex: higher.index, field: "unitPrice", reason: "NOT_DECREASING", reference: { minQuantity: lower.minQuantity, unitPrice: lower.unitPrice } });
    }
  }

  const rowOrder = (issue: VolumePriceIssue) => issue.tierIndex ?? Number.POSITIVE_INFINITY;
  const sorted = issues
    .map((issue, position) => ({ issue, position }))
    .sort((a, b) => rowOrder(a.issue) - rowOrder(b.issue) || a.position - b.position)
    .map(({ issue }) => issue);
  if (filled.length > volumePriceLimits.maxTiers) sorted.push({ tierIndex: null, field: null, reason: "TOO_MANY_VOLUME_PRICES" });
  return sorted;
}

/** The first tier (lowest minimum, highest price) the sale price is not above, or null. Drives SALE_PRICE_NOT_ABOVE_VOLUME_PRICE and the editors' marks. */
export function salePriceConflict(
  salePrice: number,
  volumePrices: readonly Readonly<{ minQuantity: number; unitPrice: number }>[],
): Readonly<{ minQuantity: number; unitPrice: number }> | null {
  const byMinimum = [...volumePrices].sort((a, b) => a.minQuantity - b.minQuantity);
  return byMinimum.find((tier) => salePrice <= tier.unitPrice) ?? null;
}
