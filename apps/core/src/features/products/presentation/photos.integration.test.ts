import { randomUUID } from "node:crypto";
import { afterAll, expect, test } from "vitest";
import { productApiErrorSchema, productDetailResponseSchema } from "@shared/contracts/products";

// The images module reads R2_* at import time, so the URL base is set before the app is imported.
process.env.R2_ENDPOINT ??= "http://127.0.0.1:9";
process.env.R2_BUCKET ??= "test-images";
process.env.R2_ACCESS_KEY_ID ??= "test";
process.env.R2_SECRET_ACCESS_KEY ??= "test";
process.env.R2_PUBLIC_BASE_URL = "http://127.0.0.1:9/test-images";
const { app } = await import("@core/src/app");
const { prisma, systemPrisma, withTenantIsolation } = await import("@core/src/shared/infrastructure/persistance");
const { deleteSeededProducts, seedProduct } = await import("@core/src/features/products/infrastructure/product-seed");
const { products } = await import("@core/src/features/products/composition");
const { productEditing } = await import("@core/src/features/products/product-editing");
const { findSellableVariants } = await import("@core/src/features/products/infrastructure/order-stock");
const { catalogBrowse } = await import("@core/src/features/catalog/browse-composition");
const { findVariantImages } = await import("@core/src/features/products/infrastructure/variant-photo-repository");

const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.once("listening", resolve));
const address = server.address();
if (!address || typeof address === "string") throw new Error("Product photos test server did not bind");
const base = `http://127.0.0.1:${address.port}`;
const origin = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
const fixtures: { cleanup: () => Promise<void> }[] = [];

async function call(path: string, cookie: string, input?: unknown, method?: string) {
  return fetch(`${base}${path}`, { method: method ?? (input === undefined ? "GET" : "POST"), headers: { origin, cookie, ...(input === undefined ? {} : { "content-type": "application/json" }) },
    ...(input === undefined ? {} : { body: JSON.stringify(input) }) });
}

async function seller() {
  const companyId = randomUUID();
  const email = `product-photos-${randomUUID()}@example.test`;
  const password = "test-password-123";
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Photos", country: "PE" } }); });
  const headers = { origin, "content-type": "application/json" };
  const signup = await fetch(`${base}/api/auth/sign-up/email`, { method: "POST", headers, body: JSON.stringify({ name: "Seller", email, password }) });
  expect(signup.status).toBe(200);
  const userId = (await signup.json()).user.id as string;
  await systemPrisma.user.update({ where: { id: userId }, data: { emailVerified: true, companyId } });
  const login = await fetch(`${base}/api/auth/sign-in/email`, { method: "POST", headers, body: JSON.stringify({ email, password }) });
  const cookie = login.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Product photos test session missing");
  const result = { companyId, cookie, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany();
      await systemPrisma.user.delete({ where: { id: userId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
  fixtures.push(result);
  return result;
}

afterAll(async () => {
  for (const entry of fixtures.reverse()) await entry.cleanup();
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  await systemPrisma.$disconnect();
});

const storageKey = (id: string) => `images/${id}`;
const urlOf = (id: string) => `http://127.0.0.1:9/test-images/${encodeURIComponent(storageKey(id))}`;
const images = (companyId: string, count: number) => withTenantIsolation(companyId, async () => {
  const ids = Array.from({ length: count }, () => randomUUID());
  for (const id of ids) await prisma.image.create({ data: { id, storageKey: storageKey(id) } });
  return ids;
});
const createBody = (photoIds: readonly string[], overrides: Record<string, unknown> = {}) => ({ id: randomUUID(), name: "Polo", description: null, photoIds, currency: "PEN", hidden: false, options: [],
  variants: [{ values: [], sku: null, salePrice: 25, purchasePrice: null, initialStock: 3 }], ...overrides });
const detail = async (cookie: string, id: string) => {
  const response = await call(`/api/products/${id}`, cookie);
  expect(response.status).toBe(200);
  return productDetailResponseSchema.parse(await response.json());
};
type Detail = Awaited<ReturnType<typeof detail>>;
/** The PUT body of the editor exactly as loaded, ready to edit. */
const formOf = (read: Detail, overrides: Record<string, unknown> = {}) => ({
  structureVersion: read.product.structureVersion, name: read.product.name, description: read.product.description, options: [] as unknown[],
  variants: read.product.variants.map((variant) => ({ id: variant.id, sku: variant.sku, salePrice: variant.salePrice.amount, purchasePrice: variant.purchasePrice?.amount ?? null })),
  newVariants: [] as unknown[], deletedVariantIds: [] as string[], ...overrides,
});
const put = (cookie: string, productId: string, body: unknown) => call(`/api/products/${productId}`, cookie, body, "PUT");
const photoIdsOf = (read: Detail) => read.product.photos.map((photo) => photo.id);

test("PUT /api/products/:id stores the photo list and answers it in the detail in order", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const body = createBody([a, b, c]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const created = await detail(cookie, body.id);
  expect(created.product.photos).toEqual([a, b, c].map((id) => ({ id, url: urlOf(id) })));
  const updated = await put(cookie, body.id, formOf(created, { photoIds: [c, a] }));
  expect(updated.status).toBe(200);
  const read = productDetailResponseSchema.parse(await updated.json());
  expect(photoIdsOf(read)).toEqual([c, a]);
  expect(read.product.structureVersion).toBe(created.product.structureVersion);
  expect(photoIdsOf(await detail(cookie, body.id))).toEqual([c, a]);
});

test("PUT /api/products/:id without photoIds keeps photos added by another save", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const body = createBody([a]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const stale = await detail(cookie, body.id);
  expect((await put(cookie, body.id, formOf(stale, { photoIds: [a, b, c] }))).status).toBe(200);
  const priced = await put(cookie, body.id, formOf(stale, { variants: stale.product.variants.map((variant) => ({ id: variant.id, sku: variant.sku, salePrice: 31, purchasePrice: null })) }));
  expect(priced.status).toBe(200);
  const read = await detail(cookie, body.id);
  expect(photoIdsOf(read)).toEqual([a, b, c]);
  expect(read.product.variants[0].salePrice.amount).toBe(31);
});

test("PUT /api/products/:id with a repeated photo answers 422 DUPLICATE_PHOTO with its index", async () => {
  const { cookie, companyId } = await seller();
  const [a] = await images(companyId, 1);
  const body = createBody([a]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, body.id);
  const response = await put(cookie, body.id, formOf(read, { photoIds: [a, a] }));
  expect(response.status).toBe(422);
  const error = productApiErrorSchema.parse(await response.json());
  expect(error.issues).toEqual([expect.objectContaining({ scope: "photo", field: "photoIds", index: 1, reason: "DUPLICATE_PHOTO" })]);
  expect(photoIdsOf(await detail(cookie, body.id))).toEqual([a]);
});

test("a photo of another company answers PHOTO_NOT_FOUND at its index on create and save and nothing is written", async () => {
  const mine = await seller();
  const theirs = await seller();
  const [own] = await images(mine.companyId, 1);
  const [foreign] = await images(theirs.companyId, 1);
  const rejected = createBody([own, foreign]);
  const response = await call("/api/products", mine.cookie, rejected);
  expect(response.status).toBe(422);
  expect(productApiErrorSchema.parse(await response.json()).issues).toEqual([expect.objectContaining({ scope: "photo", index: 1, reason: "PHOTO_NOT_FOUND" })]);
  expect((await call(`/api/products/${rejected.id}`, mine.cookie)).status).toBe(404);
  const body = createBody([own]);
  expect((await call("/api/products", mine.cookie, body)).status).toBe(201);
  const read = await detail(mine.cookie, body.id);
  const save = await put(mine.cookie, body.id, formOf(read, { photoIds: [own, foreign] }));
  expect(save.status).toBe(422);
  expect(productApiErrorSchema.parse(await save.json()).issues).toEqual([expect.objectContaining({ scope: "photo", index: 1, reason: "PHOTO_NOT_FOUND" })]);
  expect(photoIdsOf(await detail(mine.cookie, body.id))).toEqual([own]);
});

test("POST /api/products with nine photos answers 422 TOO_MANY_PHOTOS and creates nothing", async () => {
  const { cookie, companyId } = await seller();
  const nine = await images(companyId, 9);
  const body = createBody(nine);
  const response = await call("/api/products", cookie, body);
  expect(response.status).toBe(422);
  expect(productApiErrorSchema.parse(await response.json()).issues).toEqual([expect.objectContaining({ scope: "product", field: "photoIds", reason: "TOO_MANY_PHOTOS", maximum: 8 })]);
  expect((await call(`/api/products/${body.id}`, cookie)).status).toBe(404);
  const eight = createBody(nine.slice(0, 8));
  expect((await call("/api/products", cookie, eight)).status).toBe(201);
  expect((await detail(cookie, eight.id)).product.photos).toHaveLength(8);
});

test("two saves with different photo lists leave the last one", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const body = createBody([a]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, body.id);
  expect((await put(cookie, body.id, formOf(read, { photoIds: [a, b] }))).status).toBe(200);
  expect((await put(cookie, body.id, formOf(read, { photoIds: [c] }))).status).toBe(200);
  expect(photoIdsOf(await detail(cookie, body.id))).toEqual([c]);
});

test("after a save that moves C first, catalog cards, cart lines and the checkout of an open order show C", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const body = createBody([a, b, c]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, body.id);
  expect((await put(cookie, body.id, formOf(read, { photoIds: [c, a, b] }))).status).toBe(200);
  const variantId = read.product.variants[0].id;
  await withTenantIsolation(companyId, async () => {
    const cards = await products.listForCatalog({ currency: "PEN", search: null, categoryId: null, offset: 0, limit: 10 });
    expect(cards.success && cards.data.items.map((card) => card.imageUrl)).toEqual([urlOf(c)]);
    const found = await products.findForCatalog(body.id as never, "PEN");
    expect(found.success && found.data?.photoUrls).toEqual([c, a, b].map(urlOf));
    const sellable = await findSellableVariants([variantId]);
    expect(sellable.success && sellable.data.map((item) => item.primaryImageId)).toEqual([c]);
    const checkout = await findVariantImages([variantId as never]);
    expect(checkout).toEqual({ success: true, data: [{ variantId, imageId: c }] });
    const listed = await productEditing.list({ page: 1, pageSize: 20, sort: "recent" } as never, { includeImages: true });
    expect(listed.success && listed.data.items.map((item) => item.image?.id)).toEqual([c]);
  });
});

test("product list, catalog cards and checkout thumbnails show no photo for a product without photos", async () => {
  const { companyId } = await seller();
  const seeded = await withTenantIsolation(companyId, () => seedProduct({ name: "Sin foto" }));
  await withTenantIsolation(companyId, async () => {
    const cards = await products.listForCatalog({ currency: "PEN", search: null, categoryId: null, offset: 0, limit: 10 });
    expect(cards.success && cards.data.items.map((card) => card.imageUrl)).toEqual([null]);
    const found = await products.findForCatalog(seeded.productId as never, "PEN");
    expect(found.success && found.data?.photoUrls).toEqual([]);
    const sellable = await findSellableVariants([seeded.variantIds[0]]);
    expect(sellable.success && sellable.data.map((item) => item.primaryImageId)).toEqual([null]);
    expect(await findVariantImages([seeded.variantIds[0] as never])).toEqual({ success: true, data: [{ variantId: seeded.variantIds[0], imageId: null }] });
    const listed = await productEditing.list({ page: 1, pageSize: 20, sort: "recent" } as never, { includeImages: true });
    expect(listed.success && listed.data.items.map((item) => item.image)).toEqual([undefined]);
  });
});

test("the store appearance preview cards show each product's primary photo", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const first = createBody([a, b]);
  const second = createBody([b, c]);
  const none = createBody([]);
  for (const body of [first, second, none]) expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, first.id);
  expect((await put(cookie, first.id, formOf(read, { photoIds: [b, a] }))).status).toBe(200);
  const cards = await catalogBrowse.previewCards({ companyId: companyId as never });
  expect(cards.success).toBe(true);
  if (!cards.success) return;
  const urlByName = new Map(cards.data.map((card) => [card.id as string, card.imageUrl]));
  expect(urlByName.get(first.id)).toBe(urlOf(b));
  expect(urlByName.get(second.id)).toBe(urlOf(b));
  expect(urlByName.get(none.id)).toBeNull();
});

test("the catalog product page data lists every photo in saved order", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const body = createBody([b, c, a]);
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  await withTenantIsolation(companyId, async () => {
    const found = await products.findForCatalog(body.id as never, "PEN");
    expect(found.success && found.data?.photoUrls).toEqual([b, c, a].map(urlOf));
  });
});

// Photos per option value

const colorOptions = (rojoPhotos?: readonly string[], azulPhotos?: readonly string[]) => {
  const ids = { option: randomUUID(), rojo: randomUUID(), azul: randomUUID() };
  const value = (id: string, name: string, photoIds?: readonly string[]) => ({ id, name, ...photoIds === undefined ? {} : { photoIds } });
  return { ids, options: [{ id: ids.option, name: "Color", values: [value(ids.rojo, "Rojo", rojoPhotos), value(ids.azul, "Azul", azulPhotos)] }],
    variants: [{ values: [ids.rojo], sku: null, salePrice: 25, purchasePrice: null, initialStock: 0 }, { values: [ids.azul], sku: null, salePrice: 25, purchasePrice: null, initialStock: 0 }] };
};
const valuePhotos = (read: Detail, name: string) => read.product.options[0].values.find((value) => value.name === name)!.photos.map((photo) => photo.id);
/** The editor's options exactly as loaded, with `photoIds` on the values named in `lists`. */
const loadedOptions = (read: Detail, lists: Readonly<Record<string, readonly string[]>> = {}) => read.product.options.map((option) => ({
  id: option.id, name: option.name, values: option.values.map((value) => ({ id: value.id, name: value.name, ...lists[value.name] ? { photoIds: lists[value.name] } : {} })) }));

test("create takes value photos and PUT answers them in the detail without raising structureVersion", async () => {
  const { cookie, companyId } = await seller();
  const [a, b, c] = await images(companyId, 3);
  const { options, variants } = colorOptions([a, b]);
  const body = createBody([], { options, variants });
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const created = await detail(cookie, body.id);
  expect(created.product.options[0].values.map((value) => value.photos)).toEqual([[a, b].map((id) => ({ id, url: urlOf(id) })), []]);
  const updated = await put(cookie, body.id, formOf(created, { options: loadedOptions(created, { Rojo: [b, a], Azul: [c] }) }));
  expect(updated.status).toBe(200);
  const read = productDetailResponseSchema.parse(await updated.json());
  expect(valuePhotos(read, "Rojo")).toEqual([b, a]);
  expect(valuePhotos(read, "Azul")).toEqual([c]);
  expect(read.product.structureVersion).toBe(created.product.structureVersion);
  expect(read.product.updatedAt >= created.product.updatedAt).toBe(true);
  // A second save that omits the lists leaves them.
  const again = await put(cookie, body.id, formOf(read, { name: "Polo 2", options: loadedOptions(read) }));
  expect(again.status).toBe(200);
  const kept = await detail(cookie, body.id);
  expect(valuePhotos(kept, "Rojo")).toEqual([b, a]);
  expect(valuePhotos(kept, "Azul")).toEqual([c]);
});

test("PUT rejects 9 photos on a value with a value-scoped TOO_MANY_PHOTOS issue", async () => {
  const { cookie, companyId } = await seller();
  const nine = await images(companyId, 9);
  const { ids, options, variants } = colorOptions();
  const body = createBody([], { options, variants });
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, body.id);
  const response = await put(cookie, body.id, formOf(read, { options: loadedOptions(read, { Rojo: nine }) }));
  expect(response.status).toBe(422);
  expect(productApiErrorSchema.parse(await response.json()).issues).toEqual([expect.objectContaining({ scope: "value", field: "photoIds", reason: "TOO_MANY_PHOTOS", maximum: 8, valueId: ids.rojo, optionIndex: 0, valueIndex: 0 })]);
});

test("POST rejects the same image in the general list and a value, and a photo of another company on a value", async () => {
  const mine = await seller();
  const theirs = await seller();
  const [own, extra] = await images(mine.companyId, 2);
  const [foreign] = await images(theirs.companyId, 1);
  const repeated = colorOptions([own]);
  const duplicate = await call("/api/products", mine.cookie, createBody([own], { options: repeated.options, variants: repeated.variants }));
  expect(duplicate.status).toBe(422);
  expect(productApiErrorSchema.parse(await duplicate.json()).issues).toEqual([expect.objectContaining({ scope: "value", field: "photoIds", valueId: repeated.ids.rojo, index: 0, reason: "DUPLICATE_PHOTO" })]);
  const unknown = colorOptions(undefined, [extra, foreign]);
  const missing = await call("/api/products", mine.cookie, createBody([], { options: unknown.options, variants: unknown.variants }));
  expect(missing.status).toBe(422);
  expect(productApiErrorSchema.parse(await missing.json()).issues).toEqual([expect.objectContaining({ scope: "value", valueId: unknown.ids.azul, index: 1, reason: "PHOTO_NOT_FOUND" })]);
});

test("saving without Azul removes its photos and keeps the image", async () => {
  const { cookie, companyId } = await seller();
  const [a, b] = await images(companyId, 2);
  const { options, variants } = colorOptions([a], [b]);
  const body = createBody([], { options, variants });
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  const read = await detail(cookie, body.id);
  const azul = read.product.options[0].values.find((value) => value.name === "Azul")!;
  const azulVariant = read.product.variants.find((variant) => variant.combination[0].valueId === azul.id)!;
  const response = await put(cookie, body.id, formOf(read, { options: loadedOptions(read).map((option) => ({ ...option, values: option.values.filter((value) => value.id !== azul.id) })),
    variants: read.product.variants.filter((variant) => variant.id !== azulVariant.id).map((variant) => ({ id: variant.id, sku: variant.sku, salePrice: variant.salePrice.amount, purchasePrice: null })),
    deletedVariantIds: [azulVariant.id] }));
  expect(response.status).toBe(200);
  expect(valuePhotos(await detail(cookie, body.id), "Rojo")).toEqual([a]);
  expect(await withTenantIsolation(companyId, async () => ({ rows: await prisma.productOptionValuePhoto.count({ where: { imageId: b } }), image: await prisma.image.count({ where: { id: b } }) }))).toEqual({ rows: 0, image: 1 });
});

test("the catalog product carries value photos in option and value order and keeps photoUrls general", async () => {
  const { cookie, companyId } = await seller();
  const [g, a, b, c] = await images(companyId, 4);
  // Azul is saved after Rojo; its photo comes second whatever the image ids are.
  const { options, variants } = colorOptions([b, a], [c]);
  const body = createBody([g], { options, variants });
  expect((await call("/api/products", cookie, body)).status).toBe(201);
  await withTenantIsolation(companyId, async () => {
    const found = await products.findForCatalog(body.id as never, "PEN");
    expect(found.success && found.data && { photoUrls: found.data.photoUrls, valuePhotos: found.data.valuePhotos }).toEqual({
      photoUrls: [urlOf(g)],
      valuePhotos: [{ option: "Color", value: "Rojo", photoUrls: [b, a].map(urlOf) }, { option: "Color", value: "Azul", photoUrls: [urlOf(c)] }] });
  });
});
