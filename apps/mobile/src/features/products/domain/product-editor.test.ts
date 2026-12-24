import { editorDraftOf, editorProductOf, withDraftStock } from "./product-editor";
import type { Product, VariantId, VariantQrCode, ProductId } from "./product";

const tiers = [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" as const } }, { minQuantity: 50, unitPrice: { amount: 6, currency: "PEN" as const } }];
const product: Product = {
  id: "p" as ProductId, name: "Polo", currency: "PEN", photos: [], structureVersion: 1, hidden: false, categories: [], options: [],
  variants: [{ id: "v" as VariantId, qrCode: "q" as VariantQrCode, combination: [], salePrice: { amount: 10, currency: "PEN" }, volumePrices: tiers, stock: 3, status: "active", hasOrders: false, photoId: null }],
};

test("the editor draft of a saved product carries the volume prices the server answered, as both current and original", () => {
  const draft = editorDraftOf(product);
  expect(draft.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
  expect(draft.rows[0].original?.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
});

test("the editor reads the product's categories in order", () => {
  const categories = [{ id: "00000000-0000-4000-8000-0000000000c1" as never, name: "Polos" }, { id: "00000000-0000-4000-8000-0000000000c2" as never, name: "Liquidación" }];
  expect(editorProductOf({ ...product, categories }).categories).toEqual(categories);
});

test("a typed count stays when the warehouse is chosen and an untouched one becomes that warehouse's", () => {
  const saved = editorDraftOf(product);
  const typed = { ...saved, rows: saved.rows.map((row) => ({ ...row, stock: 7 })) };
  expect(withDraftStock(saved, () => 1).rows[0]).toMatchObject({ stock: 1, original: { stock: 1 } });
  expect(withDraftStock(typed, () => 1).rows[0]).toMatchObject({ stock: 7, original: { stock: 1 } });
});
