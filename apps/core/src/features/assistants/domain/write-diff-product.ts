import { formatAuditPrice, type AuditChange } from "@core/src/features/assistants/domain/write-audit";

/** The label the audit and the answers give the only variant of a product without options. */
export const noOptionsLabel = "(sin opciones)";

/** The variant of a product as the audit sees it: its combination as the owner reads it, whether it is on sale and its sale price in integer cents. */
export type AuditableVariant = Readonly<{ id: string; label: string; active: boolean; priceCents: number }>;
/** The product as the audit and the answer see it; composition maps the products feature's aggregate onto it. */
export type AuditableProduct = Readonly<{
  name: string;
  description: string | null;
  hidden: boolean;
  currency: string;
  categories: readonly string[];
  /** General photos in order. */
  photoIds: readonly string[];
  variants: readonly AuditableVariant[];
}>;

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * The fields an edit changed, empty when nothing changed. `sale_price` records, as `before`, one «<combination>: <currency> 59.90» string per active variant whose price
 * changed (each with its own previous price) and, as `after`, the one new price.
 */
export function diffProductWrite(before: AuditableProduct, after: AuditableProduct): readonly AuditChange[] {
  const changes: AuditChange[] = [];
  if (before.name !== after.name) changes.push({ field: "name", before: before.name, after: after.name });
  if (before.description !== after.description) changes.push({ field: "description", before: before.description, after: after.description });
  const afterById = new Map(after.variants.map((variant) => [variant.id, variant] as const));
  const repriced = before.variants.flatMap((variant) => {
    const now = afterById.get(variant.id);
    return variant.active && now !== undefined && now.active && now.priceCents !== variant.priceCents ? [{ variant, now }] : [];
  });
  const [first] = repriced;
  if (first) {
    changes.push({
      field: "sale_price",
      before: repriced.map(({ variant }) => `${variant.label}: ${formatAuditPrice(before.currency, variant.priceCents)}`),
      after: formatAuditPrice(after.currency, first.now.priceCents),
    });
  }
  if (!sameList(before.categories, after.categories)) changes.push({ field: "categories", before: [...before.categories], after: [...after.categories] });
  if (before.hidden !== after.hidden) changes.push({ field: "hidden", before: before.hidden, after: after.hidden });
  if (!sameList(before.photoIds, after.photoIds)) changes.push({ field: "general_photos", before: [...before.photoIds], after: [...after.photoIds] });
  return changes;
}
