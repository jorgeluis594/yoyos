import type { CompanyId } from "@shared/identity";
import { branchesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { browserExpect, chooseOption, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const switches = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

test("an administrator creates a warehouse and a branch and assigns a seller", async ({ page }) => {
  const adminEmail = `branches-admin-${crypto.randomUUID()}@example.test`;
  const sellerEmail = `branches-seller-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email: adminEmail, name: "Rosa", companyName: "Kira Store", country: "PE" });
    await switches().setFeature(companyId as CompanyId, branchesFeature, true);
    const seller = await page.request.post("/api/auth/sign-up/email", { data: { name: "Luis Soto", email: sellerEmail, password: "test-password-123" }, headers: { cookie: "" } });
    expect(seller.ok()).toBe(true);
    await systemPrisma.user.update({ where: { email: sellerEmail }, data: { emailVerified: true, companyId, companyRole: "seller" } });
    // Signing up signed the page in as the seller.
    expect((await page.request.post("/api/auth/sign-in/email", { data: { email: adminEmail, password: "test-password-123" } })).ok()).toBe(true);

    await page.goto("/es-PE/dashboard");
    await page.getByRole("complementary").getByRole("link", { name: "Sucursales" }).click();
    await browserExpect(page.getByRole("list", { name: "Sucursales" })).toContainText("Recibe los pedidos en línea");
    await browserExpect(page.getByRole("button", { name: "Nueva sucursal" })).toHaveAttribute("data-variant", "default");
    await browserExpect(page.getByRole("button", { name: "Nuevo almacén" })).toHaveAttribute("data-variant", "outline");

    await page.getByRole("button", { name: "Nuevo almacén" }).click();
    await page.getByLabel("Nombre").fill("Miraflores");
    await page.screenshot({ path: "test-results/branches-warehouse-dialog.png" });
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Almacén guardado.").first()).toBeVisible();
    await browserExpect(page.getByText("Para vender o ajustar stock desde la app, actualízala a la última versión.")).toBeVisible();

    await page.getByRole("button", { name: "Nueva sucursal" }).click();
    await page.getByLabel("Nombre").fill("Miraflores");
    await page.getByLabel("Dirección").fill("Av. Larco 100");
    await chooseOption(page, "Almacén", "Miraflores");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Sucursal guardada.").first()).toBeVisible();
    await browserExpect(page.getByRole("list", { name: "Sucursales" })).toContainText("Almacén: Miraflores");

    await page.screenshot({ path: "test-results/branches-page.png", fullPage: true });

    // Moving the main branch to a warehouse without stock asks first.
    await page.getByRole("button", { name: "Editar Principal" }).first().click();
    await chooseOption(page, "Almacén", "Miraflores");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByRole("dialog")).toContainText("Miraflores no tiene stock: todo tu catálogo aparecerá agotado.");
    await page.screenshot({ path: "test-results/branches-change-warehouse.png" });
    await page.getByRole("button", { name: "Conservar almacén" }).click();
    await page.getByRole("button", { name: "Cerrar" }).click();

    await page.getByRole("complementary").getByRole("link", { name: "Equipo" }).click();
    const luis = page.getByRole("list", { name: "Personas" }).getByRole("listitem").filter({ hasText: "Luis Soto" });
    await luis.getByRole("button", { name: "Editar acceso" }).click();
    await page.getByRole("checkbox", { name: "Miraflores" }).check();
    await page.screenshot({ path: "test-results/branches-access-dialog.png" });
    await page.getByRole("button", { name: "Guardar acceso" }).click();
    await browserExpect(page.getByText("Guardaste el acceso de Luis Soto.").first()).toBeVisible();
    await browserExpect(luis).toContainText("Miraflores");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: "test-results/branches-team-phone.png", fullPage: true });
    await page.goto("/es-PE/branches");
    await browserExpect(page.getByRole("list", { name: "Almacenes" })).toBeVisible();
    await page.screenshot({ path: "test-results/branches-page-phone.png", fullPage: true });

    expect(await withTenantIsolation(companyId, async () => await prisma.branchAssignment.findMany({ select: { branch: { select: { name: true } } } })))
      .toEqual([{ branch: { name: "Miraflores" } }]);
  } finally {
    if (companyId) {
      await switches().setFeature(companyId as CompanyId, branchesFeature, false);
      await withTenantIsolation(companyId, async () => { await prisma.branchAssignment.deleteMany(); });
    }
    await systemPrisma.user.deleteMany({ where: { email: { in: [adminEmail, sellerEmail] } } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});
