import { add, multiply, type Money } from "@shared/money";
import { maxOrderLineQuantity, maxOrderLines } from "@shared/orders-edit";
import { resolveUnitPrice } from "@shared/volume-prices";
import type { ChargeRefusal, SaleVariant } from "@shared/in-store-sale";

/** The availability the catalog caps at: 99 means «99 or more». */
const cappedAt = 99;

export type SaleLine = Readonly<{
  variant: SaleVariant;
  quantity: number;
  /** The real figure the server refused with; `null` while only the capped one of the catalog is known. */
  short: number | null;
  unavailable: boolean;
}>;

export type SaleAction =
  | Readonly<{ type: "add"; variant: SaleVariant }>
  | Readonly<{ type: "quantity"; variantId: string; quantity: number }>
  | Readonly<{ type: "remove"; variantId: string }>
  | Readonly<{ type: "short"; lines: Extract<ChargeRefusal, { code: "INSUFFICIENT_STOCK" }>["lines"] }>
  | Readonly<{ type: "unavailable"; variantId: string }>
  | Readonly<{ type: "repriced"; lines: Extract<ChargeRefusal, { code: "TOTAL_CHANGED" }>["lines"] }>
  | Readonly<{ type: "clear" }>;

export const unitPriceOf = ({ variant, quantity }: SaleLine): Money => resolveUnitPrice({ salePrice: variant.unitPrice, volumePrices: variant.volumePrices }, quantity);

export function amountOf(line: SaleLine): Money {
  const amount = multiply(unitPriceOf(line))(line.quantity);
  return amount.success ? amount.data : unitPriceOf(line);
}

export const unitsOf = (lines: readonly SaleLine[]): number => lines.reduce((units, line) => units + line.quantity, 0);

export function totalOf(lines: readonly SaleLine[], currency: Money["currency"]): Money {
  return lines.reduce<Money>((total, line) => {
    const sum = add(amountOf(line))(total);
    return sum.success ? sum.data : total;
  }, { amount: 0, currency });
}

/** The units there are, when the line asks for more; `null` while it is not known to be short. */
export function shortageOf({ variant, quantity, short }: SaleLine): number | null {
  const available = short ?? (variant.available < cappedAt ? variant.available : null);
  return available !== null && quantity > available ? available : null;
}

/** The new price takes the place of the one that gave the line its old one: the tier its quantity reaches, or the sale price. */
function repriced(line: SaleLine, unitPrice: Money): SaleLine {
  const reached = [...line.variant.volumePrices].filter((tier) => tier.minQuantity <= line.quantity).sort((a, b) => b.minQuantity - a.minQuantity)[0];
  return { ...line, variant: reached
    ? { ...line.variant, volumePrices: line.variant.volumePrices.map((tier) => tier === reached ? { ...tier, unitPrice } : tier) }
    : { ...line.variant, unitPrice } };
}

const bounded = (quantity: number) => Math.min(maxOrderLineQuantity, Math.max(1, quantity));

/** Which limit keeps one more unit of a variant out of the sale, if any. */
export function limitReached(lines: readonly SaleLine[], variantId: string): "lines" | "quantity" | null {
  const line = lines.find((item) => item.variant.variantId === variantId);
  if (line) return line.quantity >= maxOrderLineQuantity ? "quantity" : null;
  return lines.length >= maxOrderLines ? "lines" : null;
}

export function saleReducer(lines: readonly SaleLine[], action: SaleAction): readonly SaleLine[] {
  const change = (variantId: string, apply: (line: SaleLine) => SaleLine) => lines.map((line) => line.variant.variantId === variantId ? apply(line) : line);
  switch (action.type) {
    case "add": {
      // The last product added goes on top, where it is seen.
      const { variantId } = action.variant;
      const line = lines.find((item) => item.variant.variantId === variantId);
      if (!line && lines.length >= maxOrderLines) return lines;
      return [{ variant: action.variant, quantity: bounded((line?.quantity ?? 0) + 1), short: null, unavailable: false },
        ...lines.filter((item) => item !== line)];
    }
    case "quantity": return change(action.variantId, (line) => ({ ...line, quantity: bounded(action.quantity) }));
    case "remove": return lines.filter((line) => line.variant.variantId !== action.variantId);
    case "short": return lines.map((line) => ({ ...line, short: action.lines.find((short) => short.variantId === line.variant.variantId)?.available ?? null }));
    case "unavailable": return change(action.variantId, (line) => ({ ...line, unavailable: true }));
    case "repriced": return lines.map((line) => {
      const priced = action.lines.find((item) => item.variantId === line.variant.variantId);
      return priced ? repriced(line, priced.unitPrice) : line;
    });
    case "clear": return [];
  }
}

export const unitsText = (units: number): string => units >= cappedAt ? `${cappedAt}+` : String(units);

export const unitsInStock = (variants: readonly SaleVariant[]): number => variants.reduce((units, { available }) => units + Math.max(0, available), 0);

/** The lowest price of the variants, and whether they all have it. */
export function priceRange(variants: readonly SaleVariant[]): Readonly<{ from: Money; same: boolean }> {
  const [first, ...rest] = variants.map(({ unitPrice }) => unitPrice);
  const from = rest.reduce((lowest, price) => price.amount < lowest.amount ? price : lowest, first!);
  return { from, same: rest.every((price) => price.amount === first!.amount) };
}
