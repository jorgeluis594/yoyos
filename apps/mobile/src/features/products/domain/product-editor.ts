import { draftFromProduct, removalOf, type EditorDraft } from "@shared/product-variants";
import type { Product } from "./product";

/** The product as the shared editor reads it. Fields the editor never reads (visibility, product QR, timestamps) are left empty. */
export function editorProductOf(product: Product): Parameters<typeof draftFromProduct>[0] {
  return {
    id: product.id, name: product.name, description: product.description ?? null, hidden: false, photos: product.photos.map((photo) => ({ id: photo.id, url: photo.url })),
    currency: product.currency, qrCode: "", createdAt: "", updatedAt: "", structureVersion: product.structureVersion,
    categories: product.categories.map((category) => ({ id: category.id, name: category.name })),
    options: product.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name })) })),
    variants: product.variants.map((variant) => ({
      id: variant.id, combination: variant.combination.map((entry) => ({ optionId: entry.optionId, valueId: entry.valueId })),
      sku: variant.sku ?? null, salePrice: variant.salePrice, purchasePrice: variant.purchasePrice ?? null, volumePrices: variant.volumePrices.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: tier.unitPrice })), qrCode: variant.qrCode,
      status: variant.status, stock: variant.stock, hasOrders: variant.hasOrders, photoId: variant.photoId,
    })),
  };
}

/** The editor draft of a saved product. */
export const editorDraftOf = (product: Product): EditorDraft => draftFromProduct(editorProductOf(product));

/** The product with the units of another warehouse, or with the ones it showed before. */
export const withProductStock = (product: Product, stockOf: (variantId: string, current: number) => number): Product =>
  ({ ...product, variants: product.variants.map((variant) => ({ ...variant, stock: stockOf(variant.id, variant.stock) })) });

/**
 * The saved counts of the draft become those of another warehouse. A typed count belongs to the warehouse it was typed for, so it
 * goes back to the saved one, or to 0 in a variant that is not saved; `keepTyped` is for counts typed while no warehouse was named.
 */
export const withDraftStock = (draft: EditorDraft, stockOf: (variantId: string) => number, keepTyped: boolean): EditorDraft => ({ ...draft, rows: draft.rows.map((row) => {
  if (row.id === null || row.original === null) return keepTyped ? row : { ...row, stock: 0 };
  const stock = stockOf(row.id);
  return { ...row, stock: keepTyped && row.stock !== row.original.stock ? row.stock : stock, original: { ...row.original, stock } };
}) });

/** Whether saving this product would write a count: one typed over the saved one, or units in a variant that is not saved. */
export const hasUnsavedCounts = (draft: EditorDraft): boolean =>
  draft.rows.some((row) => removalOf(draft, row) === null && row.stock !== (row.original?.stock ?? 0));
