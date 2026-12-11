import { expect, test } from "vitest";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { draftFromProduct, setRow } from "@shared/product-variants";
import { adoptVariantKeepingStock, adoptVariantStatus } from "@core/src/features/products/presentation/variant-modal-model";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [talla, s, xl] = [1, 2, 3].map(id);
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const variant = (n: number, value: string, stock: number) => ({
  id: id(20 + n), combination: [{ optionId: talla, valueId: value }], sku: null, salePrice: money(10), purchasePrice: null, volumePrices: [],
  qrCode: id(40 + n), status: "active" as const, stock, hasOrders: false,
});
const product: ProductDetailResponse["product"] = {
  id: id(50), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
  options: [{ id: talla, name: "Talla", values: [{ id: s, name: "S", photos: [] }, { id: xl, name: "XL", photos: [] }] }],
  variants: [variant(1, s, 5), variant(2, xl, 7)],
};
const answered = (price: number): ProductDetailResponse["product"] => ({ ...product, variants: [{ ...product.variants[0], salePrice: money(price) }, product.variants[1]] });
const refOf = (draft: ReturnType<typeof draftFromProduct>, variantId: string) => draft.rows.find((row) => row.id === variantId)!;

test("adopting a saved price keeps the stock typed in the table pending", () => {
  const draft = draftFromProduct(product);
  const typed = setRow(draft, refOf(draft, id(21)).ref, { stock: 12 });
  const adopted = adoptVariantKeepingStock(typed, answered(42), id(21));
  const row = refOf(adopted, id(21));
  expect(row.salePrice).toBe(42);
  expect(row.original?.salePrice).toBe(42);
  expect(row.stock).toBe(12);
  expect(row.original?.stock).toBe(5);
});

test("adopting an answer without a typed stock adopts the answered stock", () => {
  const draft = draftFromProduct(product);
  const adopted = adoptVariantKeepingStock(draft, answered(42), id(21));
  expect(refOf(adopted, id(21)).stock).toBe(5);
  expect(refOf(adopted, id(22))).toEqual(refOf(draft, id(22)));
});

test("adopting an answer leaves the row's stock notice as it was", () => {
  const draft = { ...draftFromProduct(product), stockNotice: true };
  const typed = { ...setRow(draft, refOf(draft, id(21)).ref, { stock: 12 }), stockNotice: true };
  expect(adoptVariantKeepingStock(typed, answered(42), id(21)).stockNotice).toBe(true);
  expect(adoptVariantKeepingStock({ ...typed, stockNotice: false }, answered(42), id(21)).stockNotice).toBe(false);
});

test("adopting a status answer changes only the status and keeps typed prices, SKU, tiers and the original", () => {
  const draft = draftFromProduct(product);
  const ref = refOf(draft, id(21)).ref;
  const typed = setRow(draft, ref, { salePrice: 60, sku: "X-1", volumePrices: [{ minQuantity: 3, unitPrice: 50 }], stock: 12 });
  const adopted = adoptVariantStatus(typed, { ...product, variants: [{ ...product.variants[0], status: "inactive", salePrice: money(99) }, product.variants[1]] }, id(21));
  const row = refOf(adopted, id(21));
  expect(row).toMatchObject({ status: "inactive", salePrice: 60, sku: "X-1", stock: 12, volumePrices: [{ minQuantity: 3, unitPrice: 50 }] });
  expect(row.original).toEqual(refOf(typed, id(21)).original);
  expect(refOf(adopted, id(22))).toEqual(refOf(typed, id(22)));
});
