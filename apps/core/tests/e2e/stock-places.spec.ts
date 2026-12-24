import { randomUUID } from "node:crypto";
import type { CompanyId } from "@shared/identity";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { adminSql } from "@core/tests/support/admin-sql";
import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";

const switches = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

test("an almacenero adjusts the stock of the assigned warehouse", async ({ page }) => {
  const adminEmail = `places-admin-${randomUUID()}@example.test`;
  const keeperEmail = `places-keeper-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email: adminEmail, name: "Rosa", companyName: "Kira Store", country: "PE" }) as CompanyId;
  try {
    await switches().setFeature(companyId, branchesFeature, true);
    const signUp = await page.request.post("/api/auth/sign-up/email", { data: { name: "Pedro Ruiz", email: keeperEmail, password: "test-password-123" }, headers: { cookie: "" } });
    expect(signUp.ok()).toBe(true);
    const keeper = await systemPrisma.user.update({ where: { email: keeperEmail }, data: { emailVerified: true, companyId, companyRole: "warehouse_keeper" } });
    const surco = randomUUID();
    await withTenantIsolation(companyId, async () => {
      await prisma.warehouse.create({ data: { id: surco, name: "Surco", nameKey: "surco" } });
      await prisma.warehouseAssignment.create({ data: { userId: keeper.id, warehouseId: surco } });
      await seedProduct({ name: "Polo básico", variants: [{ stock: 8, salePrice: 45 }] });
    });
    expect((await page.request.post("/api/auth/sign-in/email", { data: { email: keeperEmail, password: "test-password-123" } })).ok()).toBe(true);

    await page.goto("/es-PE/products");
    const menu = page.getByRole("complementary");
    await browserExpect(menu.getByRole("link", { name: "Productos" })).toBeVisible();
    await browserExpect(menu.getByRole("link", { name: "Pedidos" })).toHaveCount(0);
    await browserExpect(menu.getByRole("link", { name: "Clientes" })).toHaveCount(0);
    await page.getByRole("link", { name: "Polo básico" }).click();
    await browserExpect(page.getByText("Stock por almacén")).toBeVisible();
    await browserExpect(page.getByText("Precio de compra")).toHaveCount(0);

    await page.getByRole("link", { name: "Ver movimientos" }).click();
    await page.getByRole("link", { name: "Nuevo ajuste" }).first().click();
    // The only warehouse comes chosen, with its own count: the 8 units of Principal are not the almacenero's.
    await browserExpect(page.getByRole("combobox", { name: "Almacén" })).toContainText("Surco");
    await browserExpect(page.getByText("Stock actual 0")).toBeVisible();
    await page.getByLabel("Cantidad para Polo básico").fill("5");
    await browserExpect(page.getByText("0 → 5")).toBeVisible();
    await page.screenshot({ path: "test-results/stock-places-adjustment.png", fullPage: true });
    await page.getByRole("button", { name: "Guardar ajuste" }).click();

    await browserExpect(page).toHaveURL(/\/es-PE\/products\/stock-movements(\?.*)?$/);
    await browserExpect(page.getByRole("row").nth(1)).toContainText("+5");
    await browserExpect(page.getByRole("row").nth(1)).toContainText("Surco");
    await browserExpect(page.getByRole("table")).not.toContainText("Principal");

    await page.goto(`/es-PE/products/stock-movements?warehouseId=${companyId}`);
    await browserExpect(page.getByText("Ya no tienes acceso a este almacén.")).toBeVisible();
  } finally {
    await switches().setFeature(companyId, branchesFeature, false);
    await adminSql(`DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid`, [companyId]);
    await adminSql(`DELETE FROM "StockAdjustment" WHERE "companyId" = $1::uuid`, [companyId]);
    await withTenantIsolation(companyId, async () => {
      await prisma.warehouseAssignment.deleteMany(); await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.product.deleteMany();
    });
    await systemPrisma.user.deleteMany({ where: { email: { in: [adminEmail, keeperEmail] } } });
    await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } }); });
  }
});
