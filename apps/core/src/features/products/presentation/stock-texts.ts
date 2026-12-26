import type { TFunction } from "i18next";
import { parseAdjustmentQuantity, type AdjustmentQuantityIssue } from "@shared/stock-adjustment";
import { salesTimeZone } from "@shared/orders-date";
import type { AdjustmentRow, Rejection, RowMark } from "@core/src/features/products/presentation/stock-adjustment-model";
import { rowName, variantTitle } from "@core/src/features/products/presentation/stock-adjustment-model";

/** «Venta · WhatsApp», «Venta manual», «Ajuste»; a kind or origin a newer server adds shows as it comes. */
export function movementKindText(t: TFunction, kind: string, saleOrigin: string | null): string {
  const labels: Readonly<Record<string, string>> = { sale: t("stock.kind.sale"), cancellation: t("stock.kind.cancellation"), order_edit: t("stock.kind.order_edit"),
    adjustment: t("stock.kind.adjustment"), count_edit: t("stock.kind.count_edit"), initial_stock: t("stock.kind.initial_stock") };
  const origins: Readonly<Record<string, string>> = { catalog: t("stock.origin.catalog"), whatsapp: t("stock.origin.whatsapp") };
  const label = labels[kind] ?? kind;
  if (kind !== "sale" || saleOrigin === null) return label;
  if (saleOrigin === "manual") return t("stock.kind.saleManual");
  if (saleOrigin === "in_store") return t("stock.kind.saleInStore");
  return `${label} · ${origins[saleOrigin] ?? saleOrigin}`;
}

/** The «Tipo» filter: «Todos los tipos» first, then the six kinds in the plural. */
export const kindFilterOptions = (t: TFunction): readonly Readonly<{ value: string; label: string }>[] =>
  [{ value: "all", label: t("stock.kindAll") }, { value: "sale", label: t("stock.kindPlural.sale") }, { value: "cancellation", label: t("stock.kindPlural.cancellation") },
    { value: "order_edit", label: t("stock.kindPlural.order_edit") }, { value: "adjustment", label: t("stock.kindPlural.adjustment") },
    { value: "count_edit", label: t("stock.kindPlural.count_edit") }, { value: "initial_stock", label: t("stock.kindPlural.initial_stock") }];

/** «+12» and «−2» (typographic minus): the sign carries the meaning, not the color. */
export const signedQuantity = (quantity: number): string => quantity > 0 ? `+${quantity}` : `−${Math.abs(quantity)}`;

/** «18/12/2026 16:42» in the business time zone. */
export function movementDate(iso: string): string {
  const fields: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-GB", { timeZone: salesTimeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso)))
    fields[part.type] = part.value;
  return `${fields.day}/${fields.month}/${fields.year} ${fields.hour}:${fields.minute}`;
}

/** The text under a row's quantity for what blocks it. */
export function issueText(t: TFunction, issue: AdjustmentQuantityIssue, row: AdjustmentRow, warehouse?: string): string {
  switch (issue) {
    case "REQUIRED": case "ZERO": return t("stock.issueRequired");
    case "NOT_A_NUMBER": case "NOT_WHOLE": return t("stock.issueNotWhole");
    case "TOO_LARGE": return t("stock.issueTooLarge");
    case "BELOW_STOCK": {
      const parsed = parseAdjustmentQuantity(row.quantity);
      const quantity = parsed.success ? Math.abs(parsed.data) : row.quantity;
      return warehouse ? t("warehouseStock.belowStock", { warehouse, stock: row.stock, quantity }) : t("stock.issueBelowStock", { stock: row.stock, quantity });
    }
  }
}

export function markText(t: TFunction, mark: RowMark, row: AdjustmentRow, warehouse?: string): string {
  switch (mark.kind) {
    case "short": {
      const parsed = parseAdjustmentQuantity(row.quantity);
      return warehouse && parsed.success ? t("warehouseStock.belowStock", { warehouse, stock: mark.available, quantity: Math.abs(parsed.data) }) : t("stock.markShort", { available: mark.available });
    }
    case "missing": return t("stock.markMissing");
    case "total": return t("stock.markTotal");
  }
}

const shortOne = (t: TFunction, warehouse: string | undefined, line: Readonly<{ name: string; available: number; quantity: number }>) =>
  warehouse ? t("warehouseStock.rejectedShortOne", { warehouse, ...line }) : t("stock.rejectedShortOne", line);

/** The toast of a known refusal: it names the variant when one row is short, and counts them otherwise. */
export function rejectionText(t: TFunction, summary: NonNullable<Rejection["summary"]>, warehouse?: string): string {
  const count = Math.max(summary.lines.length, 1);
  const only = summary.lines[0];
  switch (summary.kind) {
    case "short": return only && count === 1
      ? shortOne(t, warehouse, { name: variantTitle(only), available: only.stock, quantity: Math.abs(summary.quantities[only.variantId] ?? 0) })
      : t("stock.rejectedShortMany", { count });
    case "missing": return count === 1 ? t("stock.rejectedMissingOne") : t("stock.rejectedMissingMany", { count });
    case "total": return t("stock.rejectedTotal");
  }
}

/** «M / Azul · 8 en stock», or the product's name for a product without options. */
export const variantStockText = (t: TFunction, row: Pick<AdjustmentRow, "hasOptions" | "optionValues" | "productName">, stock: number): string =>
  `${rowName(row)} · ${t("stock.inStock", { count: stock })}`;
