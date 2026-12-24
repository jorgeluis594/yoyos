import { stockMovementListResponseSchema, type StockMovementListResponse } from "@shared/contracts/stock";
import type { Workplaces } from "@core/src/features/branches/domain/workplaces";
import type { StockMovementPage } from "@core/src/features/products/application/list-stock-movements";

/** The history as the API and the web page answer it: each row names its warehouse only with the branches feature on. */
export function toStockMovementsResponse({ items, page, pageSize, total, variant }: StockMovementPage, workplaces: Workplaces): StockMovementListResponse {
  const names = new Map<string, string>(workplaces.enabled ? workplaces.warehouses.map((warehouse) => [warehouse.id, warehouse.name]) : []);
  return stockMovementListResponseSchema.parse({ page, pageSize, total, variant,
    items: items.map((item) => ({ id: item.id, createdAt: item.createdAt.toISOString(), kind: item.kind, saleOrigin: item.saleOrigin, variant: item.variant,
      quantity: item.quantity, resultingStock: item.resultingStock, note: item.note,
      actor: item.actor.kind === "user" ? { kind: "user", name: item.actor.name } : { kind: item.actor.kind },
      order: item.order ? { id: item.order.id, number: item.order.number } : null,
      ...names.has(item.warehouseId) ? { warehouse: { id: item.warehouseId, name: names.get(item.warehouseId)! } } : {} })) });
}
