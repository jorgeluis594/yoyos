import { describe, expect, test } from "vitest";
import { err, ok } from "@shared/functional";
import type { Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CreateInput } from "@core/src/features/products/application/create";
import { createForAssistant, precheckCreateForAssistant, type AssistantCreateDependencies, type AssistantCreateRequest } from "@core/src/features/products/application/create-for-assistant";
import type { StoreCategory } from "@core/src/features/products/application/store-categories";

const store: StoreCategory[] = [{ id: "c1", name: "Blusas", normalizedName: "blusas" }, { id: "c2", name: "Ropa de verano", normalizedName: "ropa de verano" }];
const request = (extra: Partial<AssistantCreateRequest> = {}): AssistantCreateRequest => ({
  name: "Blusa lino", description: null, hidden: false, currency: "PEN", categoryNames: [],
  options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ values: ["S"], price: "59.90", stock: 2 }, { values: ["M"], price: 59.9, stock: 0 }], ...extra,
});

function setup(options: Readonly<{ owners?: Map<string, VariantId> }> = {}) {
  let counter = 0;
  const created: Omit<CreateInput, "warehouseId">[] = [];
  const deps: AssistantCreateDependencies = {
    listCategories: async () => ok(store),
    findSkuOwners: async () => ok(options.owners ?? new Map()),
    createProduct: async (input) => { created.push(input); return ok("p1" as ProductId); },
    readProduct: async () => ok({ id: "p1" } as unknown as Product),
    newId: () => `id-${++counter}`,
  };
  return { deps, created };
}

describe("create for assistants", () => {
  test("creates only the listed combinations", async () => {
    const { deps, created } = setup();
    const result = await createForAssistant({ ...request({ options: [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }],
      variants: [{ values: ["S", "Rojo"], price: 10, stock: 1 }, { values: ["L", "Azul"], price: 10, stock: 1 }, { values: ["M", "Rojo"], price: 10, stock: 1 }, { values: ["M", "Azul"], price: 10, stock: 1 }] }), photoIds: [] }, deps);
    expect(result.success).toBe(true);
    expect(created[0]!.variants).toHaveLength(4);
  });
  test("refuses an option value no variant uses, naming it", async () => {
    const { deps, created } = setup();
    const result = await createForAssistant({ ...request({ options: [{ name: "Talla", values: ["S", "M", "L", "XL"] }], variants: [{ values: ["S"], price: 1, stock: 0 }, { values: ["M"], price: 1, stock: 0 }, { values: ["L"], price: 1, stock: 0 }] }), photoIds: [] }, deps);
    expect(result).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "UNUSED_OPTION_VALUE", optionName: "Talla", valueName: "XL" }] } });
    expect(created).toHaveLength(0);
  });
  test("refuses an unknown category listing the store's categories", async () => {
    const { deps } = setup();
    const result = await createForAssistant({ ...request({ categoryNames: ["Zapatos"] }), photoIds: [] }, deps);
    expect(result).toMatchObject({ success: false, error: { issues: [{ reason: "UNKNOWN_CATEGORY", categoryName: "Zapatos", storeCategories: ["Blusas", "Ropa de verano"] }] } });
  });
  test("matches categories ignoring case, accents and repeated spaces", async () => {
    const { deps, created } = setup();
    const result = await createForAssistant({ ...request({ categoryNames: ["  ROPA  dé   verano", "blusas", "Blusas"] }), photoIds: [] }, deps);
    expect(result).toMatchObject({ success: true, data: { categories: ["Ropa de verano", "Blusas"] } });
    expect(created[0]!.categories).toEqual([{ kind: "existing", id: "c2" }, { kind: "existing", id: "c1" }]);
  });
  test("refuses a price with three decimals instead of rounding it", async () => {
    const { deps, created } = setup();
    const result = await createForAssistant({ ...request({ variants: [{ values: ["S"], price: "59.999", stock: 0 }, { values: ["M"], price: 10, stock: 0 }] }), photoIds: [] }, deps);
    expect(result).toMatchObject({ success: false, error: { issues: [{ reason: "INVALID_PRECISION", field: "salePrice", variantIndex: 0 }] } });
    expect(created).toHaveLength(0);
  });
  test("refuses a price written with thousands separators instead of saving it 1000 times smaller", async () => {
    const { deps, created } = setup();
    const result = await createForAssistant({ ...request({ variants: [{ values: ["S"], price: "1,500", stock: 0 }, { values: ["M"], price: 10, stock: 0 }] }), photoIds: [] }, deps);
    expect(result).toMatchObject({ success: false, error: { issues: [{ reason: "INVALID_PRECISION", field: "salePrice", variantIndex: 0 }] } });
    expect(created).toHaveLength(0);
  });
  test("reports a repeated combination and a used SKU together", async () => {
    const { deps } = setup({ owners: new Map([["a-1", "v1" as VariantId]]) });
    const issues = await precheckCreateForAssistant(request({ variants: [{ values: ["S"], price: 10, stock: 0, sku: "A-1" }, { values: ["S"], price: 10, stock: 0 }] }), deps);
    expect(issues.success && issues.data.map((issue) => issue.reason).sort()).toEqual(["DUPLICATE_COMBINATION", "DUPLICATE_COMBINATION", "DUPLICATE_SKU", "UNUSED_OPTION_VALUE"].sort());
  });
  test("creates the product hidden when en_catalogo is no", async () => {
    const { deps, created } = setup();
    await createForAssistant({ ...request({ hidden: true }), photoIds: [] }, deps);
    expect(created[0]).toMatchObject({ hidden: true, currency: "PEN" });
  });
  test("maps a rule the form refuses after the write into issues", async () => {
    const { deps } = setup();
    const result = await createForAssistant({ ...request(), photoIds: [] }, { ...deps, createProduct: async () => err({ code: "DUPLICATE_SKU", message: "x" }) });
    expect(result).toMatchObject({ success: false, error: { code: "ASSISTANT_INVALID", issues: [{ reason: "DUPLICATE_SKU" }] } });
  });
});
