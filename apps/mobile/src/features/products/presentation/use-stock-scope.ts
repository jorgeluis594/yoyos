import { useTranslation } from "react-i18next";
import { orderedRows, removalOf } from "@shared/product-variants";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { useProductEditor } from "./product-editor-state";
import { useStockPlaces, type StockWarehouse } from "./use-stock-places";
import { unitsIn, useWarehouseStock } from "./use-warehouse-stock";
import type { WarehousePickerProps } from "./warehouse-picker";

/** How a stock field reads when the person chooses among several warehouses. */
export type StockField = Readonly<{
  label: string;
  /** «Todos los almacenes» is a sum: nothing is written to it. */
  readOnly: boolean;
  /** The warehouse whose units the figures are; `null` for the sum of all. */
  warehouseName: string | null;
  /** What goes under the field of a saved variant; `null` for one that is not saved. */
  help: (variantId: string | null) => string | undefined;
}>;

type Moved = Readonly<{ stockOf: (variantId: string) => number; keepTyped: boolean }>;

/**
 * Whose units the product being edited shows and writes, shared by its screens through the editor. A saved product with
 * several warehouses opens in the sum of all; a new one, in the main branch's. With only one warehouse nothing is offered and
 * the save still names it. A warehouse whose access was lost stays chosen, with what was typed for it, until another is chosen.
 */
export function useStockScope() {
  const { t } = useTranslation();
  const editor = useProductEditor();
  const places = useStockPlaces();
  const { warehouses } = places;
  const saved = editor.draft?.saved ?? false;
  const several = warehouses.length > 1;
  const main = saved ? null : warehouses.find((warehouse) => warehouse.id === places.mainWarehouseId) ?? null;
  const warehouse = !places.enabled ? null : editor.warehouse ?? main ?? (warehouses.length === 1 ? warehouses[0]! : null);
  const lost = warehouse !== null && !warehouses.some((candidate) => candidate.id === warehouse.id);
  const offered = several || (lost && warehouses.length > 0);
  const readOnly = offered && warehouse === null;
  const figures = useWarehouseStock(offered && saved && editor.detail ? editor.detail.id : null, editor.stockRevision);

  const field: StockField | undefined = offered ? {
    label: warehouse === null ? t("stockTotal") : t("stockIn", { name: warehouse.name }),
    readOnly,
    warehouseName: warehouse?.name ?? null,
    help: (variantId) => {
      if (readOnly) return t("stockChooseToEdit");
      const units = variantId === null ? undefined : unitsIn(figures.data, variantId, null);
      return units === undefined ? undefined : t("stockInAll", { count: units });
    },
  } : undefined;

  /**
   * Shows another warehouse. A count typed for the one shown is never carried to another nor dropped unasked. Counts typed
   * before the warehouses were known belong to none yet, so they go to the first one chosen.
   */
  const choose = (next: string | null, unsavedCounts: boolean, moved?: (change: Moved) => void) => {
    const target: StockWarehouse | null = warehouses.find((candidate) => candidate.id === next) ?? null;
    if (!saved) { editor.setWarehouse(target); return; }
    const change: Moved = { stockOf: (variantId) => unitsIn(figures.data, variantId, next) ?? 0, keepTyped: warehouse === null };
    const move = () => {
      editor.recount(change.stockOf, change.keepTyped);
      editor.setWarehouse(target);
      moved?.(change);
    };
    if (warehouse === null || !unsavedCounts) { move(); return; }
    showConfirmation({
      title: t("stockCountsDiscardTitle"), description: t("stockCountsDiscardBody", { name: warehouse.name }),
      confirmLabel: t("stockCountsDiscard"), cancelLabel: t("keepEditing"), destructive: true, onConfirm: move,
    });
  };

  const draft = editor.draft;
  const picker: Omit<WarehousePickerProps, "onChange" | "disabled"> | null = offered ? {
    warehouses, value: warehouse, all: saved && several,
    figures: saved && draft ? {
      stock: figures,
      variantIds: orderedRows(draft).flatMap((row) => row.id !== null && row.status === "active" && removalOf(draft, row) === null ? [row.id] : []),
    } : undefined,
  } : null;

  return { warehouse, readOnly, field, picker, choose, refresh: places.refresh };
}
