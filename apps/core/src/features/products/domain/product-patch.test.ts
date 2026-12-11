import { describe, expect, test } from "vitest";
import type { ImageId, OptionId, OptionText, OptionValueId, Product, ProductId, ProductPhotos, VariantId } from "@core/src/features/products/domain/product";
import { planProductPatch } from "@core/src/features/products/domain/product-patch";

const productId = "00000000-0000-4000-8000-0000000000a1" as ProductId;
const talla = { id: "o-talla" as OptionId, name: "Talla" as OptionText, values: [{ id: "v-m" as OptionValueId, name: "M" as OptionText }, { id: "v-l" as OptionValueId, name: "L" as OptionText }] as Product["options"][number]["values"] };
const image = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as ImageId;
const photos = (...ids: ImageId[]) => ids as unknown as ProductPhotos;

function variant(id: string, size: string, extra: Partial<Product["variants"][number]> = {}): Product["variants"][number] {
  return { id: id as VariantId, productId, combination: { [talla.id]: size as OptionValueId }, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [], photoId: null, qrCode: `qr-${id}`,
    status: "active", stock: { variantId: id as VariantId, quantity: 7 }, ...extra };
}

const stored: Product = { id: productId, name: "Polo", description: "Algodón", photoIds: photos(image(1), image(2), image(3)), currency: "PEN", qrCode: "q", status: "active", hidden: false,
  createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 3, options: [talla],
  variants: [variant("a", "v-m", { sku: "SKU-A", purchasePrice: { amount: 4, currency: "PEN" } }), variant("b", "v-l", { status: "inactive", salePrice: { amount: 12, currency: "PEN" } })] };

describe("planProductPatch", () => {
  test("sets the sale price of every active variant and keeps inactive ones", () => {
    const request = planProductPatch(stored, { priceCents: 5990 });
    expect(request.variants).toEqual([
      { id: "a", sku: "SKU-A", salePrice: 59.9, purchasePrice: 4 },
      { id: "b", sku: null, salePrice: 12, purchasePrice: null },
    ]);
    expect(request.structureVersion).toBe(3);
    expect(request.name).toBe("Polo");
    expect(request.description).toBe("Algodón");
    expect(request.options).toEqual([{ id: "o-talla", name: "Talla", values: [{ id: "v-m", name: "M" }, { id: "v-l", name: "L" }] }]);
  });

  test("never sends stock or volume prices in the patch", () => {
    const request = planProductPatch(stored, { name: "Polo nuevo", priceCents: 1000 });
    for (const sent of request.variants) {
      expect(sent).not.toHaveProperty("stock");
      expect(sent).not.toHaveProperty("volumePrices");
    }
    expect(request.newVariants).toEqual([]);
    expect(request.deletedVariantIds).toEqual([]);
    expect(request.photoIds).toBeUndefined();
    expect(request.hidden).toBeUndefined();
    expect(request.name).toBe("Polo nuevo");
  });

  test("an assistant patch never sets a variant's photoId", () => {
    const chosen = { ...stored, variants: stored.variants.map((item) => ({ ...item, photoId: image(2) })) as unknown as Product["variants"] };
    for (const patch of [{ priceCents: 1000 }, { name: "Polo nuevo" }, { description: null }]) {
      for (const sent of planProductPatch(chosen, patch).variants) expect(sent).not.toHaveProperty("photoId");
    }
  });

  test("clears the description with null and keeps it when it is not sent", () => {
    expect(planProductPatch(stored, { description: null }).description).toBeNull();
    expect(planProductPatch(stored, { description: "Nueva" }).description).toBe("Nueva");
    expect(planProductPatch(stored, { hidden: true }).hidden).toBe(true);
  });

  test("appends new photos after the current general photos", () => {
    const request = planProductPatch(stored, { photos: { mode: "append", entries: [{ kind: "new", imageId: image(9) }, { kind: "existing", imageId: image(2) }] } });
    expect(request.photoIds).toEqual([image(1), image(2), image(3), image(9)]);
  });

  test("replaces the general photos with the listed order", () => {
    const request = planProductPatch(stored, { photos: { mode: "replace", entries: [{ kind: "existing", imageId: image(3) }, { kind: "existing", imageId: image(1) }] } });
    expect(request.photoIds).toEqual([image(3), image(1)]);
  });
});
