import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { AssistantAccess } from "@core/src/features/assistants/application/resolve-assistant-access";
import type { LinkImportOutcome } from "@core/src/features/assistants/application/product-write-ports";
import { editProductByAssistant, type EditProductInput } from "@core/src/features/assistants/application/edit-product-by-assistant";
import { recordWrite } from "@core/src/composition/assistant-write-transaction";
import { editProductDependencies } from "@core/src/composition/assistant-edit-product-capabilities";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const published = vi.hoisted(() => vi.fn(async () => ({ success: true as const, data: undefined })));
vi.mock("@core/src/features/products/composition", async (importOriginal) => ({ ...(await importOriginal<typeof import("@core/src/features/products/composition")>()), publishProductPhotosAdded: published }));

const suffix = randomUUID();
const userId = `edit-tool-user-${suffix}` as UserId;
const companyId = randomUUID() as CompanyId;
const connectionId = randomUUID() as AssistantConnectionId;
const oauthClientId = `edit-tool-${suffix}` as OAuthClientId;
const access: AssistantAccess = {
  companyId, userId, connectionId, scopes: ["products:read", "product_photos:read", "products:write"], lastUsedAt: null,
  oauthClientId, agentName: null, returnTarget: { kind: "this_device" }, authorizedByUserId: userId,
};
const link = "https://proveedor.pe/nueva.jpg";

/** The guarded download is T4's and has its own tests: here a link becomes a stored image with its source, as `importLinkImage` leaves it. */
async function importLinks(links: readonly string[]): Promise<readonly LinkImportOutcome[]> {
  return Promise.all(links.map(async (candidate): Promise<LinkImportOutcome> => {
    const id = randomUUID();
    await withTenantIsolation(companyId, async () => await prisma.image.create({ data: { id, storageKey: `images/${id}`, sourceUrl: candidate } }));
    return { kind: "imported", link: candidate as never, image: { imageId: id, url: `https://img.example.test/${id}`, sourceUrl: candidate as never } };
  }));
}

const edit = (productId: string, input: Omit<EditProductInput, "productId">) => withTenantIsolation(companyId, () =>
  editProductByAssistant({ productId, ...input }, access, editProductDependencies(() => companyId, { importLinks, importDeadlineMs: 5000 })));
const audits = (productId: string) => withTenantIsolation(companyId, async () => await prisma.assistantWriteAudit.findMany({ where: { productId }, orderBy: { createdAt: "asc" } }));
const photoIds = (productId: string) => withTenantIsolation(companyId, async () => (await prisma.productPhoto.findMany({ where: { productId }, orderBy: { position: "asc" } })).map((photo) => photo.imageId));

beforeAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Tienda", country: "PE" } });
    await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    await prisma.assistantConnection.create({ data: { id: connectionId, authorizedByUserId: userId, oauthClientId, returnKind: "this_device", scopes: ["products:write"], authorizedAt: new Date() } });
  });
});
beforeEach(() => published.mockClear());
afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.assistantWriteAudit.deleteMany({});
    await prisma.productPhoto.deleteMany({});
    await prisma.image.deleteMany({});
    await prisma.assistantConnection.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await systemPrisma.user.deleteMany({ where: { id: userId } });
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.$disconnect();
});

const polo = () => withTenantIsolation(companyId, () => seedProduct({ name: "Polo", variants: [{ salePrice: 50, stock: 3 }] }));

test("editar_producto with agregar_fotos repeated adds no photo and no audit", async () => {
  const seeded = await polo();
  const first = await edit(seeded.productId, { photos: { mode: "append", entries: [link] } });
  expect(first.success && first.data.changed).toBe(true);
  expect(first.success && first.data.photosAfter).toHaveLength(1);
  expect(await photoIds(seeded.productId)).toHaveLength(1);
  const [entry] = await audits(seeded.productId);
  expect(entry?.operation).toBe("edit_product");
  expect(entry?.photoSources).toEqual([{ imageId: (await photoIds(seeded.productId))[0], link }]);

  const second = await edit(seeded.productId, { photos: { mode: "append", entries: [link] } });
  expect(second.success && second.data.changed).toBe(false);
  expect(await photoIds(seeded.productId)).toHaveLength(1);
  expect(await audits(seeded.productId)).toHaveLength(1);
  const images = await withTenantIsolation(companyId, async () => await prisma.image.count({ where: { sourceUrl: link } }));
  expect(images).toBe(1);
});

test("editar_producto publishes product_photos_added after the commit only", async () => {
  const seeded = await polo();
  const order: string[] = [];
  published.mockImplementationOnce(async () => {
    order.push(`published:${(await withTenantIsolation(companyId, async () => await prisma.productPhoto.count({ where: { productId: seeded.productId } })))}`);
    return { success: true as const, data: undefined };
  });
  const deps = editProductDependencies(() => companyId, {
    importLinks, importDeadlineMs: 5000,
    recordWrite: async (entry) => { order.push(`audit:${published.mock.calls.length}`); return recordWrite(entry); },
  });
  const edited = await withTenantIsolation(companyId, () => editProductByAssistant({ productId: seeded.productId, photos: { mode: "append", entries: [link] } }, access, deps));
  expect(edited.success).toBe(true);
  await vi.waitFor(() => expect(order).toHaveLength(2));
  expect(published).toHaveBeenCalledTimes(1);
  expect(order).toEqual(["audit:0", "published:1"]);

  // A refused edit publishes nothing.
  published.mockClear();
  const refused = await edit(seeded.productId, { photos: { mode: "replace", entries: [randomUUID()] } });
  expect(!refused.success && refused.error.code).toBe("INVALID_INPUT");
  expect(published).not.toHaveBeenCalled();
});

test("records the previous price of each changed variant and the new price and keeps stock", async () => {
  const seeded = await withTenantIsolation(companyId, () => seedProduct({
    name: "Camisa", options: [{ name: "Talla", values: ["S", "M"] }],
    variants: [{ attributes: { Talla: "S" }, salePrice: 50, stock: 2 }, { attributes: { Talla: "M" }, salePrice: 55, stock: 4 }],
  }));
  const edited = await edit(seeded.productId, { price: "64.90", name: "Camisa lino" });
  expect(edited.success).toBe(true);
  const [entry] = await audits(seeded.productId);
  expect(entry?.changes).toEqual(expect.arrayContaining([
    { field: "name", before: "Camisa", after: "Camisa lino" },
    { field: "sale_price", before: ["S: PEN 50.00", "M: PEN 55.00"], after: "PEN 64.90" },
  ]));
  const stock = await withTenantIsolation(companyId, async () => await prisma.warehouseStock.findMany({ where: { variant: { productId: seeded.productId } }, orderBy: { quantity: "asc" } }));
  expect(stock.map((row) => Number(row.quantity))).toEqual([2, 4]);
});

test("refuses a price with three decimals and writes nothing", async () => {
  const seeded = await polo();
  const edited = await edit(seeded.productId, { price: "64.999" });
  expect(edited).toMatchObject({ success: false, error: { code: "INVALID_INPUT", issues: [{ reason: "INVALID_PRECISION", amount: "64.999", maxDecimals: 2 }] } });
  expect(await audits(seeded.productId)).toHaveLength(0);
});

test("answers another store's product exactly as an unknown one", async () => {
  const seeded = await polo();
  const other = randomUUID();
  const unknown = await edit(randomUUID(), { name: "x" });
  const foreign = await withTenantIsolation(other, async () => {
    await createTestCompany({ data: { id: other, name: "Otra", country: "PE" } });
    return editProductByAssistant({ productId: seeded.productId, name: "x" }, { ...access, companyId: other as CompanyId }, editProductDependencies(() => other, { importLinks }));
  });
  await withTenantIsolation(other, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: other } }); });
  expect(unknown).toEqual(foreign);
  expect(!unknown.success && unknown.error.code).toBe("PRODUCT_NOT_FOUND");
});
