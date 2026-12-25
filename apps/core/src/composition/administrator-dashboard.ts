import { map, ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import { budgetedSnapshot, type ReadBudget } from "@core/src/shared/infrastructure/budgeted-snapshot";
import { orders } from "@core/src/features/orders";
import { orderListCriteria, pendingOrderFilters } from "@core/src/features/orders/presentation/order-list-filters";
import { catalogStorefront } from "@core/src/features/catalog";
import { productEditing, productStockLevels } from "@core/src/features/products/product-editing";
import type { StockScope } from "@core/src/features/products/domain/warehouse";
import { readDashboard, type DashboardAccess, type ReadDashboardDependencies } from "@core/src/features/dashboard/application/read-dashboard";

/** Initial values, adjustable: `maxStatements × statementTimeoutMs + maxWait` stays within `timeout`. */
export const dashboardReadBudget = { maxWait: 1000, timeout: 11000, statementTimeoutMs: 1000, maxStatements: 10 } as const satisfies ReadBudget;

/** The statements of each path: the two of the snapshot (tenant with timeouts, JIT off), store and sales, and then the reads of the path, the person's places among them. */
export const dashboardPathStatements = { summary: 10, first_steps: 6 } as const;

/** Whose units the stock counters add up. Read only for them: a company still without its main branch has no orders and never gets there. */
export type ReadStockScope = () => Promise<Result<StockScope, AppError>>;

/** The reads of orders, products and catalog the dashboard is made of, in one budgeted snapshot. */
export function dashboardDependencies(access: DashboardAccess, readStockScope: ReadStockScope, budget: ReadBudget = dashboardReadBudget): ReadDashboardDependencies {
  return {
    clock: () => new Date(),
    snapshot: budgetedSnapshot(budget, (failure, cause, durationMs) =>
      log.error({ event: "dashboard_read_failed", companyId: access.companyId, errorCode: failure.code, durationMs, err: cause }, "dashboard_read_failed")),
    describeStore: async ({ companyId }) => map(await catalogStorefront.describe(companyId),
      (store) => ({ currency: store.currency, catalogPublished: store.catalog.kind === "published" })),
    summarizeSales: (windows, reader) => orders.summarizeSales(windows, reader),
    summarizeReceivable: async (reader) => map(await orders.summarizeUnpaid({ page: 1, customer: { kind: "all" } }, reader),
      (unpaid) => ({ orders: unpaid.count, owed: unpaid.owed })),
    countOrders: (which, today, reader) => orders.countAggregates(orderListCriteria(pendingOrderFilters[which], today), reader),
    countVariantsByStockLevel: async () => {
      const scope = await readStockScope();
      return scope.success ? productStockLevels.count(scope.data) : scope;
    },
    hasProducts: async () => {
      // Only the total is used, and without a stock filter the scope does not change it.
      const list = await productEditing.list({ pageSize: 1 }, []);
      return list.success ? ok(list.data.total > 0) : list;
    },
  };
}

/** The dashboard of one company, its stock counters adding up what `readStockScope` answers; it runs inside the tenant context of the caller. */
export const administratorDashboard = {
  read: (access: DashboardAccess, readStockScope: ReadStockScope) => readDashboard({}, access, dashboardDependencies(access, readStockScope)),
};
