import { useWorkplaces } from "@mobile/features/branches/ui-composition";

export type StockWarehouse = Readonly<{ id: string; name: string }>;

/**
 * Where the person sees and adjusts stock, from the places shared by all screens. With branches off, or while the places
 * are unknown, no warehouse is named and the screens are the ones of a business with one.
 */
export function useStockPlaces() {
  const { state, refresh } = useWorkplaces();
  const places = state.status === "ready" ? state.workplaces : null;
  const enabled = places?.enabled ?? false;
  const warehouses: readonly StockWarehouse[] = places && enabled ? places.warehouses : [];
  const main = places?.branches.find((branch) => branch.isMain)?.warehouse.id;
  return {
    status: state.status,
    refresh,
    enabled,
    warehouses,
    /** Nothing assigned: no stock is shown and none is adjusted. */
    noWarehouse: places !== null && places.warehouses.length === 0,
    /** Where a count starts: the main branch's warehouse. `null` when none is named. */
    mainWarehouseId: (warehouses.find((warehouse) => warehouse.id === main)?.id ?? warehouses[0]?.id ?? null) as string | null,
  };
}
