import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import { insertWriteAudit, readWriteAudits } from "@core/src/features/assistants/infrastructure/write-audit-repository";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const suffix = randomUUID();
const userId = `audit-user-${suffix}` as UserId;
const companyA = randomUUID() as CompanyId;
const companyB = randomUUID() as CompanyId;
const fingerprint = "a".repeat(64);
const at = new Date("2026-12-10T12:00:00.000Z");

type Store = { companyId: CompanyId; connectionId: AssistantConnectionId; productId: string };
const stores: Store[] = [];

async function createStore(companyId: CompanyId): Promise<Store> {
  const connectionId = randomUUID() as AssistantConnectionId;
  const productId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Tienda", country: "PE" } });
    await prisma.assistantConnection.create({ data: { id: connectionId, authorizedByUserId: userId, oauthClientId: `audit-${suffix}`, returnKind: "this_device", scopes: ["orders:read"], authorizedAt: at } });
    await seedProduct({ id: productId, name: "Polo", variants: [{ salePrice: 10 }] });
  });
  const store = { companyId, connectionId, productId };
  stores.push(store);
  return store;
}

const entryFor = (store: Store, overrides: Partial<WriteAuditEntry> = {}): WriteAuditEntry => ({
  id: randomUUID(), operation: "edit_product",
  connection: { id: store.connectionId, oauthClientId: `audit-${suffix}` as OAuthClientId, agentName: null, returnTarget: { kind: "this_device" }, authorizedByUserId: userId },
  productId: store.productId, variant: null, changes: [{ field: "name", before: "Polo", after: "Polo básico" }], photoSources: [], at, ...overrides,
});

const auditCount = (companyId: CompanyId) => withTenantIsolation(companyId, async () => await prisma.assistantWriteAudit.count());
const keyCount = (companyId: CompanyId) => withTenantIsolation(companyId, async () => await prisma.assistantCreateKey.count());

beforeAll(async () => {
  await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test` } });
});

afterAll(async () => {
  for (const { companyId } of stores) await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.image.deleteMany({});
    await prisma.assistantConnection.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.user.deleteMany({ where: { id: userId } });
  await systemPrisma.$disconnect();
});

test("isolates audit rows and create keys by company", async () => {
  const a = await createStore(companyA);
  await createStore(companyB);
  const saved = await withTenantIsolation(companyA, () => withinTransaction(async () => {
    const audit = await insertWriteAudit(entryFor(a));
    await prisma.assistantCreateKey.create({ data: { connectionId: a.connectionId, key: "k-1", inputFingerprint: fingerprint, productId: a.productId, createdAt: at } });
    return audit.success ? ok(undefined) : audit;
  }));
  expect(saved.success).toBe(true);
  expect(await auditCount(companyA)).toBe(1);
  expect(await keyCount(companyA)).toBe(1);
  expect(await auditCount(companyB)).toBe(0);
  expect(await keyCount(companyB)).toBe(0);
  expect(await withTenantIsolation(companyB, () => readWriteAudits(a.productId))).toEqual({ success: true, data: [] });
  const read = await withTenantIsolation(companyA, () => readWriteAudits(a.productId));
  expect(read).toMatchObject({ success: true, data: [{ operation: "edit_product", productId: a.productId, changes: [{ field: "name", before: "Polo", after: "Polo básico" }], at }] });
  // A company cannot write a row for the other: the policy's WITH CHECK refuses it.
  await expect(withTenantIsolation(companyB, () => withinTransaction(async () => {
    await prisma.$executeRaw`INSERT INTO "AssistantWriteAudit" ("id", "companyId", "connectionId", "oauthClientId", "returnKind", "authorizedByUserId", "operation", "productId", "changes", "photoSources", "createdAt")
      VALUES (${randomUUID()}::uuid, ${companyA}::uuid, ${a.connectionId}::uuid, 'c', 'this_device', 'u', 'edit_product', ${a.productId}::uuid, '[{"field":"name","before":"a","after":"b"}]'::jsonb, '[]'::jsonb, ${at})`;
    return ok(undefined);
  }))).rejects.toThrow();
});

test("cascades create keys when the connection is deleted and keeps audit rows", async () => {
  const [a] = stores;
  expect(await keyCount(companyA)).toBe(1);
  await withTenantIsolation(companyA, async () => await prisma.assistantConnection.delete({ where: { id: a.connectionId } }));
  expect(await keyCount(companyA)).toBe(0);
  expect(await auditCount(companyA)).toBe(1);
  // The audit also survives its product.
  await withTenantIsolation(companyA, async () => { await deleteSeededProducts(); });
  expect(await auditCount(companyA)).toBe(1);
});

test("cascades create keys when the product is deleted", async () => {
  const [, b] = stores;
  await withTenantIsolation(companyB, async () => {
    await prisma.assistantCreateKey.create({ data: { connectionId: b.connectionId, key: "k-2", inputFingerprint: fingerprint, productId: b.productId, createdAt: at } });
  });
  expect(await keyCount(companyB)).toBe(1);
  await withTenantIsolation(companyB, async () => { await deleteSeededProducts(); });
  expect(await keyCount(companyB)).toBe(0);
});

test("refuses an audit row whose operation and variant fields disagree", async () => {
  const [, b] = stores;
  const insert = (operation: string, variantId: string | null, variantLabel: string | null) => withTenantIsolation(companyB, () => withinTransaction(async () => {
    await prisma.$executeRaw`INSERT INTO "AssistantWriteAudit" ("id", "connectionId", "oauthClientId", "returnKind", "authorizedByUserId", "operation", "productId", "variantId", "variantLabel", "changes", "photoSources", "createdAt")
      VALUES (${randomUUID()}::uuid, ${b.connectionId}::uuid, 'c', 'this_device', 'u', ${operation}, ${randomUUID()}::uuid, ${variantId}::uuid, ${variantLabel}, '[{"field":"name","before":"a","after":"b"}]'::jsonb, '[]'::jsonb, ${at})`;
    return ok(undefined);
  }));
  await expect(insert("edit_variant", null, null)).rejects.toThrow(/AssistantWriteAudit_variant_matches_operation/);
  await expect(insert("edit_product", randomUUID(), "Rojo")).rejects.toThrow(/AssistantWriteAudit_variant_matches_operation/);
  await expect(insert("delete_product", null, null)).rejects.toThrow(/AssistantWriteAudit_operation_valid/);
  await expect(insert("edit_variant", randomUUID(), "Rojo")).resolves.toMatchObject({ success: true });
});

test("refuses an audit row without changes, and a create key with a bad fingerprint or key", async () => {
  const [, b] = stores;
  await expect(withTenantIsolation(companyB, () => withinTransaction(async () => {
    await prisma.$executeRaw`INSERT INTO "AssistantWriteAudit" ("id", "connectionId", "oauthClientId", "returnKind", "authorizedByUserId", "operation", "productId", "changes", "photoSources", "createdAt")
      VALUES (${randomUUID()}::uuid, ${b.connectionId}::uuid, 'c', 'this_device', 'u', 'edit_product', ${randomUUID()}::uuid, '[]'::jsonb, '[]'::jsonb, ${at})`;
    return ok(undefined);
  }))).rejects.toThrow(/AssistantWriteAudit_changes_not_empty/);
  const productId = randomUUID();
  await withTenantIsolation(companyB, async () => { await seedProduct({ id: productId, name: "Taza", variants: [{ salePrice: 10 }] }); });
  const key = (value: string, inputFingerprint: string) => withTenantIsolation(companyB, async () =>
    await prisma.assistantCreateKey.create({ data: { connectionId: b.connectionId, key: value, inputFingerprint, productId, createdAt: at } }));
  await expect(key("ok", "not-a-hash")).rejects.toThrow(/AssistantCreateKey_fingerprint_valid/);
  await expect(key("", fingerprint)).rejects.toThrow(/AssistantCreateKey_key_length/);
  await expect(key("x".repeat(101), fingerprint)).rejects.toThrow(/AssistantCreateKey_key_length/);
});

test("Image.sourceUrl accepts https links and refuses other schemes", async () => {
  const [, b] = stores;
  const create = (sourceUrl: string | null) => withTenantIsolation(companyB, async () =>
    await prisma.image.create({ data: { id: randomUUID(), storageKey: `images/${randomUUID()}`, sourceUrl } }));
  await expect(create("https://cdn.example.test/a.jpg")).resolves.toBeTruthy();
  await expect(create(null)).resolves.toBeTruthy();
  await expect(create("http://cdn.example.test/a.jpg")).rejects.toThrow(/Image_source_url_valid/);
  await expect(create(`https://x.test/${"a".repeat(2048)}`)).rejects.toThrow(/Image_source_url_valid/);
  expect(b.companyId).toBe(companyB);
});

test("reads back a stock change with its warehouse next to rows written without one", async () => {
  const [a] = stores;
  const warehouse = { id: randomUUID(), name: "Surco" };
  const change = { field: "stock" as const, before: 5, after: 12 };
  const saved = await withTenantIsolation(companyA, () => withinTransaction(async () => {
    const first = await insertWriteAudit(entryFor(a!, { changes: [change], at: new Date(at.getTime() + 1000) }));
    if (!first.success) return first;
    const second = await insertWriteAudit(entryFor(a!, { changes: [{ ...change, warehouse }], at: new Date(at.getTime() + 2000) }));
    return second.success ? ok(undefined) : second;
  }));
  expect(saved.success).toBe(true);
  const read = await withTenantIsolation(companyA, () => readWriteAudits(a!.productId));
  expect(read.success ? read.data.slice(-2).map((row) => row.changes) : read).toEqual([[change], [{ ...change, warehouse }]]);
});
