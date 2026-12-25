import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { prisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { productStockLevels } from "@core/src/features/products/product-editing";
import { normalizeCategoryName, type CategoryId } from "@core/src/features/products/domain/category";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { ListVariantsByStockLevelInput } from "@core/src/features/products/application/list-variants-by-stock-level";
import { seedProduct, deleteSeededProducts, createTestCompany, mainWarehouseId } from "@core/src/features/products/infrastructure/product-seed";

async function withCompanies(count: number, work: (ids: string[]) => Promise<void>) {
  const ids = Array.from({ length: count }, () => randomUUID());
  try {
    for (const id of ids) await withTenantIsolation(id, async () => await createTestCompany({ data: { id, name: id, country: "PE" } }));
    await work(ids);
  } finally {
    for (const id of ids) await withTenantIsolation(id, async () => {
      await prisma.productCategoryAssignment.deleteMany();
      await prisma.productCategory.deleteMany();
      await deleteSeededProducts();
      await prisma.branch.deleteMany();
      await prisma.warehouse.deleteMany();
      await prisma.company.deleteMany({ where: { id } });
    });
  }
}

const sized = (stocks: Readonly<Record<string, number>>) => Object.entries(stocks).map(([size, stock]) => ({ attributes: { Talla: size }, sku: null, stock }));

const counted = async () => productStockLevels.count([await mainWarehouseId()]);

async function listed(input: ListVariantsByStockLevelInput) {
  const result = await productStockLevels.list(input, [await mainWarehouseId()]);
  if (!result.success) throw new Error(result.error.message);
  return result.data;
}
const names = async (input: ListVariantsByStockLevelInput) => (await listed(input)).items.map((item) => [item.productName, ...item.values].join(" "));

test("a product with S 0, M 2, L 10 and a deactivated XL 0 gives S as sold out and M as low, in the list and in the counters", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    const product = await seedProduct({ name: "Polo", currency: "PEN", variants: [...sized({ S: 0, M: 2, L: 10 }),
      { attributes: { Talla: "XL" }, stock: 0, status: "inactive" as const }].map((variant) => ({ salePrice: 25, purchasePrice: 9, ...variant })) });
    const soldOut = await listed({ level: "sold_out" });
    expect(soldOut).toEqual({ page: 1, pageSize: 20, total: 1, items: [{ id: product.variantIds[0], productId: product.productId, productName: "Polo", hidden: false,
      values: ["S"], categories: [], sku: null, salePrice: { amount: 25, currency: "PEN" }, stock: 0 }] });
    expect(await names({ level: "low" })).toEqual(["Polo M"]);
    expect(await counted()).toEqual({ success: true, data: { soldOut: 1, low: 1 } });
  }));
});

test("3 units is low and 4 is not", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    await seedProduct({ name: "Polo", variants: sized({ S: 3, M: 4, L: 1 }) });
    expect(await names({ level: "low" })).toEqual(["Polo S", "Polo L"]);
    expect(await counted()).toEqual({ success: true, data: { soldOut: 0, low: 2 } });
  }));
});

test("variants of a hidden product count and are listed", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    await seedProduct({ name: "Oculto", hidden: true, variants: [{ stock: 0 }] });
    expect((await listed({ level: "sold_out" })).items).toMatchObject([{ productName: "Oculto", hidden: true, values: [] }]);
    expect(await counted()).toEqual({ success: true, data: { soldOut: 1, low: 0 } });
  }));
});

test("the level is that of the total over the warehouses of the scope, one row per variant", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    const second = await prisma.warehouse.create({ data: { id: randomUUID(), name: "Surco", nameKey: "surco" } });
    const { variantIds } = await seedProduct({ name: "Polo", variants: sized({ S: 0, M: 2, L: 2 }) });
    // S has no row in the second warehouse; M 2+0 stays low; L 2+2 is neither.
    await prisma.warehouseStock.create({ data: { warehouseId: second.id, variantId: variantIds[1]!, quantity: 0 } });
    await prisma.warehouseStock.create({ data: { warehouseId: second.id, variantId: variantIds[2]!, quantity: 2 } });
    const scope = [await mainWarehouseId(), second.id as WarehouseId];
    expect(await productStockLevels.count(scope)).toEqual({ success: true, data: { soldOut: 1, low: 1 } });
    const low = await productStockLevels.list({ level: "low" }, scope);
    expect(low).toMatchObject({ success: true, data: { total: 1, items: [{ values: ["M"], stock: 2 }] } });
    expect(await counted()).toEqual({ success: true, data: { soldOut: 1, low: 2 } });
    await prisma.warehouseStock.deleteMany({ where: { warehouseId: second.id } });
  }));
});

test("search matches the product name or the variant's own SKU, and category and level narrow it", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    const categoryId = randomUUID() as CategoryId;
    await prisma.productCategory.create({ data: { id: categoryId, name: "Polos", normalizedName: normalizeCategoryName("Polos") } });
    const polo = await seedProduct({ name: "Polo básico", variants: [{ attributes: { Talla: "S" }, sku: "ROJO-S", stock: 0 }, { attributes: { Talla: "M" }, sku: "AZUL-M", stock: 0 }] });
    await seedProduct({ name: "Casaca", variants: [{ sku: "CAS_1", stock: 0 }] });
    await seedProduct({ name: "Gorra", variants: [{ sku: "CASX1", stock: 2 }] });
    await prisma.productCategoryAssignment.create({ data: { productId: polo.productId, categoryId, position: 0 } });

    expect(await names({ level: "sold_out", search: "básico" })).toEqual(["Polo básico S", "Polo básico M"]);
    expect(await names({ level: "sold_out", search: "azul" })).toEqual(["Polo básico M"]);
    expect(await names({ level: "sold_out", search: "cas_" })).toEqual(["Casaca"]);
    expect(await names({ level: "low", search: "cas" })).toEqual(["Gorra"]);
    expect((await listed({ level: "sold_out", search: "%" })).total).toBe(0);
    expect(await listed({ level: "sold_out", categoryId })).toMatchObject({ total: 2, items: [{ categories: ["Polos"] }, { categories: ["Polos"] }] });
    expect((await listed({ level: "sold_out", categoryId, search: "casaca" })).total).toBe(0);
    expect((await listed({ level: "low", categoryId })).total).toBe(0);
  }));
});

test("pages follow the newest product and the saved variant order without repeating or missing a variant", async () => {
  await withCompanies(1, ([company]) => withTenantIsolation(company, async () => {
    const options = [{ name: "Talla", values: ["S", "M", "L"] }, { name: "Color", values: ["Rojo", "Azul"] }];
    // Created in an order that is neither the saved one nor the alphabetical one.
    const variants = [["L", "Azul"], ["M", "Rojo"], ["S", "Azul"], ["L", "Rojo"], ["S", "Rojo"], ["M", "Azul"]]
      .map(([Talla, Color]) => ({ attributes: { Talla, Color }, stock: 0 }));
    await seedProduct({ name: "Antiguo", options, variants, createdAt: new Date("2026-01-01T00:00:00Z") });
    await seedProduct({ name: "Nuevo", variants: [{ stock: 0 }], createdAt: new Date("2026-02-01T00:00:00Z") });
    const all: string[] = [];
    for (let page = 1; page <= 4; page++) {
      const result = await listed({ level: "sold_out", page, pageSize: 2 });
      expect(result.total).toBe(7);
      all.push(...result.items.map((item) => [item.productName, ...item.values].join(" ")));
    }
    expect(all).toEqual(["Nuevo", "Antiguo S Rojo", "Antiguo S Azul", "Antiguo M Rojo", "Antiguo M Azul", "Antiguo L Rojo", "Antiguo L Azul"]);
  }));
});

test("another company's variants are neither listed nor counted", async () => {
  await withCompanies(2, async ([own, other]) => {
    await withTenantIsolation(own, () => seedProduct({ name: "Propio", variants: [{ stock: 0 }] }));
    await withTenantIsolation(other, () => seedProduct({ name: "Ajeno", variants: sized({ S: 0, M: 1 }) }));
    await withTenantIsolation(own, async () => {
      expect(await names({ level: "sold_out" })).toEqual(["Propio"]);
      expect((await listed({ level: "low" })).total).toBe(0);
      expect(await counted()).toEqual({ success: true, data: { soldOut: 1, low: 0 } });
    });
  });
});
