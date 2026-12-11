import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import { getProduct, type GetDependencies } from "@core/src/features/products/application/get";
import type { ImageId, OptionId, OptionText, OptionValueId, Product, ProductId, ProductPhotos, VariantId } from "@core/src/features/products/domain/product";

const productId = "00000000-0000-4000-8000-0000000000a1" as ProductId;
const image = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as ImageId;
const photos = (...ids: ImageId[]) => ids as unknown as ProductPhotos;

const product = (general: ProductPhotos, rojo: ProductPhotos, azul: ProductPhotos): Product => ({
  id: productId, name: "Polo", photoIds: general, currency: "PEN", qrCode: "q", status: "active", hidden: false, createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 1,
  options: [{ id: "o-color" as OptionId, name: "Color" as OptionText, values: [
    { id: "v-rojo" as OptionValueId, name: "Rojo" as OptionText, photoIds: rojo }, { id: "v-azul" as OptionValueId, name: "Azul" as OptionText, photoIds: azul }] }],
  variants: [{ id: "a" as VariantId, productId, combination: { ["o-color" as OptionId]: "v-rojo" as OptionValueId }, salePrice: { amount: 10, currency: "PEN" }, volumePrices: [], qrCode: "qa", status: "active", stock: { variantId: "a" as VariantId, quantity: 0 } }],
});

function deps(stored: Product, unresolved: readonly ImageId[] = []): GetDependencies & { lookups: (readonly ImageId[])[] } {
  const lookups: (readonly ImageId[])[] = [];
  return {
    lookups,
    repository: { get: async () => ok(stored) },
    readProductCategories: async () => ok([]),
    findOrderedVariantIds: async () => ok(new Set()),
    snapshot: (read) => read(),
    resolveImages: async (ids) => { lookups.push(ids); return ok({ images: ids.filter((id) => !unresolved.includes(id)).map((id) => ({ id, url: `https://img/${id}` })), failures: [] }); },
  };
}

describe("get product", () => {
  test("resolves general and value photos with one lookup", async () => {
    const context = deps(product(photos(image(1)), photos(image(2), image(3)), photos()));
    const result = await getProduct(productId, context);
    expect(context.lookups).toHaveLength(1);
    expect(result).toMatchObject({ success: true, data: { photos: [{ id: image(1) }], valuePhotos: { "v-rojo": [{ id: image(2), url: `https://img/${image(2)}` }, { id: image(3) }], "v-azul": [] } } });
  });

  test("a product without photos looks nothing up and gives every value an empty list", async () => {
    const context = deps(product(photos(), photos(), photos()));
    expect(await getProduct(productId, context)).toMatchObject({ success: true, data: { photos: [], valuePhotos: { "v-rojo": [], "v-azul": [] } } });
    expect(context.lookups).toEqual([]);
  });

  test("fails the detail as IMAGE_NOT_FOUND when a value photo cannot be resolved", async () => {
    const result = await getProduct(productId, deps(product(photos(image(1)), photos(image(2)), photos()), [image(2)]));
    expect(result).toMatchObject({ success: false, error: { code: "IMAGE_NOT_FOUND" } });
  });
});
