import type { ProductDetailResponse } from "@shared/contracts/products";
import type { EditorDraft } from "@shared/product-variants";

type Product = ProductDetailResponse["product"];

/** A status answer changes the variant's status only: prices, SKU, volume prices and stock typed in the form stay pending, and so does `original`. */
export function adoptVariantStatus(draft: EditorDraft, answered: Product, variantId: string): EditorDraft {
  const variant = answered.variants.find((candidate) => candidate.id === variantId);
  if (!variant) return draft;
  return { ...draft, rows: draft.rows.map((row) => row.id === variantId ? { ...row, status: variant.status === "active" ? "active" : "inactive", hasOrders: variant.hasOrders } : row) };
}
