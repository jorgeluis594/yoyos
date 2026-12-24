import type { LoaderFunctionArgs } from "react-router";
import { privateUserContext } from "@core/app/private-user-context";
import { refusedWarehouse } from "@core/app/page-access";
import { loadStockPlaces, logPlaceRefused, stockScopeOf, workplaceAccess, type PlaceOperation } from "@core/src/composition/stock-places";
import type { WarehouseRefusal, Workplaces } from "@core/src/features/branches/domain/workplaces";
import type { StockScope } from "@core/src/features/products/domain/warehouse";

type Context = LoaderFunctionArgs["context"];

/** Where the person of a page or action sees and adjusts stock. */
export async function requireStockPlaces(context: Context): Promise<Workplaces> {
  const places = await loadStockPlaces(workplaceAccess(context.get(privateUserContext)));
  if (!places.success) throw new Response("Service unavailable", { status: places.error.code === "PERSISTENCE_UNAVAILABLE" ? 503 : 500 });
  return places.data;
}

/** A web page or action is always a client that knows branches. */
export const logPageRefusal = (context: Context, operation: PlaceOperation, refusal: WarehouseRefusal) =>
  logPlaceRefused(workplaceAccess(context.get(privateUserContext)), operation, refusal, true);

/** Whose units a page shows: the warehouse named in its address, or all of the person's. One that is not theirs refuses the page. */
export function requireStockScope(context: Context, places: Workplaces, named: string | null, operation: PlaceOperation): StockScope {
  const scope = stockScopeOf(named, places, "current");
  if (scope.success) return scope.data;
  logPageRefusal(context, operation, scope.error);
  throw refusedWarehouse();
}

/** The warehouses a page offers to choose from; `null` with the feature off, when none is named. */
export const offeredWarehouses = (places: Workplaces): readonly Readonly<{ id: string; name: string }>[] | null =>
  places.enabled ? places.warehouses.map(({ id, name }) => ({ id, name })) : null;
