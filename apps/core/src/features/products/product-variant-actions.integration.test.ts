import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi, type MockInstance } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import { productRepository } from "@core/src/features/products/infrastructure/repository";
import { deleteSeededProducts, seedProduct, type SeededProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { Product, ProductId, VariantId } from "@core/src/features/products/domain/product";

const companyId = randomUUID();
const otherCompanyId = randomUUID();

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyId, otherCompanyId]) await withTenantIsolation(id, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await prisma.company.deleteMany({ where: { id } });
  });
});

type Entry = Record<string, unknown>;
let infoLog: MockInstance<typeof log.info>;
beforeEach(() => { infoLog = vi.spyOn(log, "info").mockImplementation(() => undefined); });
afterEach(() => { infoLog.mockRestore(); });

const events = (name: string) => infoLog.mock.calls.map(([entry]) => entry as unknown as Entry).filter((entry) => entry.event === name);
const asCompany = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);
const ids = (seeded: SeededProduct, index = 0) => ({ productId: seeded.productId as ProductId, variantId: seeded.variantIds[index] as VariantId });

async function load(seeded: SeededProduct): Promise<Product> {
  const loaded = await asCompany(() => productRepository.get(seeded.productId as ProductId));
  if (!loaded.success || !loaded.data) throw new Error("Product was not loaded");
  return loaded.data;
}
const variantOf = (product: Product, variantId: string) => product.variants.find((variant) => variant.id === variantId)!;

/** Talla S, M with sku/price/stock set; a product with options. */
const sizeProduct = (variants: Parameters<typeof seedProduct>[0] = {}) => asCompany(() => seedProduct({
  name: "Polo", options: [{ name: "Talla", values: ["S", "M", "L"] }],
  variants: [{ attributes: { Talla: "S" }, sku: `S-${randomUUID().slice(0, 6)}`, salePrice: 50, purchasePrice: 20, stock: 0 }, { attributes: { Talla: "M" }, sku: `M-${randomUUID().slice(0, 6)}`, salePrice: 60, stock: 4 },
    { attributes: { Talla: "L" }, salePrice: 70, stock: 0 }], ...variants }));

let orderNumber = 5001n;
async function orderWith(variantId: string) {
  const id = randomUUID();
  const createdAt = new Date();
  await asCompany(async () => {
    await prisma.order.create({ data: { id, number: orderNumber++, currency: "PEN", total: 10, itemsTotal: 10, createdAt, fromCatalog: true, checkoutEnabledAt: new Date() } });
    await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId, productName: "Polo", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
  });
}

test("updating every field of a variant stores it, answers the refreshed product and logs the fields that changed in a fixed order", async () => {
  const seeded = await sizeProduct();
  const { productId, variantId } = ids(seeded, 1);
  const updated = await asCompany(() => productVariantActions.update({ productId, variantId, sku: "  NEW-SKU ", salePrice: 80, purchasePrice: 30.5, stock: 9,
    volumePrices: [{ minQuantity: 10, unitPrice: 60 }, { minQuantity: 5, unitPrice: 70 }] }));
  expect(updated.success).toBe(true);
  if (!updated.success) return;
  const detail = variantOf(updated.data.product, variantId);
  expect(detail).toMatchObject({ sku: "NEW-SKU", salePrice: { amount: 80, currency: "PEN" }, purchasePrice: { amount: 30.5, currency: "PEN" }, stock: { quantity: 9 } });
  expect(detail.volumePrices.map((tier) => [tier.minQuantity, tier.unitPrice.amount])).toEqual([[5, 70], [10, 60]]);
  const stored = variantOf(await load(seeded), variantId);
  expect(stored).toMatchObject({ sku: "NEW-SKU", salePrice: { amount: 80 }, purchasePrice: { amount: 30.5 }, stock: { quantity: 9 } });
  expect(events("product_variant_updated")).toHaveLength(1);
  expect(events("product_variant_updated")[0]).toMatchObject({ companyId, productId, variantId, fields: ["sku", "salePrice", "purchasePrice", "stock", "volumePrices"] });
  expect(events("product_variant_action_rejected")).toHaveLength(0);
});

test("updating a variant with what it already has writes nothing and logs no completion", async () => {
  const seeded = await sizeProduct();
  const before = await load(seeded);
  const { productId, variantId } = ids(seeded, 1);
  const current = variantOf(before, variantId);
  const result = await asCompany(() => productVariantActions.update({ productId, variantId, sku: current.sku!.toUpperCase(), salePrice: current.salePrice.amount, purchasePrice: null, stock: current.stock.quantity, volumePrices: [] }));
  expect(result.success).toBe(true);
  expect(events("product_variant_updated")).toHaveLength(0);
  const after = await load(seeded);
  expect(variantOf(after, variantId)).toMatchObject({ sku: current.sku, salePrice: { amount: 60 }, stock: { quantity: 4 } });
  expect(variantOf(after, variantId).purchasePrice).toBeUndefined();
});

test("updating with an empty sku clears it and clearing the purchase price removes it", async () => {
  const seeded = await sizeProduct();
  const { productId, variantId } = ids(seeded, 0);
  const result = await asCompany(() => productVariantActions.update({ productId, variantId, sku: "", purchasePrice: null }));
  expect(result.success).toBe(true);
  const stored = variantOf(await load(seeded), variantId);
  expect(stored.sku).toBeUndefined();
  expect(stored.purchasePrice).toBeUndefined();
  expect(events("product_variant_updated")[0]).toMatchObject({ fields: ["sku", "purchasePrice"] });
});

test("the sku of another variant of the company is refused case-insensitively, but the variant's own sku in another case is not a conflict", async () => {
  const seeded = await sizeProduct();
  const other = await sizeProduct();
  const { productId, variantId } = ids(seeded, 0);
  const ownSku = variantOf(await load(seeded), variantId).sku!;
  const otherSku = variantOf(await load(other), other.variantIds[0]!).sku!;
  const refused = await asCompany(() => productVariantActions.update({ productId, variantId, sku: `  ${otherSku.toLowerCase()} ` }));
  expect(refused).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", message: "Invalid variant",
    issues: [{ scope: "variant", variantId, field: "sku", reason: "DUPLICATE_SKU", message: "SKU is already used" }] } });
  expect(variantOf(await load(seeded), variantId).sku).toBe(ownSku);
  expect(events("product_variant_action_rejected")).toEqual([expect.objectContaining({ companyId, productId, variantId, action: "update", errorCode: "VALIDATION_ERROR", reasons: ["DUPLICATE_SKU"] })]);
  const allowed = await asCompany(() => productVariantActions.update({ productId, variantId, sku: ownSku.toLowerCase() }));
  expect(allowed.success).toBe(true);
});

test("the same sku can be used in another company, and a product of another company is not found", async () => {
  const seeded = await sizeProduct();
  const mine = variantOf(await load(seeded), seeded.variantIds[0]!).sku!;
  const foreign = await withTenantIsolation(otherCompanyId, () => seedProduct({ options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" }, sku: "ONLY-OTHER" }] }));
  const result = await withTenantIsolation(otherCompanyId, () => productVariantActions.update({ productId: foreign.productId as ProductId, variantId: foreign.variantIds[0] as VariantId, sku: mine }));
  expect(result.success).toBe(true);
  const missing = await asCompany(() => productVariantActions.update({ productId: foreign.productId as ProductId, variantId: foreign.variantIds[0] as VariantId, sku: "x" }));
  expect(missing).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND", message: "Product does not exist" } });
});

test("update refuses invalid values with an issue each, and logs the distinct reasons once and never the values", async () => {
  const seeded = await sizeProduct();
  const { productId, variantId } = ids(seeded, 0);
  const result = await asCompany(() => productVariantActions.update({ productId, variantId, salePrice: 0, purchasePrice: -1, stock: -3 }));
  expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  if (result.success) return;
  expect((result.error as { issues?: unknown }).issues).toEqual([
    { scope: "variant", variantId, field: "salePrice", reason: "INVALID_PRICE", minimum: 0.01, maximum: 999_999_999.99, message: "Invalid price" },
    { scope: "variant", variantId, field: "purchasePrice", reason: "INVALID_PRICE", minimum: 0, maximum: 999_999_999.99, message: "Invalid price" },
    { scope: "variant", variantId, field: "stock", reason: "INVALID_STOCK", message: "Invalid stock" },
  ]);
  // The patch issues come first and the stock one after them; a stock alone is reported on its own.
  const stockOnly = await asCompany(() => productVariantActions.update({ productId, variantId, stock: 1.5 }));
  expect(stockOnly).toMatchObject({ success: false, error: { issues: [{ scope: "variant", variantId, field: "stock", reason: "INVALID_STOCK", message: "Invalid stock" }] } });
  const rejected = events("product_variant_action_rejected");
  expect(rejected).toHaveLength(2);
  expect(rejected[0]).toMatchObject({ reasons: ["INVALID_PRICE", "INVALID_STOCK"], errorCode: "VALIDATION_ERROR", action: "update" });
  expect(rejected[1]).toMatchObject({ reasons: ["INVALID_STOCK"] });
  expect(JSON.stringify(rejected)).not.toContain("999999999");
  expect(variantOf(await load(seeded), variantId).stock.quantity).toBe(0);
});

test("update refuses a stock that overflows the product total and a price with more than two decimals", async () => {
  const seeded = await sizeProduct();
  const { productId, variantId } = ids(seeded, 0);
  const overflow = await asCompany(() => productVariantActions.update({ productId, variantId, stock: Number.MAX_SAFE_INTEGER }));
  expect(overflow).toMatchObject({ success: false, error: { issues: [{ scope: "variant", variantId, field: "stock", reason: "INVALID_TOTAL_STOCK", message: "Total stock exceeds the supported range" }] } });
  const exactly = await asCompany(() => productVariantActions.update({ productId, variantId, stock: Number.MAX_SAFE_INTEGER - 4 }));
  expect(exactly.success).toBe(true);
  const precision = await asCompany(() => productVariantActions.update({ productId, variantId, salePrice: 10.123 }));
  expect(precision).toMatchObject({ success: false, error: { issues: [{ field: "salePrice", reason: "INVALID_PRECISION", maxDecimals: 2, message: "Price has too many decimals" }] } });
});

test("update checks volume prices against the sale price the request leaves and a lowered price against the stored tiers", async () => {
  const seeded = await sizeProduct();
  const { productId, variantId } = ids(seeded, 1);
  const tooHigh = await asCompany(() => productVariantActions.update({ productId, variantId, volumePrices: [{ minQuantity: 3, unitPrice: 60 }, { minQuantity: 3, unitPrice: 50 }] }));
  expect(tooHigh).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR" } });
  if (tooHigh.success) return;
  expect(((tooHigh.error as unknown as { issues: Record<string, unknown>[] }).issues).map((issue) => [issue.scope, issue.field, issue.reason, issue.tierIndex])).toEqual(expect.arrayContaining([
    ["variant", "volumePrices", "NOT_BELOW_SALE_PRICE", 0], ["variant", "volumePrices", "DUPLICATE_MIN_QUANTITY", 1],
  ]));
  const saved = await asCompany(() => productVariantActions.update({ productId, variantId, volumePrices: [{ minQuantity: 5, unitPrice: 40 }] }));
  expect(saved.success).toBe(true);
  const lowered = await asCompany(() => productVariantActions.update({ productId, variantId, salePrice: 40 }));
  expect(lowered).toMatchObject({ success: false, error: { issues: [{ scope: "variant", variantId, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 40, minQuantity: 5, message: "Sale price must be above the volume prices" }] } });
  const unchangedPrice = await asCompany(() => productVariantActions.update({ productId, variantId, salePrice: 60 }));
  expect(unchangedPrice.success).toBe(true);
  const sameTiers = events("product_variant_updated").length;
  await asCompany(() => productVariantActions.update({ productId, variantId, volumePrices: [{ minQuantity: 5, unitPrice: 40 }] }));
  expect(events("product_variant_updated")).toHaveLength(sameTiers);
  const cleared = await asCompany(() => productVariantActions.update({ productId, variantId, volumePrices: [] }));
  expect(cleared.success).toBe(true);
  expect(variantOf(await load(seeded), variantId).volumePrices).toEqual([]);
});

test("a missing product or variant is answered not found and logged as a rejection without values", async () => {
  const seeded = await sizeProduct();
  const missingProduct = await asCompany(() => productVariantActions.changeStatus({ productId: randomUUID() as ProductId, variantId: seeded.variantIds[0] as VariantId, status: "inactive" }));
  expect(missingProduct).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND", message: "Product does not exist" } });
  const missingVariant = await asCompany(() => productVariantActions.update({ productId: seeded.productId as ProductId, variantId: randomUUID() as VariantId, salePrice: 5 }));
  expect(missingVariant).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND", message: "Variant does not exist" } });
  const rejected = events("product_variant_action_rejected");
  expect(rejected).toEqual([
    expect.objectContaining({ action: "change_status", errorCode: "PRODUCT_NOT_FOUND", reasons: [], companyId }),
    expect.objectContaining({ action: "update", errorCode: "VARIANT_NOT_FOUND", reasons: [], productId: seeded.productId }),
  ]);
});

test("changing the status counts the active variants, does nothing when it is already that status and refuses a product without options", async () => {
  const seeded = await sizeProduct();
  const first = ids(seeded, 0);
  const off = await asCompany(() => productVariantActions.changeStatus({ ...first, status: "inactive" }));
  expect(off.success).toBe(true);
  expect(variantOf(await load(seeded), first.variantId).status).toBe("inactive");
  expect(events("product_variant_status_changed")).toEqual([expect.objectContaining({ companyId, ...first, status: "inactive", activeVariantCount: 2 })]);
  await asCompany(() => productVariantActions.changeStatus({ ...first, status: "inactive" }));
  expect(events("product_variant_status_changed")).toHaveLength(1);
  const back = await asCompany(() => productVariantActions.changeStatus({ ...first, status: "active" }));
  expect(back.success).toBe(true);
  expect(events("product_variant_status_changed")[1]).toMatchObject({ status: "active", activeVariantCount: 3 });
  const plain = await asCompany(() => seedProduct({ name: "Sin opciones", variants: [{ salePrice: 5 }] }));
  const refused = await asCompany(() => productVariantActions.changeStatus({ ...ids(plain), status: "inactive" }));
  expect(refused).toMatchObject({ success: false, error: { code: "PRODUCT_WITHOUT_OPTIONS", message: "Product has no options" } });
  expect(events("product_variant_action_rejected")).toEqual([expect.objectContaining({ action: "change_status", errorCode: "PRODUCT_WITHOUT_OPTIONS" })]);
});

test("the last active variant can be deactivated and the count falls to zero", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] }));
  const result = await asCompany(() => productVariantActions.changeStatus({ ...ids(seeded), status: "inactive" }));
  expect(result.success).toBe(true);
  expect(events("product_variant_status_changed")[0]).toMatchObject({ activeVariantCount: 0 });
});

test("moving a variant to a value of another variant of the same product that is free updates its link and drops the value it emptied", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Rojo", "Azul"] }],
    variants: [{ attributes: { Talla: "S", Color: "Rojo" } }, { attributes: { Talla: "M", Color: "Rojo" } }] }));
  const { productId } = ids(seeded);
  const entries = (talla: string, color: string) => [{ optionId: seeded.optionIds.Talla!, valueId: seeded.valueIds.Talla![talla]! }, { optionId: seeded.optionIds.Color!, valueId: seeded.valueIds.Color![color]! }];
  const moved = await asCompany(() => productVariantActions.changeCombination({ productId, variantId: seeded.variantIds[0] as VariantId, values: entries("S", "Azul") }));
  expect(moved.success).toBe(true);
  expect(events("product_variant_combination_changed")).toEqual([expect.objectContaining({ companyId, productId, createdValue: false, removedValues: 0 })]);
  const same = await asCompany(() => productVariantActions.changeCombination({ productId, variantId: seeded.variantIds[0] as VariantId, values: entries("S", "Azul") }));
  expect(same.success).toBe(true);
  expect(events("product_variant_combination_changed")).toHaveLength(1);
  const duplicate = await asCompany(() => productVariantActions.changeCombination({ productId, variantId: seeded.variantIds[0] as VariantId, values: entries("M", "Rojo") }));
  expect(duplicate).toMatchObject({ success: false, error: { code: "DUPLICATE_COMBINATION", message: "Combination is already used" } });
  // Moving the Azul variant to a value that makes Azul empty removes that value from the product.
  const back = await asCompany(() => productVariantActions.changeCombination({ productId, variantId: seeded.variantIds[0] as VariantId, values: entries("S", "Rojo") }));
  expect(back.success).toBe(true);
  expect(events("product_variant_combination_changed")[1]).toMatchObject({ createdValue: false, removedValues: 1 });
});

test("a combination with a new value creates it once, a retry of the same request is a no-op, and a malformed one is refused", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" } }, { attributes: { Talla: "M" } }] }));
  const { productId } = ids(seeded);
  const variantId = seeded.variantIds[0] as VariantId;
  const option = seeded.optionIds.Talla!;
  const newValue = { id: randomUUID(), name: "  XL " };
  const created = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, newValue }] }));
  expect(created.success).toBe(true);
  expect(events("product_variant_combination_changed")[0]).toMatchObject({ createdValue: true, removedValues: 1 });
  const product = await load(seeded);
  expect(product.options[0]!.values.map((value) => value.name)).toEqual(["M", "XL"]);
  const retry = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, newValue: { id: newValue.id, name: "xl" } }] }));
  expect(retry.success).toBe(true);
  expect(events("product_variant_combination_changed")).toHaveLength(1);
  const malformed = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [] }));
  expect(malformed).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ scope: "variant", variantId, field: "values", reason: "INVALID_COMBINATION", message: "A variant needs exactly one value per option" }] } });
  const unknown = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, valueId: randomUUID() }] }));
  expect(unknown).toMatchObject({ success: false, error: { issues: [{ reason: "VALUE_NOT_FOUND", message: "Value does not belong to the option" }] } });
  expect(events("product_variant_action_rejected").map((entry) => entry.reasons)).toEqual([["INVALID_COMBINATION"], ["VALUE_NOT_FOUND"]]);
});

test("a new value whose id another product uses is refused as ID_CONFLICT, and a repeated or empty name is refused", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" } }, { attributes: { Talla: "M" } }] }));
  const foreign = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["Z"] }], variants: [{ attributes: { Talla: "Z" } }] }));
  const { productId } = ids(seeded);
  const variantId = seeded.variantIds[0] as VariantId;
  const option = seeded.optionIds.Talla!;
  const taken = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, newValue: { id: foreign.valueIds.Talla!.Z!, name: "XL" } }] }));
  expect(taken).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ scope: "value", optionIndex: 0, valueIndex: 2, valueId: foreign.valueIds.Talla!.Z, field: "id", reason: "ID_CONFLICT", message: "Identifier is already used" }] } });
  const repeated = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, newValue: { id: randomUUID(), name: " m " } }] }));
  expect(repeated).toMatchObject({ success: false, error: { issues: [{ scope: "value", field: "name", reason: "DUPLICATE_VALUE", message: "Value is repeated" }] } });
  const empty = await asCompany(() => productVariantActions.changeCombination({ productId, variantId, values: [{ optionId: option, newValue: { id: randomUUID(), name: "   " } }] }));
  expect(empty).toMatchObject({ success: false, error: { issues: [{ scope: "value", field: "name", reason: "REQUIRED" }] } });
  const plain = await asCompany(() => seedProduct({ name: "Sin opciones", variants: [{}] }));
  const noOptions = await asCompany(() => productVariantActions.changeCombination({ ...ids(plain), values: [] }));
  expect(noOptions).toMatchObject({ success: false, error: { code: "PRODUCT_WITHOUT_OPTIONS" } });
});

test("deleting a variant removes its stock, the values and options it emptied, and logs what went", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }, { name: "Color", values: ["Rojo"] }],
    variants: [{ attributes: { Talla: "S", Color: "Rojo" }, stock: 0 }, { attributes: { Talla: "M", Color: "Rojo" }, stock: 2 }] }));
  const { productId } = ids(seeded);
  const deleted = await asCompany(() => productVariantActions.delete({ productId, variantId: seeded.variantIds[0] as VariantId }));
  expect(deleted.success).toBe(true);
  if (!deleted.success) return;
  expect(deleted.data.product.variants.map((variant) => variant.id)).toEqual([seeded.variantIds[1]]);
  expect(deleted.data.product.options.map((option) => [option.name, option.values.map((value) => value.name)])).toEqual([["Talla", ["M"]], ["Color", ["Rojo"]]]);
  expect(events("product_variant_deleted")).toEqual([expect.objectContaining({ companyId, productId, variantId: seeded.variantIds[0], removedValues: 1, removedOptions: 0 })]);
  expect(await asCompany(async () => await prisma.productStock.count({ where: { variantId: seeded.variantIds[0] } }))).toBe(0);
  expect(deleted.data.product.structureVersion).toBeGreaterThan(1);
});

test("deleting a variant empties and removes its value, and the last variant of a product is refused", async () => {
  const seeded = await asCompany(() => seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }, { name: "Extra", values: ["E"] }],
    variants: [{ attributes: { Talla: "S", Extra: "E" } }, { attributes: { Talla: "M", Extra: "E" } }] }));
  const { productId } = ids(seeded);
  expect((await asCompany(() => productVariantActions.delete({ productId, variantId: seeded.variantIds[0] as VariantId }))).success).toBe(true);
  expect(events("product_variant_deleted")[0]).toMatchObject({ removedValues: 1, removedOptions: 0 });
  const last = await asCompany(() => productVariantActions.delete({ productId, variantId: seeded.variantIds[1] as VariantId }));
  expect(last).toMatchObject({ success: false, error: { code: "LAST_VARIANT", message: "Product needs at least one variant" } });
});

test("a variant with stock or with orders cannot be deleted and each refusal is logged with its code", async () => {
  const seeded = await sizeProduct();
  const { productId } = ids(seeded);
  const withStock = await asCompany(() => productVariantActions.delete({ productId, variantId: seeded.variantIds[1] as VariantId }));
  expect(withStock).toMatchObject({ success: false, error: { code: "VARIANT_HAS_STOCK", message: "Variant has stock" } });
  await orderWith(seeded.variantIds[0]!);
  const ordered = await asCompany(() => productVariantActions.delete({ productId, variantId: seeded.variantIds[0] as VariantId }));
  expect(ordered).toMatchObject({ success: false, error: { code: "VARIANT_HAS_ORDERS", message: "Variant has orders" } });
  const missing = await asCompany(() => productVariantActions.delete({ productId, variantId: randomUUID() as VariantId }));
  expect(missing).toMatchObject({ success: false, error: { code: "VARIANT_NOT_FOUND" } });
  expect(events("product_variant_action_rejected").map((entry) => [entry.action, entry.errorCode])).toEqual([["delete", "VARIANT_HAS_STOCK"], ["delete", "VARIANT_HAS_ORDERS"], ["delete", "VARIANT_NOT_FOUND"]]);
  expect(events("product_variant_deleted")).toHaveLength(0);
  expect((await load(seeded)).variants).toHaveLength(3);
});
