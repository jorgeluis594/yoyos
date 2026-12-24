import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { StockReader } from "@core/src/features/orders/application/describe-order-stock-due";
import { findOrderPlaces } from "@core/src/features/orders/infrastructure/order-place-repository";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

type StockRead = Awaited<ReturnType<StockReader>>;
/** The quantities of these variants in these warehouses, one map per warehouse. Injected: importing `products` here would close an import cycle. */
export type ReadWarehouseStock = (warehouseIds: readonly WarehouseId[], variantIds: readonly VariantId[]) =>
  Promise<Result<ReadonlyMap<WarehouseId, ReadonlyMap<VariantId, unknown>>, Extract<StockRead, { success: false }>["error"]>>;

/** The stock of each order's warehouse: one statement for the places of all the orders and one for their stock. */
export const orderStockReader = (findVariantStock: ReadWarehouseStock): StockReader => async (orders) => {
  const places = await findOrderPlaces(orders.map((order) => order.id));
  if (!places.success) return places;
  const warehouseOf = new Map(places.data.flatMap((place) => place.warehouse ? [[place.orderId, place.warehouse.id] as const] : []));
  const stock = await findVariantStock([...new Set(warehouseOf.values())], [...new Set(orders.flatMap((order) => order.items.map((item) => item.variantId)))]);
  if (!stock.success) return stock;
  return ok(new Map(orders.map((order) => {
    const warehouseId = warehouseOf.get(order.id);
    return [order.id, (warehouseId && stock.data.get(warehouseId)) || new Map()] as const;
  })));
};
