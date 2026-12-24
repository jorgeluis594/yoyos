import { useTranslation } from "react-i18next";
import { redirect, useLoaderData, type LoaderFunctionArgs, useRouteError } from "react-router";
import type { CompanyId, UserId } from "@shared/identity";
import { stockMovementListQuerySchema, stockMovementListResponseSchema } from "@shared/contracts/stock";
import { companyPath } from "@core/app/locale";
import { privateUserContext } from "@core/app/private-user-context";
import { Button } from "@core/app/components/ui/button";
import { ErrorState } from "@core/app/components/ui/error-state";
import { log } from "@core/src/shared/infrastructure/logger";
import { listConfiguredStockMovements } from "@core/src/composition/stock-movements";
import { withMainStock } from "@core/src/features/branches/composition";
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
  const filters = { variantId: valid ? query.data.variantId ?? null : null, kind: valid ? query.data.kind ?? null : null, page: valid ? query.data.page ?? 1 : 1 };
  if (!valid && url.searchParams.size > 0) throw redirect(base);
  try {
    const result = await withMainStock((stock) => listConfiguredStockMovements({ variantId: filters.variantId as VariantId | null, kind: filters.kind as StockMovementKind | null, page: filters.page },
      { companyId: company.id as CompanyId, userId: user.id as UserId }, stock.scope));
    if (!result.success) throw new Response("Unable to load stock movements", { status: 503 });
    const { items, page, pageSize, total, variant } = result.data;
    if (items.length === 0 && page > 1) throw redirect(historyUrl(base, { ...filters, page: 1 }));
    const list = stockMovementListResponseSchema.parse({ page, pageSize, total, variant,
      items: items.map((item) => ({ id: item.id, createdAt: item.createdAt.toISOString(), kind: item.kind, saleOrigin: item.saleOrigin, variant: item.variant,
        quantity: item.quantity, resultingStock: item.resultingStock, note: item.note,
        actor: item.actor.kind === "user" ? { kind: "user", name: item.actor.name } : { kind: item.actor.kind },
        order: item.order ? { id: item.order.id, number: item.order.number } : null })) });
    return { canAdjust: permissions.includes("stock.adjust"), list, base, filters };
  } catch (cause) {
    if (cause instanceof Response) throw cause;
    log.error({ event: "unable_to_load_stock_movements", err: cause }, "unable_to_load_stock_movements");
    throw new Response("Unable to load stock movements", { status: 503 });
  }
}

export default function StockMovements() {
  const { canAdjust, list, base, filters } = useLoaderData<typeof loader>();
  return <StockMovementsTable canAdjust={canAdjust} list={list} base={base} filters={filters} />;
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
