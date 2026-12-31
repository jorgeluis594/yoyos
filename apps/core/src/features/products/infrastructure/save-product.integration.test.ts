import { randomUUID } from "node:crypto";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { productEditing as editing, productSaveDependencies, productTransaction } from "@core/src/features/products/product-editing";
import { saveProduct, type SaveProductError, type SaveProductInput } from "@core/src/features/products/application/save-product";
import { applyStructureChange } from "@core/src/features/products/infrastructure/repository";
import { replaceVolumePrices } from "@core/src/features/products/infrastructure/volume-price-writes";
import { deleteSeededProducts, seedProduct, type SeededProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { ProductStructureChange } from "@core/src/features/products/domain/product-structure";
import type { ImageId, OptionId, OptionValueId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CompanyId } from "@shared/identity";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller, testSellerOf } from "@core/tests/support/test-seller";
import { getCompanyId } from "@core/src/shared/infrastructure/persistance";
import { mainStock, productEditing, productRepository, productVariantActions } from "@core/tests/support/main-stock";

const companyA = randomUUID();
const companyB = randomUUID();

/** Every statement the pg driver sends, whichever pool client carries it. Test-only: production does not count statements. */
const sent: string[] = [];
let counting = false;
const originalQuery = pg.Client.prototype.query;
(pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown }).query = function (this: unknown, ...args: unknown[]) {
  const first = args[0];
  const text = typeof first === "string" ? first : (first as { text?: string } | undefined)?.text;
  if (counting && text) sent.push(text);
  return (originalQuery as unknown as (...rest: unknown[]) => unknown).apply(this, args);
};

async function countedStatements<T>(work: () => Promise<T>): Promise<{ result: T; statements: string[]; elapsedMs: number }> {
  sent.length = 0;
  counting = true;
  const started = performance.now();
  try {
    const result = await work();
    return { result, elapsedMs: performance.now() - started, statements: sent.filter((text) => !/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)\b/i.test(text) && !/set_config\('app\.company_id'/.test(text)) };
  } finally { counting = false; }
}

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await createTestCompanyWithSeller({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await prisma.image.deleteMany();
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id } });
  });
  (pg.Client.prototype as unknown as { query: unknown }).query = originalQuery;
});

const asCompany = <T>(companyId: string, work: () => Promise<T>) => withTenantIsolation(companyId, work);
let orderNumber = 1001n;
async function orderWith(variantIds: readonly string[]) {
  const id = randomUUID();
  const createdAt = new Date();
  await prisma.order.create({ data: { branchId: getCompanyId(), id, number: orderNumber++, currency: "PEN", total: 10, itemsTotal: 10, createdAt, fromCatalog: true, checkoutEnabledAt: new Date() } });
  for (const variantId of [...variantIds].sort()) await prisma.orderItem.create({ data: { orderId: id, orderCreatedAt: createdAt, variantId, productName: "Polo", variantAttributes: {}, quantity: 1n, unitPrice: 10, subtotal: 10 } });
  return id;
}

async function load(productId: string): Promise<Product> {
  const loaded = await productRepository.get(productId as ProductId);
  if (!loaded.success || !loaded.data) throw new Error("Product was not loaded");
  return loaded.data;
}

/** The form exactly as loaded, ready to edit. */
function formOf(product: Product): SaveProductInput {
  return {
    warehouseId: null, productId: product.id, structureVersion: product.structureVersion, name: product.name, description: product.description ?? null,
    options: product.options.map((option) => ({ id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name })) })),
    variants: product.variants.map((variant) => ({ id: variant.id, sku: variant.sku ?? null, salePrice: variant.salePrice.amount, purchasePrice: variant.purchasePrice?.amount ?? null })),
    newVariants: [], deletedVariantIds: [],
  };
}

const sizes = (count: number) => Array.from({ length: count }, (_, index) => `T${index}`);

/** `withExtra` adds a third option with one value on every variant, which a save can remove whole. */
async function seedGrid(shape: readonly [number, number], withExtra = false): Promise<SeededProduct> {
  const [tallas, colores] = shape;
  const variants = sizes(tallas).flatMap((talla) => sizes(colores).map((color, index) => ({ attributes: { Talla: talla, Color: `C${index}`, ...withExtra ? { Extra: "E" } : {} }, sku: `${randomUUID().slice(0, 8)}`, salePrice: 10 })));
  return seedProduct({ name: "Polo", options: [{ name: "Talla", values: sizes(tallas) }, { name: "Color", values: sizes(colores).map((_, index) => `C${index}`) }, ...withExtra ? [{ name: "Extra", values: ["E"] }] : []], variants });
}

/** One save that touches every kind of statement: deletes a value with its variants and a whole option, adds an option with a value and a new variant, renames, reprices and re-SKUs every saved variant. */
function heavySave(product: Product): SaveProductInput {
  const form = formOf(product);
  const lastSize = product.options[0].values.at(-1)!;
  const dropped = new Set<string>(product.variants.filter((variant) => variant.combination[product.options[0].id] === lastSize.id).map((variant) => variant.id));
  const manga = { id: randomUUID(), name: "Manga", values: [{ id: randomUUID(), name: "Corta" }, { id: randomUUID(), name: "Larga" }], valueForExistingVariants: "" };
  manga.valueForExistingVariants = manga.values[0].id;
  const kept = product.variants.filter((variant) => !dropped.has(variant.id));
  const first = kept[0];
  return {
    ...form,
    name: "Polo renombrado",
    options: [
      { ...form.options[0], name: "Talla única", values: form.options[0].values.filter((value) => value.id !== lastSize.id).map((value, index) => ({ ...value, name: index === 0 ? `${value.name} bis` : value.name })).reverse() },
      form.options[1], manga,
    ],
    // The option "Extra" is left out of the list: its links, its value and the option go.
    variants: form.variants.filter((variant) => !dropped.has(variant.id)).map((variant) => ({ ...variant, sku: `N-${variant.id.slice(0, 8)}`, salePrice: 11, purchasePrice: 5 })),
    deletedVariantIds: [...dropped] as VariantId[],
    newVariants: [{ values: [first.combination[product.options[0].id], first.combination[product.options[1].id], manga.values[1].id], sku: null, salePrice: 12, purchasePrice: null, initialStock: 0 }],
  };
}

test("save issues the same statement count for two and for one hundred variants, under the ceiling and the timeout", async () => {
  const counts: number[] = [];
  for (const shape of [[2, 1], [10, 10]] as const) {
    await asCompany(companyA, async () => {
      const seeded = await seedGrid(shape, true);
      const product = await load(seeded.productId);
      expect(product.variants).toHaveLength(shape[0] * shape[1]);
      const { warehouseId, scope } = await mainStock();
      const { result, statements, elapsedMs } = await countedStatements(() => editing.save({ ...heavySave(product), warehouseId }, testSeller(), scope));
      if (!result.success) throw new Error(JSON.stringify(result.error));
      counts.push(statements.length);
      expect(statements.length, statements.join("\n")).toBeLessThanOrEqual(42); // 37 + the main warehouse lookup of the stock deletion and of the stock insertion + the volume prices of the load and of the reload + the product categories of the reload
      expect(elapsedMs).toBeLessThan(10_000);
      const saved = await load(seeded.productId);
      expect(saved).toMatchObject({ name: "Polo renombrado", structureVersion: 2 });
      expect(saved.options.map((option) => option.name)).toEqual(["Talla única", "Color", "Manga"]);
      expect(saved.variants).toHaveLength(shape[0] === 2 ? 2 : 91);
    });
  }
  expect(counts[0]).toBe(counts[1]);
});

test("adding a value keeps the seller's order of the values even when a variant is deactivated", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Orden", options: [{ name: "Talla", values: ["S", "L"] }],
      variants: [{ attributes: { Talla: "S" }, sku: null }, { attributes: { Talla: "L" }, sku: null, status: "inactive" }] });
    const product = await load(seeded.productId);
    const form = formOf(product);
    const xl = { id: randomUUID(), name: "XL" };
    const saved = await productEditing.save({ ...form, options: [{ ...form.options[0], values: [...form.options[0].values, xl] }],
      newVariants: [{ values: [xl.id], sku: null, salePrice: 55, purchasePrice: null, initialStock: 0 }] }, testSeller());
    if (!saved.success) throw new Error(JSON.stringify(saved.error));
    const after = await load(seeded.productId);
    expect(after.options[0].values.map((value) => value.name)).toEqual(["S", "L", "XL"]);
    expect(after.variants.map((variant) => variant.status)).toEqual(["active", "inactive", "active"]);
  });
});

test("products and variants are created and saved without a QR value from the application", async () => {
  await asCompany(companyA, async () => {
    const size = { id: randomUUID(), name: "Talla", values: [{ id: randomUUID(), name: "S" }] };
    const created = await productEditing.create({ name: "Sin QR", currency: "PEN", warehouseId: null, photoIds: [] as never, options: [size],
      variants: [{ values: [size.values[0]!.id], salePrice: 10 }] } as never, testSeller());
    if (!created.success) throw new Error(JSON.stringify(created.error));
    const form = formOf(await load(created.data));
    const added = { id: randomUUID(), name: "M" };
    const saved = await productEditing.save({ ...form, options: [{ ...form.options[0]!, values: [...form.options[0]!.values, added] }],
      newVariants: [{ values: [added.id], sku: null, salePrice: 12, purchasePrice: null, initialStock: 0 }] }, testSeller());
    if (!saved.success) throw new Error(JSON.stringify(saved.error));
    const stored = await prisma.product.findUniqueOrThrow({ where: { id: created.data }, include: { variants: true } });
    const codes = [stored.qrCode, ...stored.variants.map((variant) => variant.qrCode)];
    expect(codes).toHaveLength(3);
    expect(new Set(codes).size).toBe(3);
    expect(codes.every((code) => code.length === 36)).toBe(true);
  });
});

test("swapping SKUs between two variants in one save succeeds", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Canje", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" }, sku: "AAA" }, { attributes: { Talla: "M" }, sku: "BBB" }] });
    const product = await load(seeded.productId);
    const form = formOf(product);
    const saved = await productEditing.save({ ...form, variants: [{ ...form.variants[0], sku: "BBB" }, { ...form.variants[1], sku: "AAA" }] }, testSeller());
    expect(saved.success).toBe(true);
    expect((await load(seeded.productId)).variants.map((variant) => variant.sku)).toEqual(["BBB", "AAA"]);
    expect((await load(seeded.productId)).structureVersion).toBe(1);
  });
});

test("adding an option rekeys every saved variant without a duplicate-key error", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedGrid([3, 3]);
    const product = await load(seeded.productId);
    const form = formOf(product);
    const manga = { id: randomUUID(), name: "Manga", values: [{ id: randomUUID(), name: "Corta" }], valueForExistingVariants: "" };
    manga.valueForExistingVariants = manga.values[0].id;
    const saved = await productEditing.save({ ...form, options: [...form.options, manga] }, testSeller());
    if (!saved.success) throw new Error(JSON.stringify(saved.error));
    const after = await load(seeded.productId);
    expect(after.structureVersion).toBe(2);
    expect(after.variants.map((variant) => variant.id)).toEqual(product.variants.map((variant) => variant.id));
    expect(after.variants.every((variant) => variant.combination[manga.id as OptionId] === manga.values[0].id as OptionValueId)).toBe(true);
    const keys = await prisma.productVariant.findMany({ where: { productId: seeded.productId }, select: { combinationKey: true } });
    expect(new Set(keys.map((row) => row.combinationKey)).size).toBe(9);
    expect(keys.every((row) => row.combinationKey.split(",").includes(manga.values[0].id.toLowerCase()))).toBe(true);
  });
});

test("a rekeying save and a two-item order on the same product both finish without deadlock", async () => {
  const seeded = await asCompany(companyA, () => seedGrid([4, 4]));
  const product = await asCompany(companyA, () => load(seeded.productId));
  const form = formOf(product);
  const addManga = (): SaveProductInput => {
    const value = { id: randomUUID(), name: "Corta" };
    return { ...form, options: [...form.options, { id: randomUUID(), name: "Manga", values: [value], valueForExistingVariants: value.id }] };
  };
  const first = seeded.variantIds[0];
  const last = seeded.variantIds.at(-1)!;
  const outcomes = await Promise.all(Array.from({ length: 6 }, (_, round) => round % 2 === 0
    ? asCompany(companyA, () => productEditing.save(addManga(), testSeller())).then((result) => (result.success ? "saved" : result.error.code))
    : asCompany(companyA, () => withinTransaction(async () => { await orderWith([last, first]); return ok(null); })).then(() => "ordered")));
  expect(outcomes.filter((outcome) => outcome === "ordered")).toHaveLength(3);
  // Only one save can win the structure version; the others are stale. None may fail with a lock conflict.
  expect(outcomes.filter((outcome) => outcome !== "ordered").every((outcome) => outcome === "saved" || outcome === "PRODUCT_CHANGED")).toBe(true);
  expect(outcomes).toContain("saved");
});

test("rolls back a save when a deleted variant gained an order", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Con pedido", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" } }, { attributes: { Talla: "M" } }] });
    const product = await load(seeded.productId);
    const form = formOf(product);
    // The orders lookup answers before the order exists, as in a race: the foreign key is the last guard.
    const stale = { ...productSaveDependencies(companyA, seeded.productId, (await mainStock()).scope), findOrderedVariantIds: async () => ok(new Set<VariantId>()) };
    await orderWith([seeded.variantIds[1]]);
    const result = await saveProduct({ ...form, name: "No debe guardarse", options: [{ ...form.options[0], values: [form.options[0].values[0]] }],
      variants: form.variants.slice(0, 1), deletedVariantIds: [seeded.variantIds[1] as VariantId] }, { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, stale);
    expect(result).toMatchObject({ success: false, error: { code: "VARIANT_HAS_ORDERS" } });
    const after = await load(seeded.productId);
    expect(after).toMatchObject({ name: "Con pedido", structureVersion: 1 });
    expect(after.variants).toHaveLength(2);
    expect(after.options[0].values).toHaveLength(2);
  });
});

test("another company cannot save a product it does not own", async () => {
  const seeded = await asCompany(companyA, () => seedProduct({ name: "Mío", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] }));
  const product = await asCompany(companyA, () => load(seeded.productId));
  const result = await asCompany(companyB, () => productEditing.save({ ...formOf(product), name: "Robado" }, testSeller()));
  expect(result).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  expect((await asCompany(companyA, () => load(seeded.productId))).name).toBe("Mío");
});

function emptyChange(productId: string): ProductStructureChange {
  return { productId: productId as ProductId, insertOptions: [], insertValues: [], renameOrMoveOptions: [], renameOrMoveValues: [], insertLinks: [], deleteLinksOfOptionIds: [],
    deleteValueIds: [], deleteOptionIds: [], rekeyVariants: [], variantFieldChanges: [], stockCounts: [], volumePrices: { replace: new Map() }, insertVariants: [], deleteVariantIds: [], product: {} };
}

async function applied(change: ProductStructureChange): Promise<SaveProductError | null> {
  const result = await productTransaction(companyA, async () => applyStructureChange(change, testSellerOf(companyA), (await mainStock()).warehouseId));
  return result.success ? null : result.error as SaveProductError;
}

test("the combination unique index rejects a duplicate combination", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Duplicado", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] });
    const product = await load(seeded.productId);
    const combination = product.variants[0].combination;
    const error = await applied({ ...emptyChange(seeded.productId), insertVariants: [{ id: randomUUID() as VariantId, combination, combinationKey: Object.values(combination)[0].toLowerCase(), salePrice: 1, initialStock: 0, photoId: null }] });
    expect(error).toMatchObject({ code: "DUPLICATE_COMBINATION" });
  });
});

test("the SKU index rejects a SKU another product already holds", async () => {
  await asCompany(companyA, async () => {
    await seedProduct({ name: "Dueño", variants: [{ sku: "Ocupado" }] });
    const other = await seedProduct({ name: "Otro", variants: [{ sku: null }] });
    const error = await applied({ ...emptyChange(other.productId), variantFieldChanges: [{ id: other.variantIds[0] as VariantId, sku: " ocupado" }] });
    expect(error).toMatchObject({ code: "DUPLICATE_SKU" });
  });
});

test("an option id used by another product answers 409 ID_CONFLICT from the primary key", async () => {
  await asCompany(companyA, async () => {
    const owner = await seedProduct({ name: "Dueño", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] });
    const mine = await seedProduct({ name: "Mío" });
    const error = await applied({ ...emptyChange(mine.productId), insertOptions: [{ id: owner.optionIds.Talla as OptionId, name: "Talla" as never, position: 0 }] });
    expect(error).toMatchObject({ code: "ID_CONFLICT" });
  });
});

test("a lock timeout is logged once as lock_conflict and answers PERSISTENCE_UNAVAILABLE", async () => {
  const seeded = await asCompany(companyA, () => seedProduct({ name: "Bloqueado", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] }));
  const product = await asCompany(companyA, () => load(seeded.productId));
  const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
  let release!: () => void;
  let locked!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { locked = resolve; });
  const holder = asCompany(companyA, () => withinTransaction(async () => {
    await prisma.$queryRaw`SELECT id FROM "Product" WHERE id = ${seeded.productId}::uuid FOR UPDATE`;
    locked();
    await held;
    return ok(null);
  }));
  try {
    await ready;
    const result = await asCompany(companyA, () => productEditing.save({ ...formOf(product), name: "Nunca" }, testSeller()));
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    const failures = errorLog.mock.calls.map(([entry]) => entry as Record<string, unknown>).filter((entry) => entry.event === "product_save_failed");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ stage: "lock_conflict", errorCode: "PERSISTENCE_UNAVAILABLE", productId: seeded.productId });
  } finally {
    release();
    await holder;
    errorLog.mockRestore();
  }
  expect((await asCompany(companyA, () => load(seeded.productId))).name).toBe("Bloqueado");
}, 30_000);

test("a lock timeout in a variant action is logged once as lock_conflict with the variant action event", async () => {
  const seeded = await asCompany(companyA, () => seedProduct({ name: "Bloqueado", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" } }, { attributes: { Talla: "M" } }] }));
  const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
  let release!: () => void;
  let locked!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const ready = new Promise<void>((resolve) => { locked = resolve; });
  const holder = asCompany(companyA, () => withinTransaction(async () => {
    await prisma.$queryRaw`SELECT id FROM "Product" WHERE id = ${seeded.productId}::uuid FOR UPDATE`;
    locked();
    await held;
    return ok(null);
  }));
  try {
    await ready;
    const result = await asCompany(companyA, () => productVariantActions.changeStatus({ productId: seeded.productId as ProductId, variantId: seeded.variantIds[0] as VariantId, status: "inactive" }, testSeller()));
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    const failures = errorLog.mock.calls.map(([entry]) => entry as Record<string, unknown>).filter((entry) => entry.event === "product_variant_action_failed");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ stage: "lock_conflict", action: "change_status", variantId: seeded.variantIds[0] });
  } finally {
    release();
    await holder;
    errorLog.mockRestore();
  }
}, 30_000);

test("a save that sets 12 photos uses the same number of statements as one that sets 1", async () => {
  const counts: number[] = [];
  for (const photoCount of [1, 12]) {
    await asCompany(companyA, async () => {
      const images = Array.from({ length: photoCount }, () => randomUUID());
      for (const id of images) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
      const seeded = await seedProduct({ name: "Fotos", variants: [{ salePrice: 10 }] });
      const product = await load(seeded.productId);
      // The images module needs storage to resolve URLs; the reload only has to read the aggregate.
      const { scope } = await asCompany(companyA, () => mainStock());
    const deps = { ...productSaveDependencies(companyA, seeded.productId, scope), reload: async () => ok({ product: await load(seeded.productId), orderedVariantIds: new Set<VariantId>(), categories: [], photos: [] }) };
      const { result, statements } = await countedStatements(() => saveProduct({ ...formOf(product), photoIds: images as never }, { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, deps));
      if (!result.success) throw new Error(JSON.stringify(result.error));
      counts.push(statements.length);
      expect((await load(seeded.productId)).photoIds).toEqual(images);
    });
  }
  expect(counts[0]).toBe(counts[1]);
});

test("a lock timeout during the photo lookup is reported once by the save transaction", async () => {
  const seeded = await asCompany(companyA, () => seedProduct({ name: "Foto bloqueada", variants: [{ salePrice: 10 }] }));
  const product = await asCompany(companyA, () => load(seeded.productId));
  const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
  const timeout = new Prisma.PrismaClientKnownRequestError("canceling statement due to lock timeout 55P03", { code: "P2010", clientVersion: "7.10.0" });
  try {
    const { scope } = await asCompany(companyA, () => mainStock());
    const deps = { ...productSaveDependencies(companyA, seeded.productId, scope), findImages: async () => { throw timeout; } };
    const result = await asCompany(companyA, () => saveProduct({ ...formOf(product), photoIds: [randomUUID() as never] }, { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, deps));
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    const failures = errorLog.mock.calls.map(([entry]) => entry as Record<string, unknown>).filter((entry) => entry.event === "product_save_failed");
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({ stage: "lock_conflict", errorCode: "PERSISTENCE_UNAVAILABLE", productId: seeded.productId });
  } finally {
    errorLog.mockRestore();
  }
  expect((await asCompany(companyA, () => load(seeded.productId))).photoIds).toEqual([]);
});

test("a product save changing stock on 100 variants issues one ProductStock UPDATE", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedGrid([10, 10]);
    const product = await load(seeded.productId);
    const form = formOf(product);
    const { warehouseId, scope } = await mainStock();
    const { result, statements } = await countedStatements(() => editing.save({ ...form, warehouseId, variants: form.variants.map((variant) => ({ ...variant, stock: 7 })) }, testSeller(), scope));
    if (!result.success) throw new Error(JSON.stringify(result.error));
    expect(statements.filter((text) => /UPDATE "WarehouseStock"/.test(text)), statements.join("\n")).toHaveLength(1);
    expect((await load(seeded.productId)).variants.every((variant) => variant.stock.quantity === 7)).toBe(true);
  });
});

const tierRows = (product: Product, variantId: string) => product.variants.find((variant) => variant.id === variantId)?.volumePrices.map((tier) => [tier.minQuantity, tier.unitPrice.amount]);
const withTiers = (form: SaveProductInput, byVariant: Readonly<Record<string, readonly { minQuantity: number; unitPrice: number }[]>>, prices: Readonly<Record<string, number>> = {}): SaveProductInput => ({
  ...form, variants: form.variants.map((variant) => ({ ...variant, salePrice: prices[variant.id] ?? variant.salePrice, ...byVariant[variant.id] === undefined ? {} : { volumePrices: byVariant[variant.id] } })) });

test("PUT replaces the tiers of the sent variants and keeps the omitted ones", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Polo", options: [{ name: "Talla", values: ["S", "M", "L"] }], variants: [
      { attributes: { Talla: "S" }, salePrice: 10, volumePrices: [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }] },
      { attributes: { Talla: "M" }, salePrice: 10, volumePrices: [{ minQuantity: 5, unitPrice: 9 }] },
      { attributes: { Talla: "L" }, salePrice: 10 }] });
    const [s, m, l] = seeded.variantIds;
    const form = formOf(await load(seeded.productId));
    const result = await productEditing.save(withTiers(form, { [s]: [{ minQuantity: 10, unitPrice: 7 }, { minQuantity: 20, unitPrice: 6 }], [l]: [{ minQuantity: 3, unitPrice: 9 }] }), testSeller());
    if (!result.success) throw new Error(JSON.stringify(result.error));
    const after = await load(seeded.productId);
    expect(tierRows(after, s)).toEqual([[10, 7], [20, 6]]);
    expect(tierRows(after, m)).toEqual([[5, 9]]);
    expect(tierRows(after, l)).toEqual([[3, 9]]);
    expect(await productEditing.save(withTiers(formOf(after), { [m]: [] }), testSeller())).toMatchObject({ success: true });
    expect(tierRows(await load(seeded.productId), m)).toEqual([]);
  });
});

test("PUT retried with the same tiers leaves exactly those tiers", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Polo", variants: [{ salePrice: 10 }] });
    const wanted = { [seeded.variantIds[0]]: [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }] };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await productEditing.save(withTiers(formOf(await load(seeded.productId)), wanted), testSeller());
      expect(result.success).toBe(true);
    }
    expect(tierRows(await load(seeded.productId), seeded.variantIds[0])).toEqual([[10, 8], [50, 6]]);
    expect(await prisma.productVariantVolumePrice.count({ where: { variantId: seeded.variantIds[0] } })).toBe(2);
  });
});

test("PUT with tiers on new variants stores them", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Orden", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" }, salePrice: 10 }] });
    const form = formOf(await load(seeded.productId));
    const xl = { id: randomUUID(), name: "XL" };
    const saved = await productEditing.save({ ...form, options: [{ ...form.options[0], values: [...form.options[0].values, xl] }],
      newVariants: [{ values: [xl.id], sku: null, salePrice: 55, purchasePrice: null, initialStock: 0, volumePrices: [{ minQuantity: 10, unitPrice: 50 }] }] }, testSeller());
    if (!saved.success) throw new Error(JSON.stringify(saved.error));
    const after = await load(seeded.productId);
    expect(after.variants.map((variant) => variant.volumePrices.length)).toEqual([0, 1]);
    expect(after.variants[1].volumePrices[0]).toEqual({ minQuantity: 10, unitPrice: { amount: 50, currency: "PEN" } });
  });
});

test("PUT that bulk-sets 7.00 on a variant with a tier at 8.00 is refused whole, and saves with that variant at 10.00", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Polo", options: [{ name: "Talla", values: ["S", "M"] }], variants: [
      { attributes: { Talla: "S" }, salePrice: 10, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }, { attributes: { Talla: "M" }, salePrice: 10 }] });
    const [s, m] = seeded.variantIds;
    const form = formOf(await load(seeded.productId));
    const refused = await productEditing.save({ ...withTiers(form, {}, { [s]: 7, [m]: 7 }), name: "Otro nombre" }, testSeller());
    expect(refused).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: s, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 8, minQuantity: 10 })] } });
    const unchanged = await load(seeded.productId);
    expect(unchanged.name).toBe("Polo");
    expect(unchanged.variants.map((variant) => variant.salePrice.amount)).toEqual([10, 10]);
    expect(await productEditing.save(withTiers(form, {}, { [s]: 10, [m]: 7 }), testSeller())).toMatchObject({ success: true });
    expect((await load(seeded.productId)).variants.map((variant) => variant.salePrice.amount)).toEqual([10, 7]);
  });
});

test("PUT replacing the tiers of 100 variants writes them in one statement and keeps the count equal for 2 and 100 variants", async () => {
  const counts: number[] = [];
  for (const shape of [[2, 1], [10, 10]] as const) {
    await asCompany(companyA, async () => {
      const seeded = await seedGrid(shape);
      const product = await load(seeded.productId);
      const wanted = Object.fromEntries(product.variants.map((variant) => [variant.id, [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]]));
      const { result, statements } = await countedStatements(() => productEditing.save(withTiers(formOf(product), wanted), testSeller()));
      if (!result.success) throw new Error(JSON.stringify(result.error));
      counts.push(statements.length);
      expect(statements.filter((text) => /^\s*(WITH sent|DELETE FROM "ProductVariantVolumePrice")/.test(text)), statements.join("\n---\n")).toHaveLength(1);
      expect(await prisma.productVariantVolumePrice.count({ where: { productId: seeded.productId } })).toBe(product.variants.length * 2);
    });
  }
  expect(counts[0]).toBe(counts[1]);
});

test("company B cannot replace or delete the tiers of company A's variant", async () => {
  const seeded = await asCompany(companyA, () => seedProduct({ name: "Mío", variants: [{ salePrice: 10, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }] }));
  const [variantId] = seeded.variantIds;
  const tier = { minQuantity: 5, unitPrice: { amount: 1, currency: "PEN" as const } };
  await asCompany(companyB, async () => {
    await expect(productTransaction(companyB, async () => { await replaceVolumePrices(seeded.productId as ProductId, new Map([[variantId as VariantId, [tier]]])); return ok(null); })).rejects.toThrow();
    await productTransaction(companyB, async () => { await replaceVolumePrices(seeded.productId as ProductId, new Map([[variantId as VariantId, []]])); return ok(null); });
  });
  expect(tierRows(await asCompany(companyA, () => load(seeded.productId)), variantId)).toEqual([[10, 8]]);
});

// Chosen photos: Color [Rojo, Azul] x Talla [S, M] with the first `photoCount` images as photos; `chosen` maps a variant label to the index of its photo.
type PhotoProduct = Readonly<{ seeded: SeededProduct; images: readonly string[]; idOf: (label: string) => string }>;
const labels = ["Rojo / S", "Rojo / M", "Azul / S", "Azul / M"];
async function seedPhotoProduct(chosen: Readonly<Record<string, number>> = {}, photoCount = 3): Promise<PhotoProduct> {
  const images = Array.from({ length: photoCount }, () => randomUUID());
  for (const id of images) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
  const seeded = await seedProduct({ name: "Blusa", photoIds: images, options: [{ name: "Color", values: ["Rojo", "Azul"] }, { name: "Talla", values: ["S", "M"] }],
    variants: labels.map((label) => { const [Color, Talla] = label.split(" / "); return { attributes: { Color, Talla }, salePrice: 10, photoId: chosen[label] === undefined ? null : images[chosen[label]] }; }) });
  return { seeded, images, idOf: (label) => seeded.variantIds[labels.indexOf(label)] };
}
/** The stored choice of every variant by label, as the index of its photo among the images (null = none). */
async function choices(fixture: PhotoProduct) {
  const product = await load(fixture.seeded.productId);
  return Object.fromEntries(labels.map((label) => {
    const photoId = product.variants.find((variant) => variant.id === fixture.idOf(label))?.photoId ?? null;
    return [label, photoId === null ? null : fixture.images.indexOf(photoId)];
  }));
}

async function savePhotos(fixture: PhotoProduct, edit: (form: SaveProductInput, product: Product) => SaveProductInput) {
  const product = await load(fixture.seeded.productId);
  const deps = { ...productSaveDependencies(companyA, fixture.seeded.productId, (await mainStock()).scope), reload: async () => ok({ product: await load(fixture.seeded.productId), orderedVariantIds: new Set<VariantId>(), categories: [], photos: [] }) };
  return saveProduct(edit(formOf(product), product), { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, deps);
}
const withChoice = (form: SaveProductInput, id: string, photoId: string | null): SaveProductInput =>
  ({ ...form, variants: form.variants.map((variant) => variant.id === id ? { ...variant, photoId: photoId as ImageId | null } : variant) });

test("saves and reads back twelve photos at positions 0 to 11", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({}, 12);
    const result = await savePhotos(fixture, (form) => ({ ...form, photoIds: [...fixture.images].reverse() as never }));
    expect(result.success).toBe(true);
    expect((await load(fixture.seeded.productId)).photoIds).toEqual([...fixture.images].reverse());
    const rows = await prisma.productPhoto.findMany({ where: { productId: fixture.seeded.productId }, orderBy: { position: "asc" } });
    expect(rows.map((row) => row.position)).toEqual(Array.from({ length: 12 }, (_, position) => position));
    await expect(prisma.productPhoto.create({ data: { productId: fixture.seeded.productId, imageId: fixture.images[0], position: 12 } })).rejects.toThrow();
  });
});

test("saves a chosen photo for every variant of a value and reads it back", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct();
    const before = await load(fixture.seeded.productId);
    const result = await savePhotos(fixture, (form) => ["Rojo / S", "Rojo / M"].reduce((next, label) => withChoice(next, fixture.idOf(label), fixture.images[1]), form));
    expect(result.success).toBe(true);
    expect(await choices(fixture)).toEqual({ "Rojo / S": 1, "Rojo / M": 1, "Azul / S": null, "Azul / M": null });
    const after = await load(fixture.seeded.productId);
    expect(after.structureVersion).toBe(before.structureVersion);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });
});

test("a save that removes a chosen photo and re-chooses another for one of its variants keeps the sent choice and clears the rest", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({ "Rojo / S": 1, "Rojo / M": 1, "Azul / S": 2 });
    const result = await savePhotos(fixture, (form) => ({ ...withChoice(form, fixture.idOf("Rojo / S"), fixture.images[0]), photoIds: [fixture.images[0], fixture.images[2]] as never }));
    expect(result.success).toBe(true);
    expect(await choices(fixture)).toEqual({ "Rojo / S": 0, "Rojo / M": null, "Azul / S": 2, "Azul / M": null });
  });
});

test("a save that changes a variant's price and photo writes both in one statement", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct();
    const product = await load(fixture.seeded.productId);
    const deps = { ...productSaveDependencies(companyA, fixture.seeded.productId, (await mainStock()).scope), reload: async () => ok({ product: await load(fixture.seeded.productId), orderedVariantIds: new Set<VariantId>(), categories: [], photos: [] }) };
    const form = withChoice(formOf(product), fixture.idOf("Azul / M"), fixture.images[2]);
    const priced = { ...form, variants: form.variants.map((variant) => variant.id === fixture.idOf("Azul / M") ? { ...variant, salePrice: 25 } : variant) };
    const { result, statements } = await countedStatements(() => saveProduct(priced, { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, deps));
    expect(result.success).toBe(true);
    expect(statements.filter((text) => /UPDATE "ProductVariant" p SET/.test(text))).toHaveLength(1);
    const stored = (await load(fixture.seeded.productId)).variants.find((variant) => variant.id === fixture.idOf("Azul / M"));
    expect([stored?.salePrice.amount, stored?.photoId]).toEqual([25, fixture.images[2]]);
  });
});

test("clears chosen photos in the same save that removes their photo", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({ "Rojo / S": 1, "Azul / M": 1, "Azul / S": 0 });
    const before = await load(fixture.seeded.productId);
    const result = await savePhotos(fixture, (form) => ({ ...form, photoIds: [fixture.images[0], fixture.images[2]] as never }));
    expect(result.success).toBe(true);
    expect(await choices(fixture)).toEqual({ "Rojo / S": null, "Rojo / M": null, "Azul / S": 0, "Azul / M": null });
    expect((await load(fixture.seeded.productId)).structureVersion).toBe(before.structureVersion);
  });
});

test("rejects a chosen photo removed by an earlier save and writes nothing", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({}, 3);
    const stale = await load(fixture.seeded.productId);
    expect((await savePhotos(fixture, (form) => ({ ...form, photoIds: [fixture.images[0], fixture.images[1]] as never }))).success).toBe(true);
    const deps = productSaveDependencies(companyA, fixture.seeded.productId, (await mainStock()).scope);
    const form = withChoice(formOf(stale), fixture.idOf("Rojo / S"), fixture.images[2]);
    const rejected = await saveProduct({ ...form, structureVersion: (await load(fixture.seeded.productId)).structureVersion }, { companyId: companyA as CompanyId, userId: testSellerOf(companyA) }, deps);
    expect(rejected).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ scope: "variant", variantId: fixture.idOf("Rojo / S"), field: "photoId", reason: "PHOTO_NOT_FOUND" }] } });
    expect(await choices(fixture)).toEqual({ "Rojo / S": null, "Rojo / M": null, "Azul / S": null, "Azul / M": null });
  });
});

test("rejects a chosen photo of another product", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct();
    const other = await seedPhotoProduct();
    const result = await savePhotos(fixture, (form) => withChoice(form, fixture.idOf("Azul / S"), other.images[0]));
    expect(result).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [{ scope: "variant", field: "photoId", reason: "PHOTO_NOT_FOUND" }] } });
    expect(await choices(fixture)).toEqual({ "Rojo / S": null, "Rojo / M": null, "Azul / S": null, "Azul / M": null });
  });
});

test("keeps a variant's chosen photo when a form that did not touch it saves", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({ "Azul / M": 2, "Rojo / S": 1 });
    const result = await savePhotos(fixture, (form) => ({ ...form, name: "Blusa nueva", variants: form.variants.filter((variant) => variant.id !== fixture.idOf("Azul / M")) }));
    expect(result.success).toBe(true);
    expect(await choices(fixture)).toEqual({ "Rojo / S": 1, "Rojo / M": null, "Azul / S": null, "Azul / M": 2 });
  });
});

test("deleting a variant drops its choice and keeps the photo in the product", async () => {
  await asCompany(companyA, async () => {
    const fixture = await seedPhotoProduct({ "Azul / M": 2 });
    const result = await savePhotos(fixture, (form) => ({ ...form, variants: form.variants.filter((variant) => variant.id !== fixture.idOf("Azul / M")), deletedVariantIds: [fixture.idOf("Azul / M")] as never }));
    expect(result.success).toBe(true);
    const product = await load(fixture.seeded.productId);
    expect(product.variants.map((variant) => variant.id)).not.toContain(fixture.idOf("Azul / M"));
    expect(product.photoIds).toEqual(fixture.images);
  });
});

test("deleting a variant that holds stock answers VARIANT_HAS_STOCK and deletes nothing, while an empty one goes", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" }, stock: 5 }, { attributes: { Talla: "M" }, stock: 0 }] });
    const [full, empty] = seeded.variantIds as [string, string];
    const refused = await applied({ ...emptyChange(seeded.productId), deleteVariantIds: [full as never] });
    expect(refused).toMatchObject({ code: "VARIANT_HAS_STOCK" });
    expect(await prisma.warehouseStock.count({ where: { variantId: full } })).toBe(1);
    expect(await applied({ ...emptyChange(seeded.productId), deleteVariantIds: [empty as never] })).toBeNull();
    expect(await prisma.warehouseStock.count({ where: { variantId: empty } })).toBe(0);
  });
});
