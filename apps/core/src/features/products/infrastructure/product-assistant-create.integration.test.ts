import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import { err } from "@shared/functional";
import { prisma, systemPrisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { productAssistantCreate } from "@core/src/features/products/product-assistant-create";
import { deleteSeededProducts } from "@core/src/features/products/infrastructure/product-seed";
import type { ImageId } from "@core/src/features/products/domain/product";
import type { AssistantCreateInput } from "@core/src/features/products/application/create-for-assistant";
import { createTestCompanyWithSeller, deleteTestSeller, testSeller } from "@core/tests/support/test-seller";

const companyId = randomUUID();
const categoryId = randomUUID();
const images = [randomUUID(), randomUUID(), randomUUID()] as ImageId[];

beforeAll(async () => {
  expect(process.env.DATABASE_URL, "run sh scripts/run-tests.sh integration").toBeTruthy();
  await withTenantIsolation(companyId, async () => {
    await createTestCompanyWithSeller({ data: { id: companyId, name: companyId, country: "PE" } });
    await prisma.productCategory.create({ data: { id: categoryId, name: "Blusas", normalizedName: "blusas" } });
    for (const id of images) await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
  });
});

afterAll(async () => {
  await withTenantIsolation(companyId, async () => {
    await deleteSeededProducts();
    await prisma.productCategoryAssignment.deleteMany({});
    await prisma.productCategory.deleteMany({});
    await prisma.productPhoto.deleteMany({});
    await prisma.image.deleteMany({});
    await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
    await deleteTestSeller();
    await prisma.company.deleteMany({ where: { id: companyId } });
  });
  await systemPrisma.$disconnect();
});

const blusa = (): AssistantCreateInput => ({
  name: "Blusa lino", description: "Fresca", hidden: false, currency: "PEN", categoryNames: ["blusas"], photoIds: images,
  options: [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }],
  variants: [["S", "Rojo"], ["M", "Rojo"], ["L", "Rojo"], ["S", "Azul"], ["M", "Azul"], ["L", "Azul"]].map((values, index) => ({ values, price: "59.90", stock: index, sku: `BL-${index}` })),
});

test("creates a product with variants, categories and photos inside the caller's transaction", async () => {
  await withTenantIsolation(companyId, async () => {
    const result = await withinTransaction(() => productAssistantCreate.create(blusa(), testSeller()));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.categories).toEqual(["Blusas"]);
    const stored = await prisma.product.findUnique({ where: { id: result.data.product.id }, include: { variants: true, photos: true } });
    expect(stored?.variants).toHaveLength(6);
    expect(result.data.product.photoIds).toEqual(images);
    expect(stored?.photos.map((photo) => photo.imageId).sort()).toEqual([...images].sort());
    expect(await prisma.productCategoryAssignment.count({ where: { productId: result.data.product.id } })).toBe(1);
  });
});

test("rolls back the product when the caller's transaction fails after the create", async () => {
  await withTenantIsolation(companyId, async () => {
    const before = await prisma.product.count();
    const input = { ...blusa(), name: "Blusa fallida", variants: blusa().variants.map((variant, index) => ({ ...variant, sku: `RB-${index}` })) };
    const outcome = await withinTransaction(async () => {
      const created = await productAssistantCreate.create(input, testSeller());
      expect(created.success).toBe(true);
      return err({ code: "AUDIT_FAILED", message: "audit failed" });
    });
    expect(outcome.success).toBe(false);
    expect(await prisma.product.count()).toBe(before);
  });
});

test("finds a twin created a moment ago and none before the cutoff", async () => {
  await withTenantIsolation(companyId, async () => {
    const request = { name: "BLUSA LINO", options: [{ name: "talla", values: ["l", "m", "s"] }, { name: "color", values: ["rojo", "azul"] }] };
    const recent = await productAssistantCreate.findRecentTwin(request, new Date(Date.now() - 60_000));
    expect(recent).toMatchObject({ success: true, data: { productId: expect.any(String) } });
    const future = await productAssistantCreate.findRecentTwin(request, new Date(Date.now() + 60_000));
    expect(future).toEqual({ success: true, data: null });
  });
});
