import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Category, CategoryId, CategoryName } from "@core/src/features/products/domain/category";
import type { ImageId, OptionId, OptionText, OptionValueId, Product, ProductId, ProductPhotos, VariantId } from "@core/src/features/products/domain/product";
import { editProductForAssistant, precheckEditForAssistant, type AssistantEditDependencies, type AssistantEditPatch } from "@core/src/features/products/application/edit-product-for-assistant";
import type { SaveProductInput } from "@core/src/features/products/application/save-product";

const productId = "00000000-0000-4000-8000-0000000000a1" as ProductId;
const talla = { id: "o-talla" as OptionId, name: "Talla" as OptionText, values: [{ id: "v-m" as OptionValueId, name: "M" as OptionText, photoIds: [] }, { id: "v-l" as OptionValueId, name: "L" as OptionText, photoIds: [] }] as unknown as Product["options"][number]["values"] };
const image = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` as ImageId;
const variant = (id: string, size: string, extra: Partial<Product["variants"][number]> = {}): Product["variants"][number] => ({
  id: id as VariantId, productId, combination: { [talla.id]: size as OptionValueId }, salePrice: { amount: 50, currency: "PEN" }, volumePrices: [], qrCode: `qr-${id}`, status: "active",
  stock: { variantId: id as VariantId, quantity: 4 }, ...extra });
const stored: Product = { id: productId, name: "Polo", photoIds: [image(1), image(2)] as unknown as ProductPhotos, currency: "PEN", qrCode: "q", status: "active", hidden: false,
  createdAt: new Date(0), updatedAt: new Date(0), structureVersion: 3, options: [talla],
  variants: [variant("a", "v-m"), variant("b", "v-l", { volumePrices: [{ minQuantity: 6, unitPrice: { amount: 45, currency: "PEN" } }] })] };

const store = [["c-blusas", "Blusas"], ["c-faldas", "Faldas"], ["c-moda", "Moda"]].map(([id, name]) => ({ id, name, normalizedName: name.toLowerCase() }));
const category = (name: string): Category => ({ id: store.find((entry) => entry.name === name)!.id as CategoryId, name: name as CategoryName });

function setup(options: Readonly<{ product?: Product | null; categories?: readonly string[]; save?: AssistantEditDependencies["saveProduct"] }> = {}) {
  const saves: SaveProductInput[] = [];
  const deps: AssistantEditDependencies = {
    lockProduct: async () => ok(options.product === undefined ? stored : options.product),
    listCategories: async () => ok(store),
    readProductCategories: async () => ok(options.categories ?? []),
    saveProduct: async (input) => {
      saves.push(input);
      if (options.save) return options.save(input);
      const names = input.categories?.flatMap((entry) => entry.kind === "existing" ? [store.find((candidate) => candidate.id === entry.id)!.name as CategoryName] : []);
      const product = { ...stored, name: input.name } as Product;
      return ok({ detail: { product, orderedVariantIds: new Set<VariantId>(), categories: (names ?? options.categories ?? []).map(category), photos: [], valuePhotos: {} }, hidLastOffered: false });
    },
  };
  return { deps, saves };
}

describe("editProductForAssistant", () => {
  test("replaces the categories in the order sent", async () => {
    const { deps, saves } = setup({ categories: ["Blusas"] });
    const edited = await editProductForAssistant({ productId, patch: { categoryNames: ["moda", "BLUSAS", "Moda"] } }, deps);
    expect(edited.success).toBe(true);
    expect(saves[0]!.categories).toEqual([{ kind: "existing", id: "c-moda" }, { kind: "existing", id: "c-blusas" }]);
    if (edited.success) {
      expect(edited.data.beforeCategories).toEqual(["Blusas"]);
      expect(edited.data.afterCategories).toEqual(["Moda", "Blusas"]);
    }
  });

  test("refuses an unknown category listing the store's categories and saves nothing", async () => {
    const { deps, saves } = setup();
    const edited = await editProductForAssistant({ productId, patch: { categoryNames: ["Zapatos"] } }, deps);
    expect(edited).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "UNKNOWN_CATEGORY", categoryName: "Zapatos", storeCategories: ["Blusas", "Faldas", "Moda"] }] } });
    expect(saves).toHaveLength(0);
  });

  test("answers PRODUCT_NOT_FOUND for a product that is not the store's", async () => {
    const { deps } = setup({ product: null });
    expect(await editProductForAssistant({ productId, patch: { name: "x" } }, deps)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  });

  test("refuses a photo that is not a photo of the product, naming its position", async () => {
    const { deps, saves } = setup();
    const edited = await editProductForAssistant({ productId, patch: { photos: { mode: "replace", entries: [{ kind: "existing", imageId: image(1) }, { kind: "existing", imageId: image(7) }] } } }, deps);
    expect(edited).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "PHOTO_NOT_FOUND", photoIndex: 1 }] } });
    expect(saves).toHaveLength(0);
  });

  test("returns the product before and after with the categories and the hidden notice", async () => {
    const { deps } = setup({ categories: ["Faldas"] });
    const edited = await editProductForAssistant({ productId, patch: { name: "Polo nuevo" } }, deps);
    expect(edited).toMatchObject({ success: true, data: { before: { name: "Polo" }, after: { name: "Polo nuevo" }, beforeCategories: ["Faldas"], afterCategories: ["Faldas"], hidLastOffered: false } });
  });

  test("passes the save's rejection as issues naming the variant", async () => {
    const { deps } = setup({ save: async () => err({ code: "VALIDATION_ERROR", message: "Invalid", issues: [{ scope: "variant", variantId: "b", field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 45, minQuantity: 6, message: "x" }] }) });
    const edited = await editProductForAssistant({ productId, patch: { priceCents: 4000 } }, deps);
    expect(edited).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", amountCents: 4500, variantIndex: 1, variantValues: ["L"] }] } });
  });
});

describe("precheckEditForAssistant", () => {
  const precheck = (patch: AssistantEditPatch, product: Product | null = stored) => {
    const { deps } = setup();
    return precheckEditForAssistant({ productId, patch }, { ...deps, loadProduct: async () => ok(product) });
  };

  test("refuses a price below a variant's first volume price naming the variant", async () => {
    const checked = await precheck({ priceCents: 4000 });
    expect(checked).toMatchObject({ success: true, data: [{ reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", field: "salePrice", amountCents: 4500, variantIndex: 1, variantValues: ["L"] }] });
  });

  test("accepts a price above every volume price", async () => {
    expect(await precheck({ priceCents: 4600 })).toEqual({ success: true, data: [] });
  });

  test("reports an unknown category together with an invalid name", async () => {
    const checked = await precheck({ name: "x".repeat(300), categoryNames: ["Zapatos"] });
    expect(checked.success && checked.data.map((issue) => issue.reason).sort()).toEqual(["TOO_LONG", "UNKNOWN_CATEGORY"]);
  });

  test("answers PRODUCT_NOT_FOUND when the product is not the store's", async () => {
    expect(await precheck({ name: "x" }, null)).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  });
});
