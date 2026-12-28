import { err, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { Currency, Money } from "@shared/money";
import type { DispatchDate } from "@shared/dispatch-date";
import { addDays, salesCalendarDay, salesMidnightUtc } from "@shared/orders-date";
import { summarizeToday, type CurrencySales, type Dashboard } from "@core/src/features/dashboard/domain/dashboard";

export type DashboardAccess = Readonly<{ companyId: CompanyId; userId: UserId }>;
export type DashboardError = Readonly<{ code: "DASHBOARD_UNAVAILABLE"; message: string }>;
export type DayWindow = Readonly<{ from: Date; before: Date }>;
export type PendingOrders = "payments_to_review" | "to_dispatch" | "overdue";
type Read<T> = Promise<Result<T, AppError>>;

export type ReadDashboardDependencies = Readonly<{
  clock: () => Date;
  /** Runs every read of one call against one snapshot. */
  snapshot: <T, E extends AppError>(read: () => Promise<Result<T, E>>) => Read<T>;
  describeStore: (access: DashboardAccess) => Read<Readonly<{ currency: Currency; catalogPublished: boolean }>>;
  summarizeSales: (windows: Readonly<{ current: DayWindow; previous: DayWindow }>, access: DashboardAccess) =>
    Read<Readonly<{ current: readonly CurrencySales[]; previous: readonly CurrencySales[]; storeHasOrders: boolean }>>;
  summarizeReceivable: (access: DashboardAccess) => Read<Readonly<{ orders: number; owed: readonly Money[] }>>;
  countOrders: (which: PendingOrders, today: DispatchDate, access: DashboardAccess) => Read<number>;
  countVariantsByStockLevel: () => Read<Readonly<{ soldOut: number; low: number }>>;
  hasProducts: () => Read<boolean>;
}>;

const windowOf = (day: DispatchDate): DayWindow => ({ from: new Date(salesMidnightUtc(day)), before: new Date(salesMidnightUtc(addDays(day, 1))) });

/** The reads run one after another on the snapshot's single connection; the first failure ends the call. */
async function read(access: DashboardAccess, today: DispatchDate, deps: ReadDashboardDependencies): Read<Dashboard> {
  const store = await deps.describeStore(access);
  if (!store.success) return store;
  const sales = await deps.summarizeSales({ current: windowOf(today), previous: windowOf(addDays(today, -1)) }, access);
  if (!sales.success) return sales;
  if (!sales.data.storeHasOrders) {
    const products = await deps.hasProducts();
    if (!products.success) return products;
    return ok({ kind: "first_steps", hasProducts: products.data, catalogPublished: store.data.catalogPublished });
  }
  const receivable = await deps.summarizeReceivable(access);
  if (!receivable.success) return receivable;
  const paymentsToReview = await deps.countOrders("payments_to_review", today, access);
  if (!paymentsToReview.success) return paymentsToReview;
  const toDispatch = await deps.countOrders("to_dispatch", today, access);
  if (!toDispatch.success) return toDispatch;
  const overdue = await deps.countOrders("overdue", today, access);
  if (!overdue.success) return overdue;
  const variants = await deps.countVariantsByStockLevel();
  if (!variants.success) return variants;
  return ok({
    kind: "summary",
    pending: { paymentsToReview: paymentsToReview.data, toDispatch: toDispatch.data, overdue: overdue.data, soldOut: variants.data.soldOut, lowStock: variants.data.low },
    today: summarizeToday({ storeCurrency: store.data.currency, current: sales.data.current, previous: sales.data.previous, receivable: receivable.data }),
  });
}

/** The state of the business: whole or unavailable, never a partial result or a zero for a failed read. */
export async function readDashboard(_input: Readonly<Record<string, never>>, access: DashboardAccess, deps: ReadDashboardDependencies): Promise<Result<Dashboard, DashboardError>> {
  const today = salesCalendarDay(deps.clock());
  const result = await deps.snapshot(() => read(access, today, deps));
  return result.success ? result : err({ code: "DASHBOARD_UNAVAILABLE", message: "Unable to read the dashboard" });
}
