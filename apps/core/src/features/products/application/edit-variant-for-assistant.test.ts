import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { editVariantForAssistant, type EditVariantForAssistantDependencies } from "@core/src/features/products/application/edit-variant-for-assistant";
import { updateVariant, type UpdateVariantDependencies } from "@core/src/features/products/application/update-variant";
import { changeVariantStatus, type ChangeVariantStatusDependencies } from "@core/src/features/products/application/change-variant-status";
import type { Product, VariantId } from "@core/src/features/products/domain/product";
import { lAzul, mAzul, mNegro, productId, shirts, simple } from "@core/src/features/products/application/variant-action-fixtures";

const access = { companyId: "00000000-0000-4000-8000-0000000000aa" as never, userId: "00000000-0000-4000-8000-0000000000b1" as never };

function setup(product: Product = shirts(), skuOwners: Record<string, VariantId> = {}) {
  let current = product;
  const stockWrites: unknown[] = [];
  const fieldWrites: unknown[] = [];
  const statusWrites: unknown[] = [];
  const base = {
    transaction: async <T, E extends { code: string; message: string }>(_id: unknown, work: () => Promise<Result<T, E>>) => work(),
    lockProduct: async () => ok(true), loadProduct: async () => ok(current), clock: () => new Date(),
  };
  const update: UpdateVariantDependencies = { ...base, findSkuOwners: async (skus) => ok(new Map(skus.flatMap((sku) => skuOwners[sku] ? [[sku, skuOwners[sku]] as const] : []))),
    updateVariantFields: async (variantId, changes) => { fieldWrites.push({ variantId, changes }); return ok(undefined); },
    setVariantStock: async (input) => {
      stockWrites.push(input);
      current = { ...current, variants: current.variants.map((v) => input.counts.some((c) => c.variantId === v.id) ? { ...v, stock: { ...v.stock, quantity: input.counts[0]!.stock } } : v) } as unknown as Product;
      return ok(undefined);
    },
    replaceVolumePrices: async () => ok(undefined) };
  const status: ChangeVariantStatusDependencies = { ...base, setVariantStatus: async (variantId, next) => {
    statusWrites.push({ variantId, status: next });
    current = { ...current, variants: current.variants.map((v) => v.id === variantId ? { ...v, status: next } : v) } as unknown as Product;
    return ok(undefined);
  } };
  const deps: EditVariantForAssistantDependencies = {
    lockProduct: async () => ok(true), loadProduct: async () => ok(current),
    findSkuProduct: async (sku) => ok(current.variants.some((v) => v.sku?.toLowerCase() === sku) ? productId : null),
    updateVariant: (input) => updateVariant({ ...input, warehouseId: null }, access, update),
    changeVariantStatus: (input) => changeVariantStatus(input, access, status),
  };
  return { deps, stockWrites, fieldWrites, statusWrites };
}

describe("edit variant for assistant", () => {
  test("finds a variant by its current SKU", async () => {
    const context = setup();
    const result = await editVariantForAssistant({ ref: { sku: " polo-MN " }, changes: { priceCents: 2500 } }, context.deps);
    expect(result).toEqual({ success: true, data: expect.objectContaining({ before: expect.objectContaining({ id: mNegro }) }) });
    expect(context.fieldWrites).toEqual([{ variantId: mNegro, changes: { salePrice: { amount: 25, currency: "PEN" } } }]);
    expect(await editVariantForAssistant({ ref: { sku: "nope" }, changes: { priceCents: 2500 } }, context.deps)).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
  });

  test("clears the SKU with null", async () => {
    const context = setup();
    const result = await editVariantForAssistant({ ref: { productId, combination: "M / Negro" }, changes: { sku: null } }, context.deps);
    expect(result.success).toBe(true);
    expect(context.fieldWrites).toEqual([{ variantId: mNegro, changes: { sku: null } }]);
  });

  test("writes stock through setVariantStock", async () => {
    const context = setup(shirts({ [mAzul]: 2 }));
    const result = await editVariantForAssistant({ ref: { productId, combination: "azul / m" }, changes: { stock: 5, priceCents: 3000, active: false } }, context.deps);
    expect(context.stockWrites).toEqual([{ warehouseId: null, counts: [{ variantId: mAzul, stock: 5 }] }]);
    expect(context.statusWrites).toEqual([{ variantId: mAzul, status: "inactive" }]);
    expect(result).toEqual({ success: true, data: expect.objectContaining({
      before: expect.objectContaining({ id: mAzul, status: "active", stock: { variantId: mAzul, quantity: 2 } }),
      after: expect.objectContaining({ id: mAzul, status: "inactive", stock: { variantId: mAzul, quantity: 5 } }) }) });
  });

  test("runs one variant action per kind of change sent and none for a repeat", async () => {
    const context = setup();
    await editVariantForAssistant({ ref: { productId, combination: "M / Negro" }, changes: { active: true } }, context.deps);
    await editVariantForAssistant({ ref: { productId, combination: "L / Azul" }, changes: { stock: 6 } }, context.deps);
    expect(context.statusWrites).toEqual([]);
    expect(context.stockWrites).toEqual([]);
    const only = await editVariantForAssistant({ ref: { productId, combination: "L / Azul" }, changes: { active: true } }, context.deps);
    expect(context.statusWrites).toEqual([{ variantId: lAzul, status: "active" }]);
    expect(only.success && only.data.after.status).toBe("active");
  });

  test("refuses to deactivate the only variant of a product without options", async () => {
    const context = setup(simple());
    const result = await editVariantForAssistant({ ref: { productId, combination: null }, changes: { priceCents: 1000, active: false } }, context.deps);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "PRODUCT_WITHOUT_OPTIONS" }) });
    expect(context.fieldWrites).toEqual([]);
  });

  test("answers the form's issues as assistant issues and an ambiguous or unknown combination as its own error", async () => {
    const context = setup(shirts(), { "polo-x": lAzul });
    const invalid = await editVariantForAssistant({ ref: { productId, combination: "M / Negro" }, changes: { sku: "POLO-X", priceCents: 0 } }, context.deps);
    expect(invalid).toEqual({ success: false, error: expect.objectContaining({ code: "ASSISTANT_INVALID", issues: expect.arrayContaining([expect.objectContaining({ field: "salePrice", reason: "INVALID_PRICE" })]) }) });
    const raced = { ...context.deps, updateVariant: async () => ({ success: false as const, error: { code: "DUPLICATE_SKU", message: "SKU is already used" } }) };
    expect(await editVariantForAssistant({ ref: { productId, combination: "M / Negro" }, changes: { sku: "POLO-X" } }, raced))
      .toEqual({ success: false, error: expect.objectContaining({ code: "ASSISTANT_INVALID", issues: [{ reason: "DUPLICATE_SKU", field: "sku" }] }) });
    expect(await editVariantForAssistant({ ref: { productId, combination: "XXL / Negro" }, changes: { stock: 1 } }, context.deps)).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
  });
});
