import type { TFunction } from "i18next";
import type { VariantStockWhere } from "../domain/product";

/** Why a variant with units cannot be deleted, naming the warehouses; with branches off they are only said to exist. */
export function heldText(t: TFunction, where: VariantStockWhere): string {
  if (where.kind === "hidden") return t("stockHeldElsewhere");
  return t("stockHeld", { places: where.warehouses.map(({ name, quantity }) => t("stockHeldUnits", { count: quantity, name })).join(", ") });
}
