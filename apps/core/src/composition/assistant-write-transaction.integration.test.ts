import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { log } from "@core/src/shared/infrastructure/logger";
import { err, ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { AssistantConnectionId, OAuthClientId } from "@core/src/features/assistants/domain/assistant-connection";
import type { WriteAuditEntry } from "@core/src/features/assistants/domain/write-audit";
import { assistantWriteTransaction, lockCreate, recordWrite } from "@core/src/composition/assistant-write-transaction";
import { deleteSeededProducts, seedProduct, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const suffix = randomUUID();
const userId = `write-tx-user-${suffix}` as UserId;
const companyId = randomUUID() as CompanyId;
const connectionId = randomUUID() as AssistantConnectionId;
const productId = randomUUID();
const at = new Date("2026-12-10T12:00:00.000Z");

const entry = (): WriteAuditEntry => ({
  id: randomUUID(), operation: "edit_product",
  connection: { id: connectionId, oauthClientId: `tx-${suffix}` as OAuthClientId, agentName: null, returnTarget: { kind: "this_device" }, authorizedByUserId: userId },
  productId, variant: null, changes: [{ field: "name", before: "Polo", after: "Polo básico" }], photoSources: [], at,
});
const context = { connectionId, tool: "crear_producto" };
const auditCount = () => withTenantIsolation(companyId, async () => await prisma.assistantWriteAudit.count());

beforeAll(async () => {
  await systemPrisma.user.create({ data: { id: userId, name: userId, email: `${userId}@example.test` } });
  await withTenantIsolation(companyId, async () => {
    await createTestCompany({ data: { id: companyId, name: "Tienda", country: "PE" } });
    await prisma.assistantConnection.create({ data: { id: connectionId, authorizedByUserId: userId, oauthClientId: `tx-${suffix}`, returnKind: "this_device", scopes: ["orders:read"], authorizedAt: at } });
    await seedProduct({ id: productId, name: "Polo", variants: [{ salePrice: 10 }] });
  });
});

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.assistantConnection.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.user.deleteMany({ where: { id: userId } });
  await systemPrisma.$disconnect();
});

test("records the audit row in the write transaction and commits it with the write", async () => {
  const before = await auditCount();
  const result = await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    const recorded = await recordWrite(entry());
    return recorded.success ? ok("done") : recorded;
  }, context));
  expect(result).toEqual({ success: true, data: "done" });
  expect(await auditCount()).toBe(before + 1);
});

test("rolls back the audit row and returns a business refusal unchanged", async () => {
  const before = await auditCount();
  const refusal = { code: "INVALID_INPUT", message: "no" };
  const result = await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    await recordWrite(entry());
    return err(refusal);
  }, context));
  expect(result).toEqual({ success: false, error: refusal });
  expect(await auditCount()).toBe(before);
});

test("answers PERSISTENCE_UNAVAILABLE and rolls back when the work throws", async () => {
  const before = await auditCount();
  const result = await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    await recordWrite(entry());
    throw new Error("boom");
  }, context));
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(await auditCount()).toBe(before);
});

test("logs a failed transaction once with the store, connection and tool", async () => {
  const error = vi.spyOn(log, "error");
  await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => { throw new Error("boom"); }, context));
  const failed = error.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter((fields) => fields.event === "assistant_product_write_failed");
  expect(failed).toHaveLength(1);
  expect(failed[0]).toMatchObject({ companyId, connectionId, tool: "crear_producto", stage: "transaction" });
  error.mockRestore();
});

test("refuses an audit entry without changes as a failed write", async () => {
  const result = await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => recordWrite({ ...entry(), changes: [] }), context));
  expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
});

test("makes a concurrent create with the same key and name wait, and gives up at the lock timeout", async () => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let locked: () => void = () => undefined;
  const firstHasLock = new Promise<void>((resolve) => { locked = resolve; });
  const first = withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    await lockCreate(connectionId, { key: "k1", name: "Blusa lino" });
    locked();
    await held;
    return ok("first");
  }, context));
  await firstHasLock;
  const startedAt = Date.now();
  const second = await withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    await lockCreate(connectionId, { key: null, name: "BLUSA LINO" });
    return ok("second");
  }, context));
  expect(second).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  expect(Date.now() - startedAt).toBeGreaterThanOrEqual(900);
  release();
  expect(await first).toEqual({ success: true, data: "first" });
});

test("lets creates of different products of one connection run in parallel", async () => {
  const results = await Promise.all(["Polo rojo", "Casaca azul"].map((name) => withTenantIsolation(companyId, () => assistantWriteTransaction(companyId, async () => {
    await lockCreate(connectionId, { key: null, name });
    await new Promise((resolve) => setTimeout(resolve, 300));
    return ok(name);
  }, context))));
  expect(results.map((result) => result.success)).toEqual([true, true]);
});

test("refuses to lock outside a transaction", async () => {
  await expect(withTenantIsolation(companyId, () => lockCreate(connectionId, { key: null, name: "x" }))).rejects.toThrow("active transaction");
});
