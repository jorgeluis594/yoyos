import { foldedText } from "@shared/comparable-text";
import type { DiscountPeriod, DiscountState } from "@shared/discounts";
import type { Money } from "@shared/money";

export type DiscountKind = "promotion" | "free_delivery";

export type DiscountField = "name" | "value" | "products" | "minimum" | "zones" | "startsOn" | "endsOn" | "percent";

export type DiscountError =
  | Readonly<{ code: "INVALID_DISCOUNT"; field: DiscountField; message: string }>
  | Readonly<{ code: "PRODUCTS_UNAVAILABLE"; productIds: readonly string[]; message: string }>
  | Readonly<{ code: "ZONES_UNAVAILABLE" | "ZONES_SWITCHED_OFF"; zoneIds: readonly string[]; message: string }>
  | Readonly<{ code: "AMOUNT_REACHES_PRICE"; productName: string; price: Money; message: string }>
  | Readonly<{ code: "DISCOUNT_CHANGED" | "DISCOUNT_ENDED" | "DISCOUNT_NOT_FOUND" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export const discountLimits = { name: 60, products: 200, pageSize: 20 } as const;

export const invalid = (field: DiscountField) => ({ code: "INVALID_DISCOUNT", field, message: `Invalid ${field}` }) as const;

/** Names are counted in characters, not UTF-16 units, wherever they are checked. */
export const isNameLength = (name: string) => name.length > 0 && [...name].length <= discountLimits.name;

/** A date such as 2026-13-01 does not parse: `toISOString` would throw on it. */
const isDay = (value: string) => {
  const day = new Date(`${value}T00:00:00.000Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
};

/** A positive amount with at most two decimals that the database can hold. */
export const isAmount = (value: number) => Number.isFinite(value) && value > 0 && value <= 999_999_999.99 && Math.round(value * 100) / 100 === value;

export const sameIds = (left: readonly string[], right: readonly string[]) =>
  left.length === right.length && [...left].sort().join() === [...right].sort().join();

/** The name, trimmed, and the period that both kinds of discount share. `endsOn` null never ends. */
export function parseNameAndDates(input: Readonly<{ name: string; startsOn: string; endsOn: string | null }>):
  | Readonly<{ success: true; data: Readonly<{ name: string; startsOn: string; endsOn: string | null }> }>
  | Readonly<{ success: false; error: DiscountError }> {
  const name = input.name.trim();
  if (!isNameLength(name)) return { success: false, error: invalid("name") };
  if (!isDay(input.startsOn)) return { success: false, error: invalid("startsOn") };
  if (input.endsOn !== null && (!isDay(input.endsOn) || input.endsOn < input.startsOn)) return { success: false, error: invalid("endsOn") };
  return { success: true, data: { name, startsOn: input.startsOn, endsOn: input.endsOn } };
}

export type ListedDiscount = DiscountPeriod & Readonly<{ kind: DiscountKind; id: string; name: string; createdAt: Date }>;

/** Those whose name holds the search anywhere, ignoring case and accents; all of them without a search. */
export function discountsNamed<T extends Readonly<{ name: string }>>(rows: readonly T[], search: string | null): readonly T[] {
  const wanted = search === null ? "" : foldedText(search);
  return wanted === "" ? rows : rows.filter((row) => foldedText(row.name).includes(wanted));
}

const stateOrder: Readonly<Record<DiscountState, number>> = { active: 0, scheduled: 1, off: 2, ended: 3 };

/** Active first, then scheduled, switched off and ended; within each, the newest first. */
export function orderDiscounts<T extends ListedDiscount>(rows: readonly T[], stateOf: (row: T) => DiscountState): readonly (T & Readonly<{ state: DiscountState }>)[] {
  return rows.map((row) => ({ ...row, state: stateOf(row) }))
    .sort((a, b) => stateOrder[a.state] - stateOrder[b.state] || b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
}
