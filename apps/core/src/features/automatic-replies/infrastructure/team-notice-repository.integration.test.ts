import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { recordTeamNotice } from "@core/src/features/automatic-replies/infrastructure/team-notice-repository";
import type { SaleDocumentId, TeamNotice } from "@core/src/features/orders/domain/team-notice";

async function fixture() {
  const companyId = randomUUID() as CompanyId;
  await withTenantIsolation(companyId, async () => { await prisma.company.create({ data: { id: companyId, name: "Notices", country: "PE" } }); });
  return { companyId, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      await prisma.teamNotice.deleteMany();
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}

const notice = (dedupeKey: string): TeamNotice => ({ kind: "document_to_send", data: { saleDocumentId: randomUUID() as SaleDocumentId }, dedupeKey, orderId: null, messageId: null });
const companiesWithWork = (minutesAhead: number) => systemPrisma.$queryRaw<{ companyId: string }[]>`SELECT * FROM automatic_replies_companies_with_due_turns(now() + make_interval(mins => ${minutesAhead}::int)) AS due("companyId")`;

test("the same notice is recorded once", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      expect(await recordTeamNotice(notice("send:1"))).toMatchObject({ success: true, data: expect.any(String) });
      expect(await recordTeamNotice(notice("send:1"))).toEqual(ok(null));
      expect(await prisma.teamNotice.count()).toBe(1);
    });
  } finally { await f.cleanup(); }
});

test("the notices of a document are stored with their data, and other data is rejected", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      const saleDocumentId = randomUUID() as SaleDocumentId;
      const notices: readonly TeamNotice[] = [
        { kind: "document_not_issued", data: { kind: "consumer", reason: "buyer_document_missing" }, dedupeKey: "a", orderId: null, messageId: null },
        { kind: "document_rejected", data: { saleDocumentId }, dedupeKey: "b", orderId: null, messageId: null },
        { kind: "document_to_send", data: { saleDocumentId }, dedupeKey: "c", orderId: null, messageId: null },
      ];
      for (const value of notices) expect(await recordTeamNotice(value)).toMatchObject({ success: true, data: expect.any(String) });
      expect(await prisma.teamNotice.findMany({ select: { kind: true, data: true }, orderBy: { dedupeKey: "asc" } }))
        .toEqual(notices.map(({ kind, data }) => ({ kind, data })));
      const invalid = { ...notices[0], data: { kind: "consumer", reason: "other" }, dedupeKey: "d" } as unknown as TeamNotice;
      expect(await recordTeamNotice(invalid)).toMatchObject({ success: false, error: { code: "INVALID_STORED_DATA" } });
    });
  } finally { await f.cleanup(); }
});

test("with company A's context, notices of B are not visible", async () => {
  const one = await fixture();
  const other = await fixture();
  try {
    await withTenantIsolation(other.companyId, async () => { await recordTeamNotice(notice("send:1")); });
    await withTenantIsolation(one.companyId, async () => {
      expect(await prisma.teamNotice.count()).toBe(0);
      expect((await prisma.teamNotice.updateMany({ data: { sentAt: new Date() } })).count).toBe(0);
      expect((await prisma.teamNotice.deleteMany()).count).toBe(0);
      await expect(prisma.teamNotice.create({ data: { companyId: other.companyId, id: randomUUID(), kind: "document_to_send", data: {}, dedupeKey: "x" } })).rejects.toThrow();
      // The same key of another business is its own notice.
      expect(await recordTeamNotice(notice("send:1"))).toMatchObject({ success: true, data: expect.any(String) });
    });
  } finally { await one.cleanup(); await other.cleanup(); }
});

test("a company with an unsent notice is listed for the minute job", async () => {
  const f = await fixture();
  try {
    await withTenantIsolation(f.companyId, async () => {
      await recordTeamNotice(notice("send:1"));
      expect(await companiesWithWork(0)).not.toContainEqual({ companyId: f.companyId });
      expect(await companiesWithWork(2)).toContainEqual({ companyId: f.companyId });
      await prisma.teamNotice.updateMany({ data: { sentAt: new Date() } });
      expect(await companiesWithWork(2)).not.toContainEqual({ companyId: f.companyId });
    });
  } finally { await f.cleanup(); }
});
