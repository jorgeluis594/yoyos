import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { findVariantImages } from "@core/src/features/products/infrastructure/variant-photo-repository";
import type { VariantId } from "@core/src/features/products/domain/product";
import { seedProduct, deleteSeededProducts, createTestCompany } from "@core/src/features/products/infrastructure/product-seed";

const when = new Date("2026-01-01T00:00:00.000Z");

async function addProduct(name: string, imageId: string | null) {
  const id = randomUUID();
  const variantId = randomUUID();
  await seedProduct({ id, name, photoIds: imageId ? [imageId] : [], createdAt: when, updatedAt: when, variants: [{ id: variantId, salePrice: 10 }] });
  return variantId as VariantId;
}

async function addImage() {
  const id = randomUUID();
  await prisma.image.create({ data: { id, storageKey: `images/${id}` } });
  return id;
}

test("returns the product image of each variant", async () => {
  const company = randomUUID();
  try {
    await withTenantIsolation(company, async () => await createTestCompany({ data: { id: company, name: company, country: "PE" } }));
    const { withPhoto, withoutPhoto, imageId } = await withTenantIsolation(company, async () => {
      const imageId = await addImage();
      return { imageId, withPhoto: await addProduct("Polo básico", imageId),
        withoutPhoto: await addProduct("Taza blanca", null) };
    });
    const result = await withTenantIsolation(company, () => findVariantImages([withPhoto, withoutPhoto]));
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect([...result.data].sort((a, b) => a.variantId.localeCompare(b.variantId))).toEqual([
      { variantId: withPhoto, imageId }, { variantId: withoutPhoto, imageId: null }
    ].sort((a, b) => a.variantId.localeCompare(b.variantId)));
  } finally {
    await withTenantIsolation(company, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany({});
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: company } });
    });
  }
});

test("returns the new image after the product image is replaced", async () => {
  const company = randomUUID();
  try {
    await withTenantIsolation(company, async () => await createTestCompany({ data: { id: company, name: company, country: "PE" } }));
    const { variant, productId, replacement } = await withTenantIsolation(company, async () => {
      const variant = await addProduct("Polo básico", await addImage());
      const { productId } = await prisma.productVariant.findUniqueOrThrow({ where: { id: variant }, select: { productId: true } });
      return { variant, productId, replacement: await addImage() };
    });
    await withTenantIsolation(company, async () => { await prisma.productPhoto.deleteMany({ where: { productId } }); await prisma.productPhoto.create({ data: { productId, imageId: replacement, position: 0 } }); });
    expect(await withTenantIsolation(company, () => findVariantImages([variant]))).toEqual({ success: true, data: [{ variantId: variant, imageId: replacement }] });
  } finally {
    await withTenantIsolation(company, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany({});
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: company } });
    });
  }
});

test("does not return variants of another company", async () => {
  const [mine, other] = [randomUUID(), randomUUID()];
  try {
    for (const id of [mine, other]) await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
    const foreign = await withTenantIsolation(other, async () => addProduct("Foreign", await addImage()));
    const result = await withTenantIsolation(mine, () => findVariantImages([foreign]));
    expect(result).toEqual({ success: true, data: [] });
  } finally {
    for (const id of [mine, other]) await withTenantIsolation(id, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany({});
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id } });
    });
  }
});

test("returns the variant's chosen photo, else the product primary, whatever the status", async () => {
  const company = randomUUID();
  try {
    await withTenantIsolation(company, async () => await createTestCompany({ data: { id: company, name: company, country: "PE" } }));
    const { chosen, inactiveChosen, plain, first, second } = await withTenantIsolation(company, async () => {
      const [first, second] = [await addImage(), await addImage()];
      const seeded = await seedProduct({ photoIds: [first, second], variants: [{ attributes: { Color: "Rojo" }, photoId: second }, { attributes: { Color: "Negro" }, photoId: second, status: "inactive" }, { attributes: { Color: "Azul" } }] });
      const [chosen, inactiveChosen, plain] = seeded.variantIds as VariantId[];
      return { chosen, inactiveChosen, plain, first, second };
    });
    const result = await withTenantIsolation(company, () => findVariantImages([chosen, inactiveChosen, plain]));
    expect(result.success && [...result.data].sort((a, b) => a.variantId.localeCompare(b.variantId))).toEqual([
      { variantId: chosen, imageId: second }, { variantId: inactiveChosen, imageId: second }, { variantId: plain, imageId: first },
    ].sort((a, b) => a.variantId.localeCompare(b.variantId)));
  } finally {
    await withTenantIsolation(company, async () => {
      await deleteSeededProducts();
      await prisma.image.deleteMany({});
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany();
      await prisma.company.delete({ where: { id: company } });
    });
  }
});
