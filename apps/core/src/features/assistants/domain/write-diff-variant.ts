import { formatAuditPrice, type AuditChange, type AuditWarehouse } from "@core/src/features/assistants/domain/write-audit";

/** A variant as the audit of a variant edit sees it: plain data mapped by the composition, prices in integer cents. */
export type AuditableVariant = Readonly<{
  id: string;
  /** The combination as the owner reads it, «Rojo / M»; «(sin opciones)» for a product without options. */
  label: string;
  sku: string | null;
  currency: string;
  salePriceCents: number;
  purchasePriceCents: number | null;
  stock: number;
  active: boolean;
}>;

const price = (variant: AuditableVariant, cents: number | null) => (cents === null ? null : formatAuditPrice(variant.currency, cents));

/** The fields an edit of one variant changed, in a fixed order; empty when the call changed nothing. `warehouse`: where the stock was counted. */
export function diffVariantWrite(before: AuditableVariant, after: AuditableVariant, warehouse?: AuditWarehouse): readonly AuditChange[] {
  const changes: AuditChange[] = [];
  if (before.salePriceCents !== after.salePriceCents) changes.push({ field: "sale_price", before: price(before, before.salePriceCents), after: price(after, after.salePriceCents) });
  if (before.purchasePriceCents !== after.purchasePriceCents) changes.push({ field: "purchase_price", before: price(before, before.purchasePriceCents), after: price(after, after.purchasePriceCents) });
  if (before.sku !== after.sku) changes.push({ field: "sku", before: before.sku, after: after.sku });
  if (before.stock !== after.stock) changes.push({ field: "stock", before: before.stock, after: after.stock, ...warehouse === undefined ? {} : { warehouse } });
  if (before.active !== after.active) changes.push({ field: "active", before: before.active, after: after.active });
  return changes;
}
