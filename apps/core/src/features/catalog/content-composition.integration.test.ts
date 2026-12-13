import { randomUUID } from "node:crypto";
import { afterAll, afterEach, expect, test, vi } from "vitest";
import { ok } from "@shared/functional";
import type { CompanyId } from "@shared/identity";
import { log } from "@core/src/shared/infrastructure/logger";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { parseStorefrontContentChange } from "@core/src/features/catalog/domain/storefront-content";
import { seedCashMethod, seedTransferMethod, seedWalletMethod } from "@core/tests/support/payment-method-seed";

// The integration project has no image storage: URLs are faked, and the QR of a wallet resolves unless a test removes it.
const unresolved = new Set<string>();
vi.mock("@core/src/shared/images", async (importOriginal) => ({ ...await importOriginal<typeof import("@core/src/shared/images")>(),
  publicImageUrl: vi.fn(async (key: string) => `https://cdn.example/${key}`),
  resolvePublicImages: vi.fn(async (ids: readonly string[]) => ok({ images: ids.filter((id) => !unresolved.has(id)).map((id) => ({ id, url: `https://cdn.example/${id}` })), failures: [] })) }));

const companies: string[] = [];
const qrId = randomUUID();

afterEach(() => { unresolved.clear(); vi.restoreAllMocks(); });
afterAll(async () => {
  for (const companyId of companies) await withTenantIsolation(companyId, async () => {
    await prisma.companyStorefrontContent.deleteMany();
    await prisma.companyPaymentMethod.deleteMany();
    await prisma.image.deleteMany();
    await prisma.company.delete({ where: { id: companyId } });
  });
});

async function company(seed: () => Promise<void> = async () => {}): Promise<Readonly<{ companyId: CompanyId; heroId: string }>> {
  const heroId = randomUUID();
  const companyId = randomUUID() as CompanyId;
  companies.push(companyId);
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Content", country: "PE" } });
    await prisma.image.create({ data: { id: heroId, storageKey: "hero.jpg" } });
    await seed();
  });
  return { companyId, heroId };
}

test("reads every offered payment method name in list order under the company context", async () => {
  const { companyId: withMethods } = await company(async () => {
    await prisma.image.create({ data: { id: qrId, storageKey: "qr.png" } });
    await seedWalletMethod("Yape Rosa", { position: 0, imageId: qrId });
    await seedCashMethod("Efectivo", { position: 1 });
    await seedTransferMethod("BCP", { position: 2 });
    await seedTransferMethod("Interbank", { position: 3, visibleToBuyers: false });
    await seedTransferMethod("Scotiabank", { position: 4 });
  });
  expect(await storefrontContent.paymentMethodNames(withMethods)).toEqual(["Yape Rosa", "BCP", "Scotiabank"]);
  unresolved.add(qrId);
  expect(await storefrontContent.paymentMethodNames(withMethods)).toEqual(["BCP", "Scotiabank"]);
  expect(await storefrontContent.paymentMethodNames((await company()).companyId)).toBeNull();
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
