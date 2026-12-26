import { describe, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { updateVariant, type UpdateVariantDependencies } from "@core/src/features/products/application/update-variant";
import type { Product, VariantId } from "@core/src/features/products/domain/product";
import { lAzul, mNegro, productId, shirts } from "@core/src/features/products/application/variant-action-fixtures";

const access = { companyId: "00000000-0000-4000-8000-0000000000aa" as never, userId: "00000000-0000-4000-8000-0000000000b1" as never };

function setup(owners: Record<string, VariantId> = {}, product: Product = shirts()) {
  const writes: unknown[] = [];
  const completed: unknown[] = [];
  const stockWrites: unknown[] = [];
  const tierWrites: unknown[] = [];
  const deps: UpdateVariantDependencies = {
    transaction: async <T, E extends { code: string; message: string }>(_companyId: unknown, work: () => Promise<Result<T, E>>) => work(),
    lockProduct: async () => ok(true),
    loadProduct: async () => ok(product),
    findSkuOwners: async (skus) => ok(new Map(skus.flatMap((sku) => owners[sku] ? [[sku, owners[sku]] as const] : []))),
    updateVariantFields: async (variantId, changes) => { writes.push({ variantId, changes }); return ok(undefined); },
    setVariantStock: async (input) => { stockWrites.push(input); return ok(undefined); },
    replaceVolumePrices: async (replace) => { tierWrites.push([...replace]); return ok(undefined); },
    clock: () => new Date(),
    observe: { completed: (summary) => completed.push(summary) },
  };
  return { deps, writes, completed, stockWrites, tierWrites };
}

describe("update variant", () => {
  test("writes only the changed fields, also on an inactive variant", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: lAzul, sku: " L-AZ ", salePrice: 30, purchasePrice: null }, access, context.deps);
    expect(result).toEqual({ success: true, data: productId });
    expect(context.writes).toEqual([{ variantId: lAzul, changes: { sku: "L-AZ", salePrice: { amount: 30, currency: "PEN" } } }]);
    expect(context.completed).toEqual([{ variantId: lAzul, fields: ["sku", "salePrice"] }]);
  });

  test("returns without writing when nothing changes", async () => {
    const context = setup();
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro, sku: "polo-mn", salePrice: 20 }, access, context.deps)).success).toBe(true);
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro }, access, context.deps)).success).toBe(true);
    expect(context.writes).toEqual([]);
  });

  test("reports a SKU owned by another variant as a DUPLICATE_SKU issue on sku", async () => {
    const context = setup({ "polo-x": lAzul });
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, sku: "POLO-X" }, access, context.deps);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "VALIDATION_ERROR",
      issues: [expect.objectContaining({ scope: "variant", variantId: mNegro, field: "sku", reason: "DUPLICATE_SKU" })] }) });
    const own = setup({ "polo-mn": mNegro });
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro, sku: "POLO-MN", salePrice: 21 }, access, own.deps)).success).toBe(true);
  });

  test("validates prices before looking SKUs up", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 0, purchasePrice: 1.234 }, access, context.deps);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: mNegro, field: "salePrice", reason: "INVALID_PRICE" }),
      expect.objectContaining({ field: "purchasePrice", reason: "INVALID_PRECISION" })] }) });
  });

  test("answers VARIANT_NOT_FOUND for a variant that is not in the product", async () => {
    const result = await updateVariant({ warehouseId: null, productId, variantId: "00000000-0000-4000-8000-0000000000ee" as VariantId, salePrice: 3 }, access, setup().deps);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "VARIANT_NOT_FOUND" }) });
  });

  test("saves a changed stock through setVariantStock", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: lAzul, salePrice: 30, stock: 7 }, access, context.deps);
    expect(result.success).toBe(true);
    expect(context.stockWrites).toEqual([{ warehouseId: null, counts: [{ variantId: lAzul, stock: 7 }] }]);
    expect(context.completed).toEqual([{ variantId: lAzul, fields: ["salePrice", "stock"] }]);
  });

  test("a stock-only patch calls setVariantStock and not updateVariantFields", async () => {
    const context = setup();
    expect((await updateVariant({ warehouseId: null, productId, variantId: lAzul, stock: 7 }, access, context.deps)).success).toBe(true);
    expect(context.writes).toEqual([]);
    expect(context.stockWrites).toHaveLength(1);
    expect(context.completed).toEqual([{ variantId: lAzul, fields: ["stock"] }]);
  });

  test("does not send stock to setVariantStock when it was not sent", async () => {
    const context = setup();
    await updateVariant({ warehouseId: null, productId, variantId: lAzul, salePrice: 30 }, access, context.deps);
    expect(context.stockWrites).toEqual([]);
    expect(context.completed).toEqual([{ variantId: lAzul, fields: ["salePrice"] }]);
  });

  test("does not send stock to setVariantStock when it equals the current count", async () => {
    const context = setup();
    await updateVariant({ warehouseId: null, productId, variantId: lAzul, stock: 6 }, access, context.deps);
    expect(context.stockWrites).toEqual([]);
    expect(context.writes).toEqual([]);
    expect(context.completed).toEqual([]);
  });

  test("reports stock, price and SKU issues together and writes nothing", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 0, sku: "x".repeat(101), stock: 2.5 }, access, context.deps);
    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "VALIDATION_ERROR" }) });
    if (result.success || result.error.code !== "VALIDATION_ERROR") return;
    expect(result.error.issues.map((issue) => "field" in issue ? `${issue.field}:${issue.reason}` : "")).toEqual(["sku:TOO_LONG", "salePrice:INVALID_PRICE", "stock:INVALID_STOCK"]);
    expect(context.writes).toEqual([]);
    expect(context.stockWrites).toEqual([]);
  });
});

describe("update variant volume prices", () => {
  const money = (amount: number) => ({ amount, currency: "PEN" as const });
  const tiers = [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }];
  const stored = tiers.map((tier) => ({ minQuantity: tier.minQuantity, unitPrice: money(tier.unitPrice) }));
  const withTiers = (): Product => ({ ...shirts(), variants: shirts().variants.map((item) => item.id === mNegro ? { ...item, volumePrices: stored } : item) as unknown as Product["variants"] });

  test("replaces the tiers when sent and leaves them when omitted", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, volumePrices: [...tiers].reverse() }, access, context.deps);
    expect(result.success).toBe(true);
    expect(context.tierWrites).toEqual([[[mNegro, stored]]]);
    expect(context.completed).toEqual([{ variantId: mNegro, fields: ["volumePrices"] }]);
    const omitted = setup({}, withTiers());
    await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 25 }, access, omitted.deps);
    expect(omitted.tierWrites).toEqual([]);
  });

  test("an empty list removes every tier", async () => {
    const context = setup({}, withTiers());
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro, volumePrices: [] }, access, context.deps)).success).toBe(true);
    expect(context.tierWrites).toEqual([[[mNegro, []]]]);
  });

  test("sending the same tiers writes nothing", async () => {
    const context = setup({}, withTiers());
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro, volumePrices: tiers }, access, context.deps)).success).toBe(true);
    expect(context.tierWrites).toEqual([]);
    expect(context.completed).toEqual([]);
  });

  test("a tier not below the sale price is refused on volumePrices with its index and nothing is written", async () => {
    const context = setup();
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 25, volumePrices: [{ minQuantity: 10, unitPrice: 20 }, { minQuantity: 20, unitPrice: 25 }] }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: mNegro, field: "volumePrices", tierIndex: 1, reason: "NOT_BELOW_SALE_PRICE" })] } });
    expect(context.tierWrites).toEqual([]);
    expect(context.writes).toEqual([]);
  });

  test("lowering the sale price to or below a stored tier is refused on salePrice with the conflicting tier", async () => {
    const context = setup({}, withTiers());
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 7 }, access, context.deps);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: mNegro, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 8, minQuantity: 10 })] } });
    expect(JSON.stringify(result)).not.toContain("tierIndex");
    expect(context.writes).toEqual([]);
  });

  test("lowering the sale price together with tiers below it saves both", async () => {
    const context = setup({}, withTiers());
    const result = await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 7, volumePrices: [{ minQuantity: 10, unitPrice: 6 }] }, access, context.deps);
    expect(result.success).toBe(true);
    expect(context.writes).toEqual([{ variantId: mNegro, changes: { salePrice: money(7) } }]);
    expect(context.tierWrites).toEqual([[[mNegro, [{ minQuantity: 10, unitPrice: money(6) }]]]]);
    expect(context.completed).toEqual([{ variantId: mNegro, fields: ["salePrice", "volumePrices"] }]);
  });

  test("keeping the sale price never rechecks stored tiers", async () => {
    const context = setup({}, withTiers());
    expect((await updateVariant({ warehouseId: null, productId, variantId: mNegro, salePrice: 20, purchasePrice: 3 }, access, context.deps)).success).toBe(true);
  });
});
