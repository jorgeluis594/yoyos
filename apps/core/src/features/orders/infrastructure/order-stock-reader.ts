import { ok } from "@shared/functional";
import type { StockReader } from "@core/src/features/orders/application/describe-order-stock-due";
import { findOrderPlaces } from "@core/src/features/orders/infrastructure/order-place-repository";
import { findVariantStock } from "@core/src/features/products";

/** The stock of each order's warehouse: one statement for the places of all the orders and one for their stock. */
export const readOrderStock: StockReader = async (orders) => {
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
