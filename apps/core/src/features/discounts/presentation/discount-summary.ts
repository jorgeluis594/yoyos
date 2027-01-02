import type { DiscountValue } from "@shared/discounts";
import type { Currency, Money } from "@shared/money";
import { discountLimits, isAmount, isNameLength, parseNameAndDates } from "@core/src/features/discounts/domain/discount";
import { productIdsOf, promotionValue, typedNumber, type FreeDeliveryDraft, type PromotionDraft } from "@core/src/features/discounts/presentation/discount-model";

/** What a form would create, with only what is already complete and valid: anything else is null and has no line. */
export type DiscountSummary = Readonly<{
  name: string | null;
  value: Readonly<{ kind: "reduction"; value: DiscountValue } | { kind: "minimum"; amount: Money }> | null;
  reach: Readonly<{ kind: "products" | "zones"; count: number } | { kind: "all_zones" }> | null;
  dates: SummaryDates | null;
}>;
export type SummaryDates =
  | Readonly<{ kind: "from"; start: string }>
  | Readonly<{ kind: "day"; day: string }>
  | Readonly<{ kind: "range"; start: string; end: string; sharesMonth: boolean; showsYear: boolean }>;

const nameOf = (draft: Readonly<{ name: string }>) => isNameLength(draft.name.trim()) ? draft.name.trim() : null;

/** Without an end only `openEnded` says anything; an end before the start says nothing. */
function datesOf({ startsOn, endsOn }: Readonly<{ startsOn: string; endsOn: string }>, openEnded: boolean): SummaryDates | null {
  if (!parseNameAndDates({ name: "-", startsOn, endsOn: endsOn || null }).success) return null;
  if (endsOn === "") return openEnded ? { kind: "from", start: startsOn } : null;
  if (endsOn === startsOn) return { kind: "day", day: startsOn };
  return { kind: "range", start: startsOn, end: endsOn, sharesMonth: startsOn.slice(0, 7) === endsOn.slice(0, 7), showsYear: startsOn.slice(0, 4) !== endsOn.slice(0, 4) };
}

export function promotionSummary(draft: PromotionDraft, currency: Currency): DiscountSummary {
  const value = promotionValue(draft, currency);
  const count = productIdsOf(draft).length;
  return {
    name: nameOf(draft),
    value: value ? { kind: "reduction", value } : null,
    reach: count > 0 && count <= discountLimits.products ? { kind: "products", count } : null,
    dates: datesOf(draft, false),
  };
}

export function freeDeliverySummary(draft: FreeDeliveryDraft, currency: Currency): DiscountSummary {
  const minimum = typedNumber(draft.minimum);
  return {
    name: nameOf(draft),
    value: isAmount(minimum) ? { kind: "minimum", amount: { amount: minimum, currency } } : null,
    reach: draft.zones === "all" ? { kind: "all_zones" } : draft.zoneIds.length > 0 ? { kind: "zones", count: draft.zoneIds.length } : null,
    dates: datesOf(draft, true),
  };
}
