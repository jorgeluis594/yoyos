import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId, UserId } from "@shared/identity";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { socialAccounts } from "@core/src/features/social-publications/composition";
import * as repository from "@core/src/features/social-publications/infrastructure/social-account-connection-repository";
import type { NewSocialAccountConnection } from "@core/src/features/social-publications/application/complete-social-account-connection";
import type { SealedAccess, SocialAccountConnectionId } from "@core/src/features/social-publications/domain/social-account-connection";

const companies: CompanyId[] = [];
beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); });
afterEach(async () => {
  vi.restoreAllMocks();
  for (const companyId of companies.splice(0)) await withTenantIsolation(companyId, async () => {
    await prisma.socialAccountConnection.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
});

async function company() {
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Connections", country: "PE" } }); });
  return { companyId, access: { companyId, userId: randomUUID() as UserId } };
}

const sealed = (text: string) => new Uint8Array(Buffer.from(text)) as SealedAccess;
const connection = (overrides: Partial<NewSocialAccountConnection> = {}): NewSocialAccountConnection => ({
  id: randomUUID() as SocialAccountConnectionId, channel: "tiktok", accountId: "open-1", displayName: "Kira Store", access: sealed("sealed-one"), connectedByUserId: "user-1", connectedAt: new Date("2026-12-04T15:00:00Z"), ...overrides,
});
const save = (companyId: CompanyId, value: NewSocialAccountConnection) => withTenantIsolation(companyId, () => repository.saveConnection(value));

test("connecting twice from two tabs leaves one connection with the last grant", async () => {
  const { companyId } = await company();
  const first = connection({ displayName: "First tab", access: sealed("sealed-first") });
  const second = connection({ displayName: "Second tab", access: sealed("sealed-second") });
  const results = await Promise.all([save(companyId, first), save(companyId, second)]);
  expect(results.every((result) => result.success)).toBe(true);
  await withTenantIsolation(companyId, async () => {
    const rows = await prisma.socialAccountConnection.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("connected");
    expect([first.id, second.id]).toContain(rows[0].id);
    expect(rows[0].displayName).toBe(rows[0].id === first.id ? "First tab" : "Second tab");
    expect(Buffer.from(rows[0].access!).toString()).toBe(rows[0].id === first.id ? "sealed-first" : "sealed-second");
  });
});

test("reconnecting replaces the row with a new id, a connected status and a fresh import state", async () => {
  const { companyId } = await company();
  const old = connection();
  await save(companyId, old);
  await withTenantIsolation(companyId, async () => { await prisma.socialAccountConnection.update({ where: { id: old.id }, data: { status: "reconnect", access: null, firstImportCompletedAt: new Date(), lastImportSucceededAt: new Date(), lastImportFailedAt: new Date() } }); });
  const fresh = connection({ displayName: "Other account" });
  await save(companyId, fresh);
  await withTenantIsolation(companyId, async () => {
    expect(await prisma.socialAccountConnection.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await prisma.socialAccountConnection.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({ status: "connected", displayName: "Other account", firstImportCompletedAt: null, lastImportSucceededAt: null, lastImportFailedAt: null });
  });
});

test("the screen read never selects the sealed access", async () => {
  const { companyId, access } = await company();
  await save(companyId, connection());
  expect(await socialAccounts.read({ channel: "tiktok" }, access)).toEqual(ok({ kind: "connected", displayName: "Kira Store", import: { kind: "first_running" } }));
  // The parser is strict: a row that carried the access column would be invalid stored data, so the view is built from the explicit columns only.
  const view = await withTenantIsolation(companyId, () => repository.findConnectionView("tiktok"));
  expect(view.success && view.data && Object.keys(view.data).sort()).toEqual(["channel", "displayName", "firstImportCompletedAt", "id", "lastImportFailedAt", "lastImportSucceededAt", "status"]);
});

test("disconnecting deletes only the company's own connection and reports nothing connected the second time", async () => {
  const mine = await company();
  const other = await company();
  const own = connection();
  await save(mine.companyId, own);
  await save(other.companyId, connection());
  expect(await socialAccounts.disconnect({ channel: "tiktok" }, mine.access)).toEqual(ok({ disconnected: true }));
  expect(await socialAccounts.disconnect({ channel: "tiktok" }, mine.access)).toEqual(ok({ disconnected: false }));
  await withTenantIsolation(other.companyId, async () => expect(await prisma.socialAccountConnection.count()).toBe(1));
});

test("a connection is not visible from another company", async () => {
  const mine = await company();
  const other = await company();
  await save(mine.companyId, connection());
  expect(await socialAccounts.read({ channel: "tiktok" }, other.access)).toEqual(ok({ kind: "not_connected" }));
});
