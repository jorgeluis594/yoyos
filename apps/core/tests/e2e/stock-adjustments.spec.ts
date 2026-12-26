import { randomUUID } from "node:crypto";
import { browserExpect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { adminSql } from "@core/tests/support/admin-sql";

test("a seller adds units to two variants and sees them on top of Movimientos de stock", async ({ page }) => {
  const email = `stock-adjustments-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Rosa Quispe", companyName: "Empresa Ajustes", country: "PE" });
  try {
    await withTenantIsolation(companyId, () => seedProduct({ name: "Polo básico", options: [{ name: "Talla", values: ["M", "L"] }, { name: "Color", values: ["Azul"] }],
      variants: [{ attributes: { Talla: "M", Color: "Azul" }, stock: 8, salePrice: 45 }, { attributes: { Talla: "L", Color: "Azul" }, stock: 3, salePrice: 45 }] }));

    await page.goto("/es-PE/products");
    await page.getByRole("link", { name: "Movimientos de stock" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/stock-movements$/);
    await page.getByRole("link", { name: "Nuevo ajuste" }).first().click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/stock-movements\/new$/);
    await browserExpect(page.getByRole("button", { name: "Guardar ajuste" })).toBeDisabled();

    for (const label of ["M / Azul", "L / Azul"]) {
      await page.getByRole("combobox", { name: "Agregar variante" }).fill("polo");
      await page.getByRole("option", { name: new RegExp(label) }).click();
    }
    await page.getByLabel("Cantidad para M / Azul").fill("12");
    await page.getByLabel("Cantidad para L / Azul").fill("6");
    await browserExpect(page.getByText("8 → 20")).toBeVisible();
    await browserExpect(page.getByText("3 → 9")).toBeVisible();
    await page.getByRole("textbox", { name: "Nota" }).fill("Llegó pedido del proveedor");
    await page.getByRole("button", { name: "Guardar ajuste" }).click();

    await browserExpect(page).toHaveURL(/\/es-PE\/products\/stock-movements$/);
    await browserExpect(page.locator("[data-slot=toast-message]", { hasText: "Ajuste guardado: 2 variantes actualizadas." })).toBeVisible();
    const rows = page.getByRole("row");
    await browserExpect(rows.nth(1)).toContainText("+6");
    await browserExpect(rows.nth(1)).toContainText("Polo básico · L / Azul");
    await browserExpect(rows.nth(1)).toContainText("Rosa Quispe");
    await browserExpect(rows.nth(2)).toContainText("+12");
    await browserExpect(rows.nth(2)).toContainText("20");
    await browserExpect(rows.nth(2)).toContainText("Llegó pedido del proveedor");

    // The filter lives in the address and survives a reload; «Quitar filtros» clears it.
    await page.goto("/es-PE/products/stock-movements?kind=adjustment");
    await browserExpect(page.getByRole("combobox", { name: "Tipo" })).toContainText("Ajustes");
    await page.getByRole("link", { name: "Quitar filtros" }).first().click();
    await browserExpect(page).toHaveURL(/\/es-PE\/products\/stock-movements$/);
  } finally {
    await adminSql(`DELETE FROM "StockMovement" WHERE "companyId" = $1::uuid`, [companyId]);
    await adminSql(`DELETE FROM "StockAdjustment" WHERE "companyId" = $1::uuid`, [companyId]);
    await withTenantIsolation(companyId, async () => {
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
