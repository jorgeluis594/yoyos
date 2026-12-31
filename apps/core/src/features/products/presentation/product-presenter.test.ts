import { expect, test } from "vitest";
import type { Detail } from "@core/src/features/products/application/get";
import { toProductDetailResponse } from "@core/src/features/products/presentation/product-presenter";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const detail = {
  product: { id: id(1), name: "Polo", photoIds: [], currency: "PEN", status: "active", hidden: false, createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 1, options: [],
    variants: [{ id: id(2), productId: id(1), combination: {}, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [], photoId: null, status: "active", stock: { variantId: id(2), quantity: 1 } }] },
  photos: [], categories: [], orderedVariantIds: new Set(),
} as unknown as Detail;

test("the product detail sends the ids as the QR values installed apps require", () => {
  const { product } = toProductDetailResponse(detail, true);
  expect(product.qrCode).toBe(id(1));
  expect(product.variants.map((variant) => variant.qrCode)).toEqual([id(2)]);
});
