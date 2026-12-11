import { randomUUID } from "node:crypto";
import pg from "pg";
import { Prisma } from "@prisma/client";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { log } from "@core/src/shared/infrastructure/logger";
import { productVariantActions } from "@core/src/features/products/product-variant-actions";
import { productEditing, productSaveDependencies, productTransaction } from "@core/src/features/products/product-editing";
import { saveProduct, type SaveProductError, type SaveProductInput } from "@core/src/features/products/application/save-product";
import { applyStructureChange, productRepository } from "@core/src/features/products/infrastructure/repository";
import { replaceVolumePrices } from "@core/src/features/products/infrastructure/volume-price-writes";
import { deleteSeededProducts, seedProduct, type SeededProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { ProductStructureChange } from "@core/src/features/products/domain/product-structure";
import type { OptionId, OptionValueId, Product, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { CompanyId } from "@shared/identity";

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
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => await prisma.company.create({ data: { id, name: id, country: "PE" } }));
});

afterAll(async () => {
  for (const id of [companyA, companyB]) await withTenantIsolation(id, async () => {
    await prisma.orderItem.deleteMany();
    await prisma.order.deleteMany();
    await deleteSeededProducts();
    await prisma.image.deleteMany();
    await prisma.company.deleteMany({ where: { id } });
  });
  (pg.Client.prototype as unknown as { query: unknown }).query = originalQuery;
});

const asCompany = <T>(companyId: string, work: () => Promise<T>) => withTenantIsolation(companyId, work);
let orderNumber = 1001n;
async function orderWith(variantIds: readonly string[]) {
  const id = randomUUID();
  const createdAt = new Date();
  await prisma.order.create({ data: { id, number: orderNumber++, currency: "PEN", total: 10, itemsTotal: 10, createdAt, fromCatalog: true, checkoutEnabledAt: new Date() } });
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
    productId: product.id, structureVersion: product.structureVersion, name: product.name, description: product.description ?? null,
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
      const { result, statements, elapsedMs } = await countedStatements(() => productEditing.save(heavySave(product)));
      if (!result.success) throw new Error(JSON.stringify(result.error));
      counts.push(statements.length);
      expect(statements.length, statements.join("\n")).toBeLessThanOrEqual(40); // 37 + the volume prices of the load and of the reload + the product categories of the reload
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
      newVariants: [{ values: [xl.id], sku: null, salePrice: 55, purchasePrice: null, initialStock: 0 }] });
    if (!saved.success) throw new Error(JSON.stringify(saved.error));
    const after = await load(seeded.productId);
    expect(after.options[0].values.map((value) => value.name)).toEqual(["S", "L", "XL"]);
    expect(after.variants.map((variant) => variant.status)).toEqual(["active", "inactive", "active"]);
  });
});

test("swapping SKUs between two variants in one save succeeds", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Canje", options: [{ name: "Talla", values: ["S", "M"] }], variants: [{ attributes: { Talla: "S" }, sku: "AAA" }, { attributes: { Talla: "M" }, sku: "BBB" }] });
    const product = await load(seeded.productId);
    const form = formOf(product);
    const saved = await productEditing.save({ ...form, variants: [{ ...form.variants[0], sku: "BBB" }, { ...form.variants[1], sku: "AAA" }] });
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
    const saved = await productEditing.save({ ...form, options: [...form.options, manga] });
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
    ? asCompany(companyA, () => productEditing.save(addManga())).then((result) => (result.success ? "saved" : result.error.code))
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
    const stale = { ...productSaveDependencies(companyA, seeded.productId), findOrderedVariantIds: async () => ok(new Set<VariantId>()) };
    await orderWith([seeded.variantIds[1]]);
    const result = await saveProduct({ ...form, name: "No debe guardarse", options: [{ ...form.options[0], values: [form.options[0].values[0]] }],
      variants: form.variants.slice(0, 1), deletedVariantIds: [seeded.variantIds[1] as VariantId] }, { companyId: companyA as CompanyId }, stale);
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
  const result = await asCompany(companyB, () => productEditing.save({ ...formOf(product), name: "Robado" }));
  expect(result).toMatchObject({ success: false, error: { code: "PRODUCT_NOT_FOUND" } });
  expect((await asCompany(companyA, () => load(seeded.productId))).name).toBe("Mío");
});

function emptyChange(productId: string): ProductStructureChange {
  return { productId: productId as ProductId, insertOptions: [], insertValues: [], renameOrMoveOptions: [], renameOrMoveValues: [], insertLinks: [], deleteLinksOfOptionIds: [],
    deleteValueIds: [], deleteOptionIds: [], rekeyVariants: [], variantFieldChanges: [], stockCounts: [], volumePrices: { replace: new Map() }, insertVariants: [], deleteVariantIds: [], product: {}, valuePhotos: new Map() };
}

async function applied(change: ProductStructureChange): Promise<SaveProductError | null> {
  const result = await productTransaction(companyA, () => applyStructureChange(change));
  return result.success ? null : result.error as SaveProductError;
}

test("the combination unique index rejects a duplicate combination", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Duplicado", options: [{ name: "Talla", values: ["S"] }], variants: [{ attributes: { Talla: "S" } }] });
    const product = await load(seeded.productId);
    const combination = product.variants[0].combination;
    const error = await applied({ ...emptyChange(seeded.productId), insertVariants: [{ id: randomUUID() as VariantId, combination, combinationKey: Object.values(combination)[0].toLowerCase(), salePrice: 1, qrCode: randomUUID(), initialStock: 0 }] });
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
    const result = await asCompany(companyA, () => productEditing.save({ ...formOf(product), name: "Nunca" }));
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
    const result = await asCompany(companyA, () => productVariantActions.changeStatus({ productId: seeded.productId as ProductId, variantId: seeded.variantIds[0] as VariantId, status: "inactive" }));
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

test("a save that sets 8 photos uses the same number of statements as one that sets 1", async () => {
  const counts: number[] = [];
  for (const photoCount of [1, 8]) {
    await asCompany(companyA, async () => {
      const images = Array.from({ length: photoCount }, () => randomUUID());
      for (const id of images) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
      const seeded = await seedProduct({ name: "Fotos", variants: [{ salePrice: 10 }] });
      const product = await load(seeded.productId);
      // The images module needs storage to resolve URLs; the reload only has to read the aggregate.
      const deps = { ...productSaveDependencies(companyA, seeded.productId), reload: async () => ok({ product: await load(seeded.productId), orderedVariantIds: new Set<VariantId>(), categories: [], photos: [], valuePhotos: {} }) };
      const { result, statements } = await countedStatements(() => saveProduct({ ...formOf(product), photoIds: images as never }, { companyId: companyA as CompanyId }, deps));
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
    const deps = { ...productSaveDependencies(companyA, seeded.productId), findImages: async () => { throw timeout; } };
    const result = await asCompany(companyA, () => saveProduct({ ...formOf(product), photoIds: [randomUUID() as never] }, { companyId: companyA as CompanyId }, deps));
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
    const { result, statements } = await countedStatements(() => productEditing.save({ ...form, variants: form.variants.map((variant) => ({ ...variant, stock: 7 })) }));
    if (!result.success) throw new Error(JSON.stringify(result.error));
    expect(statements.filter((text) => /UPDATE "ProductStock"/.test(text)), statements.join("\n")).toHaveLength(1);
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
    const result = await productEditing.save(withTiers(form, { [s]: [{ minQuantity: 10, unitPrice: 7 }, { minQuantity: 20, unitPrice: 6 }], [l]: [{ minQuantity: 3, unitPrice: 9 }] }));
    if (!result.success) throw new Error(JSON.stringify(result.error));
    const after = await load(seeded.productId);
    expect(tierRows(after, s)).toEqual([[10, 7], [20, 6]]);
    expect(tierRows(after, m)).toEqual([[5, 9]]);
    expect(tierRows(after, l)).toEqual([[3, 9]]);
    expect(await productEditing.save(withTiers(formOf(after), { [m]: [] }))).toMatchObject({ success: true });
    expect(tierRows(await load(seeded.productId), m)).toEqual([]);
  });
});

test("PUT retried with the same tiers leaves exactly those tiers", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedProduct({ name: "Polo", variants: [{ salePrice: 10 }] });
    const wanted = { [seeded.variantIds[0]]: [{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }] };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await productEditing.save(withTiers(formOf(await load(seeded.productId)), wanted));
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
      newVariants: [{ values: [xl.id], sku: null, salePrice: 55, purchasePrice: null, initialStock: 0, volumePrices: [{ minQuantity: 10, unitPrice: 50 }] }] });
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
    const refused = await productEditing.save({ ...withTiers(form, {}, { [s]: 7, [m]: 7 }), name: "Otro nombre" });
    expect(refused).toMatchObject({ success: false, error: { code: "VALIDATION_ERROR", issues: [
      expect.objectContaining({ scope: "variant", variantId: s, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", minimum: 8, minQuantity: 10 })] } });
    const unchanged = await load(seeded.productId);
    expect(unchanged.name).toBe("Polo");
    expect(unchanged.variants.map((variant) => variant.salePrice.amount)).toEqual([10, 10]);
    expect(await productEditing.save(withTiers(form, {}, { [s]: 10, [m]: 7 }))).toMatchObject({ success: true });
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
      const { result, statements } = await countedStatements(() => productEditing.save(withTiers(formOf(product), wanted)));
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

// Photos per option value

async function newImages(count: number): Promise<string[]> {
  const ids = Array.from({ length: count }, () => randomUUID());
  for (const id of ids) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
  return ids;
}

/** Color [Rojo, Azul], one variant each; `rojo` and `azul` are the seeded photo ids of each value. */
async function seedColors(rojo: readonly string[] = [], azul: readonly string[] = []) {
  return seedProduct({ name: "Polo", options: [{ name: "Color", values: ["Rojo", "Azul"], valuePhotos: { Rojo: rojo, Azul: azul } }],
    variants: [{ attributes: { Color: "Rojo" } }, { attributes: { Color: "Azul" } }] });
}

/** The save use case with the real repository; the reload only reads the aggregate because resolving URLs needs storage. */
async function savePhotos(productId: string, edit: (form: SaveProductInput, product: Product) => SaveProductInput) {
  const product = await load(productId);
  const deps = { ...productSaveDependencies(companyA, productId as ProductId), reload: async () => ok({ product: await load(productId), orderedVariantIds: new Set<VariantId>(), categories: [], photos: [], valuePhotos: {} }) };
  return saveProduct(edit(formOf(product), product), { companyId: companyA as CompanyId }, deps);
}
const withValuePhotos = (form: SaveProductInput, photos: Readonly<Record<string, readonly string[]>>): SaveProductInput => ({
  ...form, options: form.options.map((option) => ({ ...option, values: option.values.map((value) => photos[value.id] ? { ...value, photoIds: photos[value.id] as never } : value) })) });
const photosOf = async (productId: string) => Object.fromEntries((await load(productId)).options.flatMap((option) => option.values.map((value) => [value.name, [...value.photoIds]])));

test("saves and reloads photos of two values in order", async () => {
  await asCompany(companyA, async () => {
    const [a, b, c] = await newImages(3);
    const seeded = await seedColors();
    const result = await savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: [b, a], [seeded.valueIds.Color.Azul]: [c] }));
    if (!result.success) throw new Error(JSON.stringify(result.error));
    expect(await photosOf(seeded.productId)).toEqual({ Rojo: [b, a], Azul: [c] });
    expect((await load(seeded.productId)).photoIds).toEqual([]);
  });
});

test("a save that changes only Rojo's photos moves updatedAt and keeps structureVersion", async () => {
  await asCompany(companyA, async () => {
    const [a] = await newImages(1);
    const seeded = await seedColors();
    const before = await load(seeded.productId);
    await new Promise((resolve) => setTimeout(resolve, 5));
    const result = await savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: [a] }));
    expect(result.success).toBe(true);
    const after = await load(seeded.productId);
    expect(after.structureVersion).toBe(before.structureVersion);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
  });
});

test("a save that omits a value's photos keeps photos another save added", async () => {
  await asCompany(companyA, async () => {
    const [a, b] = await newImages(2);
    const seeded = await seedColors([a]);
    const loadedBefore = await load(seeded.productId);
    // Another device adds a photo to Rojo; this form, loaded earlier, saves a rename of Azul without sending Rojo's list.
    const other = await savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: [a, b] }));
    expect(other.success).toBe(true);
    const stale = await savePhotos(seeded.productId, (form) => ({ ...form, structureVersion: loadedBefore.structureVersion, name: "Polo 2" }));
    expect(stale.success).toBe(true);
    expect(await photosOf(seeded.productId)).toEqual({ Rojo: [a, b], Azul: [] });
  });
});

test("moves an image from one value to another in one save", async () => {
  await asCompany(companyA, async () => {
    const [a, b] = await newImages(2);
    const seeded = await seedColors([a, b]);
    const result = await savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: [b], [seeded.valueIds.Color.Azul]: [a] }));
    if (!result.success) throw new Error(JSON.stringify(result.error));
    expect(await photosOf(seeded.productId)).toEqual({ Rojo: [b], Azul: [a] });
  });
});

test("deleting a value removes its photos and keeps the image rows", async () => {
  await asCompany(companyA, async () => {
    const [a, b] = await newImages(2);
    const seeded = await seedColors([a], [b]);
    const result = await savePhotos(seeded.productId, (form, product) => {
      const azulVariant = product.variants.find((variant) => variant.combination[product.options[0].id] === seeded.valueIds.Color.Azul)!;
      return { ...form, options: [{ ...form.options[0], values: form.options[0].values.filter((value) => value.id !== seeded.valueIds.Color.Azul) }],
        variants: form.variants.filter((variant) => variant.id !== azulVariant.id), deletedVariantIds: [azulVariant.id] };
    });
    if (!result.success) throw new Error(JSON.stringify(result.error));
    expect(await photosOf(seeded.productId)).toEqual({ Rojo: [a] });
    expect(await prisma.productOptionValuePhoto.count({ where: { imageId: b } })).toBe(0);
    expect(await prisma.image.count({ where: { id: { in: [a, b] } } })).toBe(2);
  });
});

test("deleting a variant that drops its value removes the value's photos", async () => {
  await asCompany(companyA, async () => {
    const [a, b] = await newImages(2);
    const seeded = await seedColors([a], [b]);
    // The action reloads the detail afterwards, which needs storage to sign URLs; the deletion is already committed when it answers.
    await productVariantActions.delete({ productId: seeded.productId as ProductId, variantId: seeded.variantIds[1] as VariantId }).catch(() => undefined);
    expect(await prisma.productOptionValuePhoto.count({ where: { productId: seeded.productId } })).toBe(1);
    expect(await prisma.productOptionValuePhoto.count({ where: { imageId: b } })).toBe(0);
    expect(await prisma.image.count({ where: { id: b } })).toBe(1);
  });
});

test("the save statement count does not grow with value photos", async () => {
  const counts: number[] = [];
  for (const perValue of [1, 8]) {
    await asCompany(companyA, async () => {
      const seeded = await seedColors();
      const [rojo, azul] = [await newImages(perValue), await newImages(perValue)];
      const { result, statements } = await countedStatements(() => savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: rojo, [seeded.valueIds.Color.Azul]: azul })));
      if (!result.success) throw new Error(JSON.stringify(result.error));
      counts.push(statements.length);
      expect((await load(seeded.productId)).options[0].values.map((value) => value.photoIds.length)).toEqual([perValue, perValue]);
    });
  }
  expect(counts[0]).toBe(counts[1]);
});

test("stored value photo rows carry the product of their value", async () => {
  await asCompany(companyA, async () => {
    const [a] = await newImages(1);
    const seeded = await seedColors();
    const result = await savePhotos(seeded.productId, (form) => withValuePhotos(form, { [seeded.valueIds.Color.Rojo]: [a] }));
    expect(result.success).toBe(true);
    const rows = await prisma.$queryRaw<{ productId: string; valueProduct: string; optionId: string; valueOption: string }[]>`
      SELECT p."productId", v."productId" AS "valueProduct", p."optionId", v."optionId" AS "valueOption"
      FROM "ProductOptionValuePhoto" p JOIN "ProductOptionValue" v ON v.id = p."valueId" WHERE p."imageId" = ${a}::uuid`;
    expect(rows).toHaveLength(1);
    expect(rows[0].productId).toBe(seeded.productId);
    expect(rows[0].productId).toBe(rows[0].valueProduct);
    expect(rows[0].optionId).toBe(rows[0].valueOption);
  });
});

test("rows of value photos are invisible to another company", async () => {
  const [a] = await asCompany(companyA, () => newImages(1));
  await asCompany(companyA, async () => { await seedColors([a]); });
  expect(await asCompany(companyB, async () => await prisma.productOptionValuePhoto.count({ where: { imageId: a } }))).toBe(0);
  expect(await asCompany(companyA, async () => await prisma.productOptionValuePhoto.count({ where: { imageId: a } }))).toBe(1);
});

test("product_created logs how many value photos the product was created with", async () => {
  await asCompany(companyA, async () => {
    const [a, b] = await newImages(2);
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const [rojo, azul, option] = [randomUUID(), randomUUID(), randomUUID()];
    try {
      const created = await productEditing.create({ id: randomUUID() as ProductId, name: "Polo", description: null, photoIds: [], hidden: false, currency: "PEN",
        options: [{ id: option, name: "Color", values: [{ id: rojo, name: "Rojo", photoIds: [a, b] as never }, { id: azul, name: "Azul" }] }],
        variants: [{ values: [rojo], salePrice: 10 }, { values: [azul], salePrice: 10 }] });
      expect(created.success).toBe(true);
      expect(info).toHaveBeenCalledWith(expect.objectContaining({ event: "product_created", photoCount: 0, valuePhotoCount: 2 }), "product_created");
    } finally { info.mockRestore(); }
  });
});

test("rejects a malformed photo row of a value as invalid stored data", async () => {
  await asCompany(companyA, async () => {
    const seeded = await seedColors();
    const stored = vi.spyOn(prisma, "$queryRaw").mockResolvedValueOnce([{ source: 1, productId: seeded.productId, valueId: null, imageId: randomUUID(), position: 0 }] as never);
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    try {
      const result = await productRepository.get(seeded.productId as ProductId);
      expect(result).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
      expect(errorLog).toHaveBeenCalledWith(expect.objectContaining({ event: "invalid_stored_product_data", productId: seeded.productId, stage: "valuePhotos" }), "invalid_stored_product_data");
    } finally { stored.mockRestore(); errorLog.mockRestore(); }
  });
});
