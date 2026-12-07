import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { parseStorefrontContentChange } from "@core/src/features/catalog/domain/storefront-content";

// The integration project has no image storage: URLs are faked, and the QR of a wallet resolves unless a test removes it.
const unresolved = new Set<string>();
vi.mock("@core/src/shared/images", async (importOriginal) => ({ ...await importOriginal<typeof import("@core/src/shared/images")>(),
  publicImageUrl: vi.fn(async (key: string) => `https://cdn.example/${key}`),
  resolvePublicImages: vi.fn(async (ids: readonly string[]) => ok({ images: ids.filter((id) => !unresolved.has(id)).map((id) => ({ id, url: `https://cdn.example/${id}` })), failures: [] })) }));

const companies: string[] = [];
const qrId = randomUUID();
const bank = { method: "bank_transfer", bank: "BCP", holder: "Ana", accountNumber: "00123", cci: null, imageId: null };
const yape = { method: "digital_wallet", provider: "Yape", holder: "Ana", qr: { status: "verified", imageId: qrId } };

afterEach(() => { unresolved.clear(); vi.restoreAllMocks(); });
afterAll(async () => {
  for (const companyId of companies) await withTenantIsolation(companyId, async () => {
    await prisma.companyStorefrontContent.deleteMany();
    await prisma.companyPaymentSettings.deleteMany();
    await prisma.image.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
});

async function company(settings: readonly unknown[] = []): Promise<Readonly<{ companyId: CompanyId; heroId: string }>> {
  const heroId = randomUUID();
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Content", country: "PE" } });
    await prisma.image.create({ data: { id: heroId, storageKey: "hero.jpg" } });
    await prisma.companyPaymentSettings.create({ data: { companyId, settings: settings as never } });
  });
  return { companyId, heroId };
}

test("reads the payment method names under the company context", async () => {
  const { companyId: withBoth } = await company([yape, bank]);
  expect(await storefrontContent.paymentMethodNames(withBoth)).toEqual([{ kind: "wallet", provider: "Yape" }, { kind: "transfer", bank: "BCP" }]);
  unresolved.add(qrId);
  expect(await storefrontContent.paymentMethodNames(withBoth)).toEqual([{ kind: "transfer", bank: "BCP" }]);
  expect(await storefrontContent.paymentMethodNames((await company([])).companyId)).toBeNull();
});

test("sets, reads and repeats the storefront content without writing twice", async () => {
  const { companyId, heroId } = await company();
  const parsed = parseStorefrontContentChange({ announcement: "Envíos a todo el Perú 🚚", heroImageId: heroId, heroAlt: "Vestidos", homeSections: true, chatPhone: "51987654321" });
  if (!parsed.success) throw new Error("fixture");
  expect(await storefrontContent.read(companyId)).toEqual({ kind: "none" });
  expect(await storefrontContent.set(companyId, parsed.data)).toMatchObject({ success: true, data: { change: "created" } });
  expect(await storefrontContent.set(companyId, parsed.data)).toMatchObject({ success: true, data: { change: "unchanged", changedFields: [] } });
  expect(await storefrontContent.read(companyId)).toEqual({ kind: "loaded", content: {
    announcement: "Envíos a todo el Perú 🚚", hero: { url: "https://cdn.example/hero.jpg", alt: "Vestidos" }, chatPhone: "51987654321", homeSections: true } });
});

test("answers failed and logs read_storefront_content once when the database fails", async () => {
  const { companyId } = await company();
  const error = vi.spyOn(log, "error");
  vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(Object.assign(new Error("db down"), { name: "PrismaClientInitializationError" }));
  const read = await storefrontContent.read(companyId);
  expect(read.kind).toBe("failed");
  expect(error.mock.calls.filter(([fields]) => (fields as { operation?: string }).operation === "read_storefront_content")).toHaveLength(1);
});
