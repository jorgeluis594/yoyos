import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { discountState, type DiscountState } from "@shared/discounts";
import { discountLimits, orderDiscounts, type DiscountError, type ListedDiscount } from "@core/src/features/discounts/domain/discount";
import type { StoredFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";

export type DiscountRow =
  | Readonly<{ kind: "promotion"; state: DiscountState; promotion: StoredPromotion; unreachedProducts: number }>
  | Readonly<{ kind: "free_delivery"; state: DiscountState; freeDelivery: StoredFreeDelivery }>;

export type DiscountPage = Readonly<{ rows: readonly DiscountRow[]; page: number; pages: number; total: number }>;

export type ListDiscountsDependencies = Readonly<{
  /** Id, period and creation of every discount of the company, both kinds. */
  readSummaries: () => Promise<Result<readonly ListedDiscount[], DiscountError>>;
  readPromotions: (ids: readonly string[]) => Promise<Result<readonly StoredPromotion[], DiscountError>>;
  readFreeDeliveries: (ids: readonly string[]) => Promise<Result<readonly StoredFreeDelivery[], DiscountError>>;
  /** For each amount promotion that some price does not reach, how many of its products; one query for all. */
  countUnreachedProducts: (promotionIds: readonly string[]) => Promise<Result<ReadonlyMap<string, number>, DiscountError>>;
  today: () => string;
}>;

/** The state is decided here, not in SQL, so the rule lives in one place; only the page's details are loaded. */
export async function listDiscounts({ page }: Readonly<{ page: number }>, deps: ListDiscountsDependencies): Promise<Result<DiscountPage, DiscountError>> {
  const summaries = await deps.readSummaries();
  if (!summaries.success) return summaries;
  const today = deps.today();
  const ordered = orderDiscounts(summaries.data, (row) => discountState(row, today));
  const pages = Math.max(1, Math.ceil(ordered.length / discountLimits.pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const shown = ordered.slice((current - 1) * discountLimits.pageSize, current * discountLimits.pageSize);
  const idsOf = (kind: ListedDiscount["kind"]) => shown.filter((row) => row.kind === kind).map((row) => row.id);
  const [promotions, freeDeliveries, unreached] = [await deps.readPromotions(idsOf("promotion")), await deps.readFreeDeliveries(idsOf("free_delivery")),
    await deps.countUnreachedProducts(idsOf("promotion"))];
  if (!promotions.success) return promotions;
  if (!freeDeliveries.success) return freeDeliveries;
  if (!unreached.success) return unreached;
  const rows = shown.flatMap((row): DiscountRow[] => {
    if (row.kind === "promotion") {
      const promotion = promotions.data.find((found) => found.id === row.id);
      return promotion ? [{ kind: "promotion", state: row.state, promotion, unreachedProducts: unreached.data.get(row.id) ?? 0 }] : [];
    }
    const freeDelivery = freeDeliveries.data.find((found) => found.id === row.id);
    return freeDelivery ? [{ kind: "free_delivery", state: row.state, freeDelivery }] : [];
  });
  return ok({ rows, page: current, pages, total: ordered.length });
}
