import type { ProductDetailResponse } from "@shared/contracts/products";
import { adoptVariant, setRow, type EditorDraft } from "@shared/product-variants";

type Product = ProductDetailResponse["product"];

/**
 * Adopts the variant Yoyos answered into the form's draft like `adoptVariant`, but keeps a stock typed in the table pending:
 * the row keeps the typed stock and the form still counts it as a change. The stock notice stays as it was, because `setRow` clears it.
 */
export function adoptVariantKeepingStock(draft: EditorDraft, answered: Product, variantId: string): EditorDraft {
  const typed = draft.rows.find((row) => row.id === variantId);
  const adopted = adoptVariant(draft, answered, variantId);
  if (!typed?.original || typed.stock === typed.original.stock) return adopted;
  const ref = typed.ref;
  return { ...setRow(adopted, ref, { stock: typed.stock }), stockNotice: adopted.stockNotice };
}

/** A status answer changes the variant's status only: prices, SKU, volume prices and stock typed in the form stay pending, and so does `original`. */
export function adoptVariantStatus(draft: EditorDraft, answered: Product, variantId: string): EditorDraft {
  const variant = answered.variants.find((candidate) => candidate.id === variantId);
  if (!variant) return draft;
  return { ...draft, rows: draft.rows.map((row) => row.id === variantId ? { ...row, status: variant.status === "active" ? "active" : "inactive", hasOrders: variant.hasOrders } : row) };
}
