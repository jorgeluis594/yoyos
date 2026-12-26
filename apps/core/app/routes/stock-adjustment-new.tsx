import { useTranslation } from "react-i18next";
import { useLoaderData, type LoaderFunctionArgs, useRouteError } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { log } from "@core/src/shared/infrastructure/logger";
import { listConfiguredStockMovements } from "@core/src/composition/stock-movements";
import { offeredWarehouses, requireStockPlaces, requireStockScope } from "@core/app/stock-places";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { AdjustmentRow } from "@core/src/features/products/presentation/stock-adjustment-model";
import { StockAdjustmentForm } from "@core/src/features/products/presentation/stock-adjustment-form";
import { requirePagePermission } from "@core/app/page-access";
import { SectionRefused, sectionRefusalOf } from "@core/app/components/section-refused";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `?variantId=` opens the form with that variant already added (the history's «Nuevo ajuste» while filtered). The variant and its current stock come from the
 * same read the history uses: the resulting stock of its latest movement is its stock. A variant that cannot be read just leaves the form empty.
 */
export async function loader({ request, context }: LoaderFunctionArgs) {
  requirePagePermission(context, "stock.adjust");
  const { company, user } = context.get(privateUserContext);
  const url = new URL(request.url);
  const base = companyPath(url.pathname, company.country, "/products/stock-movements");
  const variantId = url.searchParams.get("variantId");
  const named = url.searchParams.get("warehouseId");
  const places = await requireStockPlaces(context);
  // A warehouse in the address that is not the person's refuses the page; with none named, their only one comes chosen.
  const scope = requireStockScope(context, places, named, "record_adjustment");
  const warehouses = offeredWarehouses(places);
  const warehouseId = warehouses ? named ?? (warehouses.length === 1 ? warehouses[0]!.id : null) : null;
  const opened = (initialRows: readonly AdjustmentRow[]) => ({ base, warehouses, warehouseId, initialRows });
  if (variantId === null || !uuid.test(variantId)) return opened([]);
  try {
    const result = await listConfiguredStockMovements({ variantId: variantId as VariantId, kind: null, page: 1 },
      { companyId: company.id as CompanyId, userId: user.id as UserId }, scope);
    if (!result.success || !result.data.variant) return opened([]);
    const { variant, items } = result.data;
    const row: AdjustmentRow = { variantId: variant.id, productId: variant.productId, productName: variant.productName, optionValues: variant.optionValues, hasOptions: variant.optionValues.length > 0,
      stock: items[0]?.resultingStock ?? 0, status: variant.status, hidden: variant.productHidden, quantity: "", touched: false };
    return opened([row]);
  } catch (cause) {
    log.error({ event: "unable_to_prepare_stock_adjustment", err: cause }, "unable_to_prepare_stock_adjustment");
    return opened([]);
  }
}

export default function StockAdjustmentNew() {
  const { base, initialRows, warehouses, warehouseId } = useLoaderData<typeof loader>();
  return <StockAdjustmentForm base={base} initialRows={initialRows} warehouses={warehouses} initialWarehouseId={warehouseId} />;
}

export function ErrorBoundary() {
  const { t } = useTranslation();
  const error = useRouteError();
  const refusal = sectionRefusalOf(error);
  if (refusal) return <SectionRefused reason={refusal} />;
  return <ErrorState title={t("stock.loadError")} action={<Button asChild variant="outline"><a href="">{t("stock.retry")}</a></Button>} />;
}
