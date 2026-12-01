import { editorDraftOf } from "./product-editor";
import type { Product, VariantId, VariantQrCode, ProductId } from "./product";

const tiers = [{ minQuantity: 10, unitPrice: { amount: 8, currency: "PEN" as const } }, { minQuantity: 50, unitPrice: { amount: 6, currency: "PEN" as const } }];
const product: Product = {
  id: "p" as ProductId, name: "Polo", currency: "PEN", photos: [], structureVersion: 1, hidden: false, options: [],
  variants: [{ id: "v" as VariantId, qrCode: "q" as VariantQrCode, combination: [], salePrice: { amount: 10, currency: "PEN" }, volumePrices: tiers, stock: 3, status: "active", hasOrders: false }],
};

test("the editor draft of a saved product carries the volume prices the server answered, as both current and original", () => {
  const draft = editorDraftOf(product);
  expect(draft.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
  expect(draft.rows[0].original?.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
});
