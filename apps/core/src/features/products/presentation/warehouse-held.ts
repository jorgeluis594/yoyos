import type { TFunction } from "i18next";
import type { VariantStockWhere } from "@shared/contracts/products";

/** Why a variant with units cannot be deleted, naming the warehouses; `deactivate` adds that it can be deactivated. */
export function heldText(t: TFunction, language: string, where: VariantStockWhere, deactivate: boolean): string {
  if (where.kind === "hidden") return t(deactivate ? "warehouseStock.heldElsewhereDeactivate" : "warehouseStock.heldElsewhere");
  const places = new Intl.ListFormat(language).format(where.warehouses.map(({ name, quantity }) => t("warehouseStock.units", { count: quantity, name })));
  return t(deactivate ? "warehouseStock.heldDeactivate" : "warehouseStock.held", { places });
}
