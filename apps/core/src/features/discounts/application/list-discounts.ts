import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState, type DiscountState } from "@shared/discounts";
import { discountLimits, discountsNamed, orderDiscounts, type DiscountError, type ListedDiscount } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";

export type DiscountListCriteria = Readonly<{ search: string | null; state: DiscountState | null; page: number }>;

export type DiscountRow = Readonly<{ state: DiscountState; orders: number }> & (
  | Readonly<{ kind: "promotion"; promotion: StoredPromotion; unreachedProducts: number }>
  | Readonly<{ kind: "free_delivery"; freeDelivery: StoredFreeDelivery }>);

export type DiscountPage = Readonly<{
  rows: readonly DiscountRow[]; page: number; pages: number;
  /** What the list holds with the search and the state. */
  total: number;
  /** What it would hold with each state and the same search. */
  counts: Readonly<Record<DiscountState, number>>;
  /** The business has no discount at all. */
  isEmpty: boolean;
}>;

export type ListDiscountsDependencies = Readonly<{
  /** Id, name, period and creation of every discount of the company, both kinds. */
  readSummaries: () => Promise<Result<readonly ListedDiscount[], DiscountError>>;
  readPromotions: (ids: readonly string[]) => Promise<Result<readonly StoredPromotion[], DiscountError>>;
  readFreeDeliveries: (ids: readonly string[]) => Promise<Result<readonly StoredFreeDelivery[], DiscountError>>;
  /** For each amount promotion that some price does not reach, how many of its products; one query for all. */
  countUnreachedProducts: (promotionIds: readonly string[]) => Promise<Result<ReadonlyMap<string, number>, DiscountError>>;
  /** How many orders used each discount. An id without orders has no entry. */
  countOrders: (ids: Readonly<{ promotionIds: readonly string[]; freeDeliveryIds: readonly string[] }>) =>
    Promise<Result<Readonly<{ promotions: ReadonlyMap<string, number>; freeDeliveries: ReadonlyMap<string, number> }>, DiscountError>>;
  today: () => string;
}>;

/** The state is decided here, not in SQL, so the rule lives in one place; only the page's details are loaded. */
export async function listDiscounts({ search, state, page }: DiscountListCriteria, deps: ListDiscountsDependencies): Promise<Result<DiscountPage, DiscountError>> {
  const summaries = await deps.readSummaries();
  if (!summaries.success) return summaries;
  const today = deps.today();
  const ordered = orderDiscounts(discountsNamed(summaries.data, search), (row) => discountState(row, today));
  const counts: Record<DiscountState, number> = { active: 0, scheduled: 0, off: 0, ended: 0 };
  for (const row of ordered) counts[row.state] += 1;
  const matching = state === null ? ordered : ordered.filter((row) => row.state === state);
  const pages = Math.max(1, Math.ceil(matching.length / discountLimits.pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const shown = matching.slice((current - 1) * discountLimits.pageSize, current * discountLimits.pageSize);
  const idsOf = (kind: ListedDiscount["kind"]) => shown.filter((row) => row.kind === kind).map((row) => row.id);
  const [promotionIds, freeDeliveryIds] = [idsOf("promotion"), idsOf("free_delivery")];
  const [promotions, freeDeliveries, unreached, used] = await Promise.all([deps.readPromotions(promotionIds), deps.readFreeDeliveries(freeDeliveryIds),
    deps.countUnreachedProducts(promotionIds), deps.countOrders({ promotionIds, freeDeliveryIds })]);
  if (!promotions.success) return promotions;
  if (!freeDeliveries.success) return freeDeliveries;
  if (!unreached.success) return unreached;
  if (!used.success) return used;
  const rows = shown.flatMap((row): DiscountRow[] => {
    if (row.kind === "promotion") {
      const promotion = promotions.data.find((found) => found.id === row.id);
      return promotion ? [{ kind: "promotion", state: row.state, promotion, unreachedProducts: unreached.data.get(row.id) ?? 0, orders: used.data.promotions.get(row.id) ?? 0 }] : [];
    }
    const freeDelivery = freeDeliveries.data.find((found) => found.id === row.id);
    return freeDelivery ? [{ kind: "free_delivery", state: row.state, freeDelivery, orders: used.data.freeDeliveries.get(row.id) ?? 0 }] : [];
  });
  return ok({ rows, page: current, pages, total: matching.length, counts, isEmpty: summaries.data.length === 0 });
}
