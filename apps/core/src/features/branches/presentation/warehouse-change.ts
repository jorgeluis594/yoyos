import type { PlaceBranch, PlaceWarehouse } from "@shared/contracts/branches";

export type WarehouseChangeLine = "places.changeBody" | "places.changeCatalog" | "places.changeEmpty";

/** What is confirmed before a branch moves to another warehouse. The main branch is the one the online catalog reads. */
export function warehouseChangeLines(branch: Pick<PlaceBranch, "isMain">, warehouse: Pick<PlaceWarehouse, "hasStock">): readonly WarehouseChangeLine[] {
  return ["places.changeBody", ...branch.isMain ? ["places.changeCatalog" as const] : [],
    ...branch.isMain && !warehouse.hasStock ? ["places.changeEmpty" as const] : []];
}
