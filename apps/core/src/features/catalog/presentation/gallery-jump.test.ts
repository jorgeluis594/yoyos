import { expect, test } from "vitest";
import { galleryJumpTarget } from "@core/src/features/catalog/presentation/gallery-jump";
import type { CatalogProduct, CatalogVariant } from "@core/src/features/products/domain/catalog-product";
import type { VariantId } from "@core/src/features/products/domain/product";

const variant = (id: string, Talla: string, Color: string, photoIndex: number | null, maxQuantity = 3): CatalogVariant =>
  ({ id: id as VariantId, attributes: { Talla, Color }, price: { amount: 45, currency: "PEN" }, maxQuantity, volumePrices: [], photoIndex });
const blusa = (variants: readonly CatalogVariant[]): Pick<CatalogProduct, "attributes" | "variants"> => ({
  attributes: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Rojo", "Negro", "Azul"] }], variants });
const saved = blusa([variant("sr", "S", "Rojo", 1), variant("mr", "M", "Rojo", 2), variant("sn", "S", "Negro", 2), variant("mn", "M", "Negro", 2), variant("ma", "M", "Azul", null)]);

test("has no jump target with nothing selected", () => {
  expect(galleryJumpTarget(saved, {})).toBeNull();
});

test("jumps to the first matching variant in saved order with a chosen photo, out of stock included", () => {
  expect(galleryJumpTarget(saved, { Color: "Rojo" })).toBe(1);
  expect(galleryJumpTarget(blusa([variant("a", "S", "Rojo", null, 0), variant("b", "M", "Rojo", 3, 0)]), { Color: "Rojo" })).toBe(3);
  expect(galleryJumpTarget(saved, { Talla: "M", Color: "Rojo" })).toBe(2);
});

test("choosing only a size jumps to the first variant of that size with a photo", () => {
  expect(galleryJumpTarget(saved, { Talla: "M" })).toBe(2);
  expect(galleryJumpTarget(saved, { Talla: "S" })).toBe(1);
});

test("returns no target when no matching variant has a photo", () => {
  expect(galleryJumpTarget(saved, { Color: "Azul" })).toBeNull();
});

test("ignores variants that are not offered", () => {
  // The read model only carries active variants; one that is not there never gives a target.
  expect(galleryJumpTarget(blusa([variant("sr", "S", "Rojo", 1)]), { Color: "Negro" })).toBeNull();
});
