import { useTranslation } from "react-i18next";
import { redirect, useLoaderData, type LoaderFunctionArgs, useRouteError } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { stockMovementListQuerySchema } from "@shared/contracts/stock";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { log } from "@core/src/shared/infrastructure/logger";
import { listConfiguredStockMovements } from "@core/src/composition/stock-movements";
import { offeredWarehouses, requireStockPlaces, requireStockScope } from "@core/app/stock-places";
import { toStockMovementsResponse } from "@core/src/features/products/presentation/stock-movement-presenter";
import { NoWarehouseNotice } from "@core/src/features/products/presentation/no-warehouse-notice";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { StockMovementKind } from "@core/src/features/products/domain/stock-movement";
import { historyUrl, StockMovementsTable } from "@core/src/features/products/presentation/stock-movements-table";
import { requirePagePermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

/** The filters come from the address; a value that is not valid is dropped and the address cleaned (an old link keeps working). */
export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "products.view");
  const { company, user, permissions } = context.get(privateUserContext);
  const url = new URL(request.url);
  const base = companyPath(url.pathname, company.country, "/products/stock-movements");
  const values = Object.fromEntries([...url.searchParams.keys()].map((key) => [key, url.searchParams.get(key)!]));
  const query = stockMovementListQuerySchema.safeParse(values);
  const valid = query.success && (query.data.page === undefined || query.data.page >= 1);
  const filters = { warehouseId: valid ? query.data.warehouseId ?? null : null, variantId: valid ? query.data.variantId ?? null : null, kind: valid ? query.data.kind ?? null : null, page: valid ? query.data.page ?? 1 : 1 };
  if (!valid && url.searchParams.size > 0) throw redirect(base);
  // A refusal of the warehouse is not a failed read: it is thrown before the block that answers 503.
  const places = await requireStockPlaces(context);
  const scope = requireStockScope(context, places, filters.warehouseId, "list_movements");
  try {
    const result = await listConfiguredStockMovements({ variantId: filters.variantId as VariantId | null, kind: filters.kind as StockMovementKind | null, page: filters.page },
      { companyId: company.id as CompanyId, userId: user.id as UserId }, scope);
    if (!result.success) throw new Response("Unable to load stock movements", { status: 503 });
    const list = toStockMovementsResponse(result.data, places);
    if (list.items.length === 0 && list.page > 1) throw redirect(historyUrl(base, { ...filters, page: 1 }));
    return { canAdjust: permissions.includes("stock.adjust"), canViewOrders: permissions.includes("orders.view"), warehouses: offeredWarehouses(places),
      noWarehouse: places.warehouses.length === 0, list, base, filters };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_load_stock_movements", err: cause }, "unable_to_load_stock_movements");
    throw new Response("Unable to load stock movements", { status: 503 });
  }
}

export default function StockMovements() {
  const { canAdjust, canViewOrders, warehouses, noWarehouse, list, base, filters } = useLoaderData<typeof loader>();
  return <>
    {noWarehouse && <NoWarehouseNotice />}
    <StockMovementsTable canAdjust={canAdjust && !noWarehouse} canViewOrders={canViewOrders} warehouses={warehouses} list={list} base={base} filters={filters} />
  </>;
}

/** A failed read shows its own state with a retry, never an empty table. */
export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("stock.loadError")}
    action={<Button asChild variant="outline"><a href="">{t("stock.retry")}</a></Button>} />;
}
