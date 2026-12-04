import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi, type MockInstance } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { productEditing } from "@core/src/features/products/product-editing";
import { productRepository } from "@core/src/features/products/infrastructure/repository";
import { deleteSeededProducts, seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { CreateInput } from "@core/src/features/products/application/create";
import type { SaveProductInput } from "@core/src/features/products/application/save-product";
import type { ImageId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";

const companyId = randomUUID();

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(companyId, async () => await prisma.company.create({ data: { id: companyId, name: companyId, country: "PE" } }));
});

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
});

type Entry = Record<string, unknown>;
let infoLog: MockInstance<typeof log.info>;
beforeEach(() => { infoLog = vi.spyOn(log, "info").mockImplementation(() => undefined); });
afterEach(() => { infoLog.mockRestore(); });
const events = (name: string) => infoLog.mock.calls.map(([entry]) => entry as unknown as Entry).filter((entry) => entry.event === name);
const asCompany = <T>(work: () => Promise<T>) => withTenantIsolation(companyId, work);

const uid = () => randomUUID();
const sku = () => `SKU-${uid().slice(0, 8)}`;
const text = (length: number) => "x".repeat(length);

/** A product with one option «Talla» of the given values and one variant per value. */
function product(overrides: Partial<CreateInput> = {}, values = ["S", "M"]): CreateInput {
  const option = { id: uid(), name: "Talla", values: values.map((name) => ({ id: uid(), name })) };
  return { name: "Polo", currency: "PEN", options: [option], variants: option.values.map((value) => ({ values: [value.id], sku: sku(), salePrice: 10, initialStock: 1 })) as unknown as CreateInput["variants"], ...overrides };
}
/** The variants and options of a one-option product, to build variations of it. */
const withVariants = (input: CreateInput, variants: object[]) => ({ ...input, variants: variants as unknown as CreateInput["variants"] });
const firstVariant = (input: CreateInput) => input.variants[0] as unknown as Record<string, unknown>;
const withFirstVariant = (input: CreateInput, change: Record<string, unknown>) => withVariants(input, [{ ...firstVariant(input), ...change }, ...input.variants.slice(1)]);

type Issue = Record<string, unknown>;
async function create(input: CreateInput) {
  const result = await asCompany(() => productEditing.create(input));
  return result;
}
async function issuesOf(input: CreateInput): Promise<Issue[]> {
  const result = await create(input);
  expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", message: "Invalid product" } });
  return result.success ? [] : (result.error as unknown as { issues: Issue[] }).issues;
}
async function stored(id: string): Promise<Product> {
  const loaded = await asCompany(() => productRepository.get(id as ProductId));
  if (!loaded.success || !loaded.data) throw new Error("Product was not loaded");
  return loaded.data;
}
const names = async (input: CreateInput) => {
  const created = await create(input);
  expect(created.success).toBe(true);
  return created.success ? stored(created.data) : (undefined as never);
};

test("creating a product at the field limits stores it trimmed and answers its id, and logs what was created", async () => {
  const base = product({ name: `  ${text(200)}  `, description: text(5000) });
  const input = withFirstVariant(base, { sku: `  ${"s".repeat(100)}  `, salePrice: 0.01, purchasePrice: 0, initialStock: 0 });
  const created = await names(input);
  expect(created.name).toBe(text(200));
  expect(created.description).toBe(text(5000));
  expect(created.variants.find((variant) => variant.sku === "s".repeat(100))).toMatchObject({ salePrice: { amount: 0.01, currency: "PEN" }, purchasePrice: { amount: 0, currency: "PEN" }, stock: { quantity: 0 } });
  expect(created).toMatchObject({ status: "active", hidden: false, structureVersion: 1 });
  expect(events("product_created")).toEqual([expect.objectContaining({ companyId, productId: created.id, optionCount: 1, variantCount: 2, photoCount: 0, hidden: false, volumePriceVariants: 0, categoryCount: 0, createdCategories: 0 })]);
  expect(events("product_save_rejected")).toHaveLength(0);
});

test("an empty or null sku and an omitted stock and purchase price are stored as none and zero", async () => {
  const input = product({ description: null });
  const withNull = withVariants(input, [{ ...firstVariant(input), sku: null, initialStock: undefined }, { ...input.variants[1], sku: "   " }]);
  const created = await names(withNull);
  expect(created.description).toBeUndefined();
  for (const variant of created.variants) {
    expect(variant.sku).toBeUndefined();
    expect(variant.purchasePrice).toBeUndefined();
  }
  expect(created.variants.map((variant) => variant.stock.quantity).sort()).toEqual([0, 1]);
});

test("a hidden product is stored hidden and logged as hidden", async () => {
  const created = await names(product({ hidden: true }));
  expect(created.hidden).toBe(true);
  expect(events("product_created")[0]).toMatchObject({ hidden: true });
});

test("a product with tiers logs the variants that have them", async () => {
  const input = product();
  const tiered = withFirstVariant(input, { salePrice: 10, volumePrices: [{ minQuantity: 6, unitPrice: 7 }, { minQuantity: 3, unitPrice: 9 }] });
  const created = await names(tiered);
  expect(created.variants.find((variant) => variant.volumePrices.length)?.volumePrices.map((tier) => [tier.minQuantity, tier.unitPrice.amount])).toEqual([[3, 9], [6, 7]]);
  expect(events("product_created")[0]).toMatchObject({ volumePriceVariants: 1 });
});

test("name and description violations are reported with their limits and the rejection is logged with the distinct reasons", async () => {
  expect(await issuesOf(product({ name: "   " }))).toEqual([{ scope: "product", field: "name", reason: "REQUIRED", message: "Name is required" }]);
  expect(await issuesOf(product({ name: undefined as unknown as string }))).toEqual([{ scope: "product", field: "name", reason: "REQUIRED", message: "Name is required" }]);
  expect(await issuesOf(product({ name: text(201) }))).toEqual([{ scope: "product", field: "name", reason: "TOO_LONG", maxLength: 200, message: "Name exceeds maximum length" }]);
  expect(await issuesOf(product({ name: "😀".repeat(201) }))).toEqual([expect.objectContaining({ reason: "TOO_LONG" })]);
  expect(await created("😀".repeat(200))).toBe(true);
  expect(await issuesOf(product({ description: text(5001) }))).toEqual([{ scope: "product", field: "description", reason: "TOO_LONG", maxLength: 5000, message: "Description exceeds maximum length" }]);
  expect(await issuesOf(product({ description: 5 as unknown as string }))).toEqual([{ scope: "product", field: "description", reason: "INVALID_TYPE", message: "Description must be text" }]);
  expect(await issuesOf(product({ currency: "XXX" as never }))).toEqual([{ scope: "product", field: "currency", reason: "INVALID_CURRENCY", message: "Unsupported currency" }]);
  const rejected = events("product_save_rejected");
  expect(rejected).toHaveLength(7);
  expect(rejected[0]).toMatchObject({ companyId, errorCode: "VALIDATION_ERROR", reasons: ["REQUIRED"], issueCount: 1 });
  expect(rejected[2]).toMatchObject({ reasons: ["TOO_LONG"], issueCount: 1 });
  expect(events("product_created")).toHaveLength(1);
});
async function created(name: string) { return (await create(product({ name }))).success; }

test("price, precision, sku and stock violations are reported on the variant that has them", async () => {
  const base = product();
  const at = { scope: "newVariant", index: 0 };
  const issues = (change: Record<string, unknown>) => issuesOf(withFirstVariant(base, change));
  expect(await issues({ salePrice: 0 })).toEqual([{ ...at, field: "salePrice", reason: "INVALID_PRICE", minimum: 0.01, maximum: 999_999_999.99, message: "Invalid price" }]);
  expect(await issues({ salePrice: 1_000_000_000 })).toEqual([expect.objectContaining({ field: "salePrice", reason: "INVALID_PRICE" })]);
  expect(await issues({ salePrice: "10" })).toEqual([expect.objectContaining({ field: "salePrice", reason: "INVALID_PRICE" })]);
  expect(await issues({ salePrice: Number.NaN })).toEqual([expect.objectContaining({ field: "salePrice", reason: "INVALID_PRICE" })]);
  expect(await issues({ salePrice: 10.005 })).toEqual([{ ...at, field: "salePrice", reason: "INVALID_PRECISION", maxDecimals: 2, message: "Price has too many decimals" }]);
  expect(await issues({ purchasePrice: -0.01 })).toEqual([{ ...at, field: "purchasePrice", reason: "INVALID_PRICE", minimum: 0, maximum: 999_999_999.99, message: "Invalid price" }]);
  expect(await issues({ purchasePrice: 1.234 })).toEqual([expect.objectContaining({ field: "purchasePrice", reason: "INVALID_PRECISION" })]);
  expect(await issues({ initialStock: -1 })).toEqual([{ ...at, field: "initialStock", reason: "INVALID_STOCK", message: "Invalid stock" }]);
  expect(await issues({ initialStock: 1.5 })).toEqual([expect.objectContaining({ field: "initialStock", reason: "INVALID_STOCK" })]);
  expect(await issues({ initialStock: "3" })).toEqual([expect.objectContaining({ field: "initialStock", reason: "INVALID_STOCK" })]);
  expect(await issues({ sku: "k".repeat(101) })).toEqual([{ ...at, field: "sku", reason: "TOO_LONG", maxLength: 100, message: "SKU exceeds maximum length" }]);
  expect(await issues({ sku: 7 })).toEqual([{ ...at, field: "sku", reason: "INVALID_TYPE", message: "SKU must be text" }]);
  expect((await create(withFirstVariant(base, { salePrice: 999_999_999.99 }))).success).toBe(true);
});

test("a total stock beyond the safe integer range is refused and the variants are never reported twice", async () => {
  const base = product();
  const big = withVariants(base, [{ ...firstVariant(base), initialStock: Number.MAX_SAFE_INTEGER }, { ...base.variants[1], initialStock: 1 }]);
  expect(await issuesOf(big)).toEqual([{ scope: "product", field: "variants", reason: "INVALID_TOTAL_STOCK", message: "Total stock exceeds the supported range" }]);
  const exact = withVariants(base, [{ ...firstVariant(base), initialStock: Number.MAX_SAFE_INTEGER - 1 }, { ...base.variants[1], initialStock: 1 }]);
  expect((await create(exact)).success).toBe(true);
});

test("a sku repeated in the request is reported on every row that has it, whatever its case and spaces", async () => {
  const base = product({}, ["S", "M", "L"]);
  const repeated = withVariants(base, [{ ...firstVariant(base), sku: "Dup" }, { ...base.variants[1], sku: "  dup " }, { ...base.variants[2], sku: sku() }]);
  expect(await issuesOf(repeated)).toEqual([
    { scope: "newVariant", index: 0, field: "sku", reason: "DUPLICATE_SKU", message: "Repeated SKU" },
    { scope: "newVariant", index: 1, field: "sku", reason: "DUPLICATE_SKU", message: "Repeated SKU" },
  ]);
});

test("a sku another product of the company already has is refused on its row and nothing is created", async () => {
  const first = await names(product());
  const owned = first.variants[0]!.sku!;
  const input = product();
  const clash = withVariants(input, [{ ...firstVariant(input), sku: owned.toUpperCase() }, { ...input.variants[1] }]);
  expect(await issuesOf(clash)).toEqual([{ scope: "newVariant", index: 0, field: "sku", reason: "DUPLICATE_SKU", message: "SKU is already used" }]);
  expect(events("product_save_rejected")[0]).toMatchObject({ reasons: ["DUPLICATE_SKU"], issueCount: 1 });
});

test("a product id that already exists is refused as PRODUCT_ID_CONFLICT and logged", async () => {
  const first = await names(product());
  const result = await create({ ...product(), id: first.id });
  expect(result).toMatchObject({ success: false, error: { code: "PRODUCT_ID_CONFLICT", message: "Product ID is already used" } });
  expect(events("product_save_rejected")).toEqual([expect.objectContaining({ companyId, productId: first.id, errorCode: "PRODUCT_ID_CONFLICT", reasons: [], issueCount: 0 })]);
  const fresh = uid() as ProductId;
  const ok = await create({ ...product(), id: fresh });
  expect(ok).toEqual({ success: true, data: fresh });
});

test("a photo that does not exist for the company is reported by its position, a repeated one and a ninth one are refused", async () => {
  const missing = uid() as ImageId;
  expect(await issuesOf(product({ photoIds: [missing] }))).toEqual([{ scope: "photo", field: "photoIds", index: 0, reason: "PHOTO_NOT_FOUND", message: "Photo is unavailable" }]);
  expect(await issuesOf(product({ photoIds: [missing, missing] }))).toEqual([{ scope: "photo", field: "photoIds", index: 1, reason: "DUPLICATE_PHOTO", message: "Repeated photo" }]);
  const nine = Array.from({ length: 9 }, () => uid() as ImageId);
  expect(await issuesOf(product({ photoIds: nine }))).toEqual([{ scope: "product", field: "photoIds", reason: "TOO_MANY_PHOTOS", maximum: 8, message: "Too many photos" }]);
  expect(events("product_save_rejected").map((entry) => entry.reasons)).toEqual([["PHOTO_NOT_FOUND"], ["DUPLICATE_PHOTO"], ["TOO_MANY_PHOTOS"]]);
});

test("variants must be a non-empty list", async () => {
  expect(await issuesOf({ ...product(), variants: [] as unknown as CreateInput["variants"] })).toEqual(expect.arrayContaining([{ scope: "product", field: "variants", reason: "REQUIRED", message: "At least one variant is required" }]));
  expect(await issuesOf({ ...product(), variants: "x" as unknown as CreateInput["variants"] })).toEqual(expect.arrayContaining([{ scope: "product", field: "variants", reason: "REQUIRED", message: "At least one variant is required" }]));
  const notRow = await issuesOf({ ...product(), variants: [5, { values: [], salePrice: 5 }] as unknown as CreateInput["variants"] });
  expect(notRow).toEqual(expect.arrayContaining([expect.objectContaining({ scope: "newVariant", index: 0, reason: "INVALID_TYPE" })]));
});

test("the options of a new product respect their limits: at most 3 options, 30 values, 100 variants and names of 30 characters", async () => {
  const optionsOf = (count: number) => Array.from({ length: count }, (_, index) => ({ id: uid(), name: `Opcion ${index}`, values: [{ id: uid(), name: "v" }] }));
  const four = optionsOf(4);
  const manyOptions = await issuesOf({ ...product(), options: four, variants: [{ values: four.map((option) => option.values[0].id), salePrice: 5 }] as unknown as CreateInput["variants"] });
  expect(manyOptions).toEqual([{ scope: "product", field: "options", reason: "TOO_MANY_OPTIONS", maximum: 3, message: "Too many options" }]);
  const three = optionsOf(3);
  expect((await create({ ...product(), options: three, variants: [{ values: three.map((option) => option.values[0].id), salePrice: 5 }] as unknown as CreateInput["variants"] })).success).toBe(true);

  const thirtyOne = Array.from({ length: 31 }, (_, index) => `V${index}`);
  const tooManyValues = product({}, thirtyOne);
  expect(await issuesOf(withVariants(tooManyValues, [{ values: [tooManyValues.options[0].values[0].id], salePrice: 5 }]))).toEqual([{ scope: "option", optionIndex: 0, optionId: tooManyValues.options[0].id, field: "values", reason: "TOO_MANY_VALUES", maximum: 30, message: "Too many values" }]);
  const thirty = product({}, thirtyOne.slice(0, 30));
  expect((await create(thirty)).success).toBe(true);

  const grid = (count: number) => {
    const colors = Array.from({ length: 10 }, (_, index) => ({ id: uid(), name: `C${index}` }));
    const sizes = Array.from({ length: 11 }, (_, index) => ({ id: uid(), name: `T${index}` }));
    const variants = sizes.flatMap((size) => colors.map((color) => ({ values: [size.id, color.id], sku: sku(), salePrice: 5 }))).slice(0, count);
    return { ...product(), options: [{ id: uid(), name: "Talla", values: sizes }, { id: uid(), name: "Color", values: colors }], variants: variants as unknown as CreateInput["variants"] };
  };
  expect(await issuesOf(grid(101))).toEqual([{ scope: "product", field: "variants", reason: "TOO_MANY_VARIANTS", maximum: 100, message: "Too many variants" }]);
  const hundred = await create(grid(100));
  expect(hundred.success).toBe(true);
  expect(events("product_created").at(-1)).toMatchObject({ variantCount: 100, optionCount: 2 });

  const longName = product({ options: [{ id: uid(), name: text(31), values: [{ id: uid(), name: text(31) }] }] });
  const [optionValue] = longName.options[0].values;
  expect(await issuesOf(withVariants(longName, [{ values: [optionValue.id], salePrice: 5 }]))).toEqual([
    { scope: "option", optionIndex: 0, optionId: longName.options[0].id, field: "name", reason: "TOO_LONG", maxLength: 30, message: "Name exceeds maximum length" },
    { scope: "value", optionIndex: 0, valueIndex: 0, valueId: optionValue.id, field: "name", reason: "TOO_LONG", maxLength: 30, message: "Name exceeds maximum length" },
  ]);
  const exact = product({ options: [{ id: uid(), name: text(30), values: [{ id: uid(), name: "😀".repeat(30) }] }] });
  expect((await create(withVariants(exact, [{ values: [exact.options[0].values[0].id], salePrice: 5 }]))).success).toBe(true);
});

test("option and value names must be text and not empty, and repeats are reported on every entry that repeats", async () => {
  const input = product({}, ["S", "M", "s"]);
  const repeated = await issuesOf(withVariants(input, [{ values: [input.options[0].values[0].id], salePrice: 5 }]));
  expect(repeated).toEqual([
    { scope: "value", optionIndex: 0, valueIndex: 0, valueId: input.options[0].values[0].id, field: "name", reason: "DUPLICATE_VALUE", message: "Value is repeated" },
    { scope: "value", optionIndex: 0, valueIndex: 2, valueId: input.options[0].values[2].id, field: "name", reason: "DUPLICATE_VALUE", message: "Value is repeated" },
  ]);
  const blank = product({ options: [{ id: uid(), name: "  ", values: [{ id: uid(), name: 5 as unknown as string }] }] });
  expect(await issuesOf(withVariants(blank, [{ values: [blank.options[0].values[0].id], salePrice: 5 }]))).toEqual([
    { scope: "option", optionIndex: 0, optionId: blank.options[0].id, field: "name", reason: "REQUIRED", message: "Name is required" },
    { scope: "value", optionIndex: 0, valueIndex: 0, valueId: blank.options[0].values[0].id, field: "name", reason: "INVALID_TYPE", message: "Name must be text" },
  ]);
  const twin = [{ id: uid(), name: "Talla", values: [{ id: uid(), name: "S" }] }, { id: uid(), name: " talla ", values: [{ id: uid(), name: "M" }] }];
  expect(await issuesOf({ ...product(), options: twin, variants: [{ values: [twin[0].values[0].id, twin[1].values[0].id], salePrice: 5 }] as unknown as CreateInput["variants"] })).toEqual([
    { scope: "option", optionIndex: 0, optionId: twin[0].id, field: "name", reason: "DUPLICATE_OPTION", message: "Option is repeated" },
    { scope: "option", optionIndex: 1, optionId: twin[1].id, field: "name", reason: "DUPLICATE_OPTION", message: "Option is repeated" },
  ]);
  const sameId = uid();
  const clash = [{ id: sameId, name: "Talla", values: [{ id: sameId, name: "S" }, { id: uid(), name: "M" }] }];
  expect(await issuesOf({ ...product(), options: clash, variants: [{ values: [clash[0].values[0].id], salePrice: 5 }] as unknown as CreateInput["variants"] })).toEqual([
    { scope: "value", optionIndex: 0, valueIndex: 0, valueId: sameId, field: "id", reason: "ID_CONFLICT", message: "Identifier is repeated" },
  ]);
  const empty = [{ id: uid(), name: "Talla", values: [] }];
  expect(await issuesOf({ ...product(), options: empty, variants: [{ values: [], salePrice: 5 }] as unknown as CreateInput["variants"] })).toEqual(expect.arrayContaining([
    { scope: "option", optionIndex: 0, optionId: empty[0].id, field: "values", reason: "OPTION_WITHOUT_VALUES", message: "Option needs at least one value" },
  ]));
});

test("the values of a variant must be one per option, known, and the combinations distinct", async () => {
  const input = product({}, ["S", "M"]);
  const [s, m] = input.options[0].values;
  const at = (index: number) => ({ scope: "newVariant", index, field: "values" });
  expect(await issuesOf(withVariants(input, [{ values: [uid()], salePrice: 5 }]))).toEqual([{ ...at(0), reason: "VALUE_NOT_FOUND", message: "Value does not belong to the product" }]);
  expect(await issuesOf(withVariants(input, [{ values: [s.id, m.id], salePrice: 5 }]))).toEqual([{ ...at(0), reason: "INVALID_COMBINATION", message: "A variant needs exactly one value per option" }]);
  expect(await issuesOf(withVariants(input, [{ values: [], salePrice: 5 }]))).toEqual([{ ...at(0), reason: "INVALID_COMBINATION", message: "A variant needs exactly one value per option" }]);
  expect(await issuesOf(withVariants(input, [{ values: [s.id], salePrice: 5 }, { values: [m.id], salePrice: 5 }, { values: [s.id], salePrice: 5 }]))).toEqual([
    { ...at(0), reason: "DUPLICATE_COMBINATION", message: "Combination is repeated" },
    { ...at(2), reason: "DUPLICATE_COMBINATION", message: "Combination is repeated" },
  ]);
  const plain = { ...product(), options: [], variants: [{ values: [], salePrice: 5 }, { values: [], salePrice: 6 }] as unknown as CreateInput["variants"] };
  expect(await issuesOf(plain)).toEqual([
    { ...at(0), reason: "DUPLICATE_COMBINATION", message: "Combination is repeated" },
    { ...at(1), reason: "DUPLICATE_COMBINATION", message: "Combination is repeated" },
  ]);
  expect((await create({ ...product(), options: [], variants: [{ values: [], salePrice: 5 }] as unknown as CreateInput["variants"] })).success).toBe(true);
});

test("values that no variant uses are not stored, and a value id of another product is refused", async () => {
  const input = product({}, ["S", "M", "L"]);
  const created = await names(withVariants(input, [{ values: [input.options[0].values[0].id], sku: sku(), salePrice: 5 }, { values: [input.options[0].values[1].id], sku: sku(), salePrice: 5 }]));
  expect(created.options[0]!.values.map((value) => value.name)).toEqual(["S", "M"]);
  const taken = product();
  const reused = { ...taken, options: [{ ...taken.options[0], id: created.options[0]!.id, values: [{ id: created.options[0]!.values[0]!.id, name: "S" }] }], variants: [{ values: [created.options[0]!.values[0]!.id], salePrice: 5 }] as unknown as CreateInput["variants"] };
  expect(await issuesOf(reused)).toEqual([
    { scope: "option", optionIndex: 0, optionId: created.options[0]!.id, field: "id", reason: "ID_CONFLICT", message: "Identifier is already used" },
    { scope: "value", optionIndex: 0, valueIndex: 0, valueId: created.options[0]!.values[0]!.id, field: "id", reason: "ID_CONFLICT", message: "Identifier is already used" },
  ]);
});

test("tiers of a new variant are validated against its sale price and each issue names the tier", async () => {
  const base = product();
  const tiers = (volumePrices: unknown) => issuesOf(withFirstVariant(base, { salePrice: 10, volumePrices }));
  expect(await tiers([{ minQuantity: 3, unitPrice: 10 }])).toEqual([{ scope: "newVariant", index: 0, field: "volumePrices", tierIndex: 0, reason: "NOT_BELOW_SALE_PRICE", message: "Volume price must be below the sale price" }]);
  expect(await tiers([{ minQuantity: 3, unitPrice: 8 }, { minQuantity: 3, unitPrice: 7 }])).toEqual([expect.objectContaining({ reason: "DUPLICATE_MIN_QUANTITY", tierIndex: 1, message: "Repeated minimum quantity" })]);
  expect(await tiers([{ minQuantity: 3, unitPrice: 8 }, { minQuantity: 6, unitPrice: 9 }])).toEqual([expect.objectContaining({ reason: "NOT_DECREASING", message: "Volume prices must go down as the minimum goes up" })]);
  expect(await tiers([{ minQuantity: 1, unitPrice: 8 }])).toEqual([expect.objectContaining({ reason: "INVALID_MIN_QUANTITY", message: "Invalid minimum quantity" })]);
  expect(await tiers([{ minQuantity: 2, unitPrice: 0 }])).toEqual([expect.objectContaining({ reason: "INVALID_PRICE", minimum: 0.01, message: "Invalid volume price" })]);
  expect(await tiers([{ minQuantity: 2, unitPrice: 1.234 }])).toEqual([expect.objectContaining({ reason: "INVALID_PRECISION", maxDecimals: 2, message: "Volume price has too many decimals" })]);
  expect(await tiers([{ minQuantity: 2 }])).toEqual([expect.objectContaining({ reason: "REQUIRED", message: "Volume price needs a quantity and a price" })]);
  expect(await tiers("x")).toEqual([{ scope: "newVariant", index: 0, field: "volumePrices", reason: "INVALID_TYPE", message: "Volume prices must be a list" }]);
});

/** Saves of the editor's form over a product created by the same flow. */
async function saved() {
  const input = product({}, ["S", "M"]);
  const created = await names(input);
  const form = (change: Partial<SaveProductInput> = {}): SaveProductInput => ({
    productId: created.id, structureVersion: created.structureVersion, name: created.name, description: created.description ?? null,
    options: created.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name })) })),
    variants: created.variants.map((variant) => ({ id: variant.id, sku: variant.sku ?? null, salePrice: variant.salePrice.amount, purchasePrice: null })),
    newVariants: [], deletedVariantIds: [], ...change,
  });
  const save = (change: Partial<SaveProductInput> = {}) => asCompany(() => productEditing.save(form(change)));
  return { created, form, save };
}
async function saveIssues(result: Awaited<ReturnType<typeof productEditing.save>>): Promise<Issue[]> {
  expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", message: "Invalid product" } });
  return result.success ? [] : (result.error as unknown as { issues: Issue[] }).issues;
}

test("saving the form unchanged writes nothing and logs nothing", async () => {
  const { created, save } = await saved();
  const result = await save();
  expect(result.success).toBe(true);
  expect(events("product_saved")).toHaveLength(0);
  expect((await stored(created.id)).structureVersion).toBe(created.structureVersion);
});

test("a save of a renamed product with a new variant, a changed stock and a changed price logs the summary without the values", async () => {
  const { created, form, save } = await saved();
  const [sId, mId] = created.options[0]!.values.map((value) => value.id);
  const input = form();
  const result = await save({ name: "Polo nuevo", description: "Algodon", variants: [{ ...input.variants[0]!, salePrice: 12, stock: 7 }, input.variants[1]!],
    newVariants: [{ values: [sId!], sku: sku(), salePrice: 5, initialStock: 2 }], deletedVariantIds: [], hidden: true });
  // The new variant repeats the combination of variant 0.
  expect(await saveIssues(result)).toEqual(expect.arrayContaining([{ scope: "newVariant", index: 0, field: "values", reason: "DUPLICATE_COMBINATION", message: "Combination is repeated" }]));
  const withValue = await save({ name: "Polo nuevo", description: "Algodon", hidden: true,
    options: [{ ...input.options[0]!, values: [...input.options[0]!.values, { id: uid(), name: "L" }] }],
    variants: [{ ...input.variants[0]!, salePrice: 12, stock: 7 }, input.variants[1]!] });
  expect(withValue.success).toBe(true);
  const summary = events("product_saved")[0]!;
  expect(summary).toMatchObject({ companyId, productId: created.id, optionCount: 1, variantCount: 2, createdVariants: 0, updatedVariants: 1, stockChanges: 1, deletedVariants: 0, rekeyedVariants: 0,
    removedValues: 0, photoCount: 0, photosChanged: false, hiddenChanged: true, hidden: true, hidLastOffered: false, volumePriceVariants: 0, categoriesChanged: false, categoryCount: 0, createdCategories: 0 });
  expect(JSON.stringify(summary)).not.toContain("Algodon");
  void mId;
  const after = await stored(created.id);
  expect(after).toMatchObject({ name: "Polo nuevo", description: "Algodon", hidden: true });
  expect(after.variants.find((variant) => variant.id === created.variants[0]!.id)).toMatchObject({ salePrice: { amount: 12 }, stock: { quantity: 7 } });
  expect(after.structureVersion).toBe(created.structureVersion);
});

test("a save of an out-of-date form answers PRODUCT_CHANGED and a missing product answers PRODUCT_NOT_FOUND", async () => {
  const { created, form, save } = await saved();
  const stale = await asCompany(() => productEditing.save(form({ structureVersion: created.structureVersion + 5 })));
  expect(stale).toMatchObject({ success: false, error: { code: "PRODUCT_CHANGED", message: "Product changed since it was loaded" } });
  const missing = await asCompany(() => productEditing.save(form({ productId: uid() as ProductId })));
  expect(missing).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND", message: "Product does not exist" } });
  expect(events("product_save_rejected")).toEqual([expect.objectContaining({ errorCode: "PRODUCT_CHANGED", productId: created.id, reasons: [] })]);
  void save;
});

test("the variants of a save are checked: unknown, repeated and deleted ones, deleting the last, stock and orders", async () => {
  const { created, form, save } = await saved();
  const [first, second] = created.variants.map((variant) => variant.id);
  const unknown = uid() as VariantId;
  const at = (variantId: string) => ({ scope: "variant", variantId, field: "id" });
  expect(await saveIssues(await save({ variants: [...form().variants, { id: unknown, sku: null, salePrice: 5, purchasePrice: null }] })))
    .toEqual([{ ...at(unknown), reason: "VARIANT_NOT_FOUND", message: "Variant does not belong to the product" }]);
  expect(await saveIssues(await save({ variants: [...form().variants, form().variants[0]!] })))
    .toEqual(expect.arrayContaining([{ ...at(first!), reason: "DUPLICATE_VARIANT", message: "Repeated variant" }]));
  expect(await saveIssues(await save({ deletedVariantIds: [unknown] }))).toEqual(expect.arrayContaining([{ ...at(unknown), reason: "VARIANT_NOT_FOUND", message: "Variant does not belong to the product" }]));
  expect(await saveIssues(await save({ variants: [form().variants[1]!], deletedVariantIds: [first!] }))).toEqual([{ ...at(first!), reason: "VARIANT_HAS_STOCK", message: "Variant has stock" }]);
  await asCompany(async () => { await prisma.productStock.updateMany({ where: { variantId: { in: [first!, second!] } }, data: { quantity: 0n } }); });
  expect(await saveIssues(await save({ variants: [], deletedVariantIds: [first!, second!] }))).toEqual(expect.arrayContaining([{ scope: "product", field: "variants", reason: "LAST_VARIANT", message: "Product needs at least one variant" }]));
  expect(await saveIssues(await save({ variants: [form().variants[1]!], deletedVariantIds: [first!, first!] }))).toEqual([{ ...at(first!), reason: "DUPLICATE_VARIANT", message: "Repeated variant" }]);
  const orderId = uid();
  await asCompany(async () => {
    await prisma.order.create({ data: { id: orderId, number: 9001n, currency: "PEN", total: 10, itemsTotal: 10, createdAt: new Date(), fromCatalog: true, checkoutEnabledAt: new Date() } });
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    await prisma.orderItem.create({ data: { orderId, orderCreatedAt: order.createdAt, variantId: first!, productName: "Polo", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
  });
  expect(await saveIssues(await save({ variants: [form().variants[1]!], deletedVariantIds: [first!] }))).toEqual([{ ...at(first!), reason: "VARIANT_HAS_ORDERS", message: "Variant has orders" }]);
  expect(events("product_save_rejected").map((entry) => entry.reasons)).toEqual(expect.arrayContaining([["VARIANT_NOT_FOUND"], ["VARIANT_HAS_STOCK"], ["VARIANT_HAS_ORDERS"], ["LAST_VARIANT"]]));
  expect((await stored(created.id)).variants).toHaveLength(2);
});

test("a save refuses a sku another product holds, but lets two variants of the product swap theirs", async () => {
  const other = await names(product());
  const { created, form, save } = await saved();
  const [a, b] = form().variants;
  expect(await saveIssues(await save({ variants: [{ ...a!, sku: other.variants[0]!.sku!.toUpperCase() }, b!] })))
    .toEqual([{ scope: "variant", variantId: a!.id, field: "sku", reason: "DUPLICATE_SKU", message: "SKU is already used" }]);
  expect(await saveIssues(await save({ variants: [{ ...a!, sku: "Same" }, { ...b!, sku: " same" }] })))
    .toEqual([{ scope: "variant", variantId: a!.id, field: "sku", reason: "DUPLICATE_SKU", message: "Repeated SKU" }, { scope: "variant", variantId: b!.id, field: "sku", reason: "DUPLICATE_SKU", message: "Repeated SKU" }]);
  const swapped = await save({ variants: [{ ...a!, sku: b!.sku }, { ...b!, sku: a!.sku }] });
  expect(swapped.success).toBe(true);
  const after = await stored(created.id);
  expect(after.variants.find((variant) => variant.id === a!.id)!.sku).toBe(b!.sku);
});

test("saving options validates the value for existing variants, moved values and options that are removed", async () => {
  const { created, form, save } = await saved();
  const input = form();
  const extra = { id: uid(), name: "Color", values: [{ id: uid(), name: "Rojo" }, { id: uid(), name: "Azul" }] };
  expect(await saveIssues(await save({ options: [...input.options, extra] }))).toEqual(expect.arrayContaining([{ scope: "option", optionIndex: 1, optionId: extra.id, field: "valueForExistingVariants", reason: "MISSING_VALUE_FOR_EXISTING_VARIANTS", message: "Existing variants need a value of the new option" }]));
  expect(await saveIssues(await save({ options: [...input.options, { ...extra, valueForExistingVariants: uid() }] }))).toEqual([{ scope: "option", optionIndex: 1, optionId: extra.id, field: "valueForExistingVariants", reason: "INVALID_COMBINATION", message: "The value must belong to the option" }]);
  expect(await saveIssues(await save({ options: [{ ...input.options[0]!, valueForExistingVariants: input.options[0]!.values[0]!.id }] }))).toEqual([{ scope: "option", optionIndex: 0, optionId: input.options[0]!.id, field: "valueForExistingVariants", reason: "INVALID_COMBINATION", message: "Only a new option takes a value for existing variants" }]);
  expect(await saveIssues(await save({ options: [{ ...input.options[0]!, values: [input.options[0]!.values[0]!] }] }))).toEqual([{ scope: "variant", variantId: created.variants[1]!.id, field: "values", reason: "VALUE_IN_USE", message: "A deleted value still has variants" }]);
  expect(await saveIssues(await save({ options: [] }))).toEqual(expect.arrayContaining([{ scope: "product", field: "options", reason: "OPTION_HAS_SEVERAL_VALUES", message: "An option with several values cannot be deleted" }]));
  const added = await save({ options: [...input.options, { ...extra, valueForExistingVariants: extra.values[0]!.id }] });
  expect(added.success).toBe(true);
  expect(events("product_saved")[0]).toMatchObject({ optionCount: 2, rekeyedVariants: 2 });
});

test("a save refuses a sale price at or below the stored tiers and the form's own tiers, naming the tier", async () => {
  const { created, form, save } = await saved();
  const [a] = form().variants;
  const tiered = await save({ variants: [{ ...a!, volumePrices: [{ minQuantity: 5, unitPrice: 6 }] }, form().variants[1]!] });
  expect(tiered.success).toBe(true);
  void created;
  const lowered = await save({ variants: [{ ...a!, salePrice: 6 }, form().variants[1]!] });
  expect(await saveIssues(lowered)).toEqual([{ scope: "variant", variantId: a!.id, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 6, minQuantity: 5, message: "Sale price must be above the volume prices" }]);
  const tooHigh = await save({ variants: [{ ...a!, volumePrices: [{ minQuantity: 5, unitPrice: 10 }] }, form().variants[1]!] });
  expect(await saveIssues(tooHigh)).toEqual([expect.objectContaining({ scope: "variant", variantId: a!.id, field: "volumePrices", tierIndex: 0, reason: "NOT_BELOW_SALE_PRICE" })]);
  const newTiers = await save({ newVariants: [], variants: [{ ...a!, volumePrices: [] }, form().variants[1]!] });
  expect(newTiers.success).toBe(true);
  expect(events("product_saved").at(-1)).toMatchObject({ volumePriceVariants: 1 });
});

test("a save with a missing name, long description or invalid price reports them on the form's rows", async () => {
  const { form, save } = await saved();
  const input = form();
  const [a, b] = input.variants;
  expect(await saveIssues(await save({ name: " ", description: text(5001), variants: [{ ...a!, salePrice: 0 }, { ...b!, purchasePrice: -1 }], newVariants: [] })))
    .toEqual([
      { scope: "product", field: "name", reason: "REQUIRED", message: "Name is required" },
      { scope: "product", field: "description", reason: "TOO_LONG", maxLength: 5000, message: "Description exceeds maximum length" },
      expect.objectContaining({ scope: "variant", variantId: a!.id, field: "salePrice", reason: "INVALID_PRICE" }),
      expect.objectContaining({ scope: "variant", variantId: b!.id, field: "purchasePrice", reason: "INVALID_PRICE" }),
    ]);
  expect(await saveIssues(await save({ newVariants: [{ values: [uid()], sku: null, salePrice: 0 }] }))).toEqual(expect.arrayContaining([expect.objectContaining({ scope: "newVariant", index: 0, field: "salePrice", reason: "INVALID_PRICE" })]));
});

test("a save of photos that do not exist is refused by position and one that keeps the stored photos asks nothing", async () => {
  const { form, save } = await saved();
  const missing = uid() as ImageId;
  expect(await saveIssues(await save({ photoIds: [missing] }))).toEqual([{ scope: "photo", field: "photoIds", index: 0, reason: "PHOTO_NOT_FOUND", message: "Photo is unavailable" }]);
  expect((await save({ photoIds: [] })).success).toBe(true);
  void form;
});

test("the listing validates its criteria field by field and reports every invalid one", async () => {
  const list = (input: object) => asCompany(() => productEditing.list(input as never));
  const issues = async (input: object) => {
    const result = await list(input);
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", message: "Invalid listing criteria" } });
    return result.success ? [] : (result.error as unknown as { issues: Issue[] }).issues;
  };
  expect(await issues({ search: 5, stock: "all", sort: "price", categoryId: 3, page: 0, pageSize: 101 })).toEqual([
    { field: "search", reason: "INVALID_TYPE", message: "Search must be text" },
    { field: "stock", reason: "INVALID_TYPE", message: "Stock filter must be in_stock or sold_out" },
    { field: "sort", reason: "INVALID_TYPE", message: "Sort must be recent or name" },
    { field: "categoryId", reason: "INVALID_TYPE", message: "Category must be an id" },
    { field: "page", reason: "INVALID_RANGE", message: "Page must be a positive safe integer" },
    { field: "pageSize", reason: "INVALID_RANGE", message: "Page size must be between 1 and 100" },
  ]);
  expect(await issues({ page: 1.5 })).toEqual([expect.objectContaining({ field: "page", reason: "INVALID_RANGE" })]);
  expect(await issues({ pageSize: 0 })).toEqual([expect.objectContaining({ field: "pageSize", reason: "INVALID_RANGE" })]);
  expect(await issues({ page: Number.MAX_SAFE_INTEGER })).toEqual([{ field: "page", reason: "UNSAFE_PAGINATION", message: "Pagination exceeds the safe integer range" }]);
  expect((await list({ pageSize: 100 })).success).toBe(true);
  expect((await list({ pageSize: 1 })).success).toBe(true);
});

test("the listing answers each product with its counts, prices and stock, filters and sorts as asked and pages the result", async () => {
  const shop = uid();
  await withTenantIsolation(shop, async () => await prisma.company.create({ data: { id: shop, name: shop, country: "PE" } }));
  try {
    const inShop = <T>(work: () => Promise<T>) => withTenantIsolation(shop, work);
    const base = new Date("2026-01-01T00:00:00Z");
    const a = await inShop(() => seedProduct({ name: "Beta camisa", createdAt: new Date(base.getTime() + 1000), options: [{ name: "Talla", values: ["S", "M", "L"] }],
      variants: [{ attributes: { Talla: "S" }, sku: "BETA-S", salePrice: 30, stock: 2 }, { attributes: { Talla: "M" }, salePrice: 20, stock: 5 }, { attributes: { Talla: "L" }, salePrice: 10, stock: 100, status: "inactive" }] }));
    const b = await inShop(() => seedProduct({ name: "Alfa polo", createdAt: new Date(base.getTime() + 2000), hidden: true, variants: [{ salePrice: 15, stock: 0 }] }));
    const c = await inShop(() => seedProduct({ name: "Gamma", createdAt: new Date(base.getTime() + 3000), variants: [{ salePrice: 8, stock: 4 }] }));
    const list = (input: object) => inShop(() => productEditing.list(input as never));
    const all = await list({});
    expect(all).toMatchObject({ success: true, data: { page: 1, pageSize: 20, total: 3 } });
    if (!all.success) return;
    expect(all.data.items.map((item) => item.name)).toEqual(["Gamma", "Alfa polo", "Beta camisa"]);
    expect(all.data.items.find((item) => item.id === a.productId)).toMatchObject({ variantCount: 3, activeVariantCount: 2, minSalePrice: { amount: 20, currency: "PEN" }, hasDifferentPrices: true, totalStock: 7, hidden: false });
    expect(all.data.items.find((item) => item.id === b.productId)).toMatchObject({ variantCount: 1, activeVariantCount: 1, minSalePrice: { amount: 15 }, hasDifferentPrices: false, totalStock: 0, hidden: true });
    expect(all.data.items.every((item) => !("image" in item))).toBe(true);
    const byName = await list({ sort: "name" });
    expect(byName.success && byName.data.items.map((item) => item.name)).toEqual(["Alfa polo", "Beta camisa", "Gamma"]);
    const soldOut = await list({ stock: "sold_out" });
    expect(soldOut.success && soldOut.data.items.map((item) => item.id)).toEqual([b.productId]);
    const inStock = await list({ stock: "in_stock", sort: "name" });
    expect(inStock.success && inStock.data.items.map((item) => item.id)).toEqual([a.productId, c.productId]);
    const searched = await list({ search: "  CAMISA  " });
    expect(searched.success && searched.data.items.map((item) => item.id)).toEqual([a.productId]);
    const bySku = await list({ search: "beta-s" });
    expect(bySku.success && bySku.data.items.map((item) => item.id)).toEqual([a.productId]);
    const second = await list({ page: 2, pageSize: 2, sort: "name" });
    expect(second).toMatchObject({ success: true, data: { page: 2, pageSize: 2, total: 3 } });
    expect(second.success && second.data.items.map((item) => item.name)).toEqual(["Gamma"]);
    const beyond = await list({ page: 3, pageSize: 2 });
    expect(beyond).toMatchObject({ success: true, data: { total: 3, items: [] } });
    const blankSearch = await list({ search: "   " });
    expect(blankSearch).toMatchObject({ success: true, data: { total: 3 } });
  } finally {
    await withTenantIsolation(shop, async () => {
      await deleteSeededProducts();
      await prisma.company.deleteMany({ where: { id: shop } });
    });
  }
});
