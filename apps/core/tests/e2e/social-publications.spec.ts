import { browserExpect, prepareVerifiedCompany, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { socialPublications } from "@core/src/features/social-publications/composition";

/** The day before core's current day in the store's zone, as the form types it. */
function yesterday() {
  const [year, month, day] = socialPublications.now().day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

test("seller registers yesterday's 2 h TikTok live, adds 1.200 views, and deletes it", async ({ page }) => {
  const email = `social-publications-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedora Demo", companyName: "Publicaciones de prueba", country: "PE" });
    await page.goto("/es-PE/dashboard");
    await waitForReactHydration(page, "nav");
    await page.getByRole("navigation", { name: "Navegación principal" }).getByRole("link", { name: "Publicaciones en redes" }).click();
    await browserExpect(page.getByRole("heading", { name: "Publicaciones en redes" })).toBeVisible();
    await browserExpect(page.getByText("Aún no registras publicaciones.")).toBeVisible();

    await page.getByRole("link", { name: "Registrar publicación" }).click();
    await waitForReactHydration(page, "form");
    await page.getByRole("radio", { name: "TikTok" }).click();
    await page.getByRole("radio", { name: "Live" }).click();
    await browserExpect(page.getByLabel("Hora de inicio")).toBeVisible();
    await page.getByLabel("Fecha").fill(yesterday());
    await page.getByLabel("Hora de inicio").fill("20:00");
    await page.getByLabel("Horas").fill("2");
    await page.getByRole("button", { name: "Registrar publicación" }).click();

    await browserExpect(page).toHaveURL((url) => url.pathname === "/es-PE/social-publications" && url.searchParams.get("notice") === "created");
    await browserExpect(page.getByRole("status").filter({ hasText: "Publicación registrada." })).toBeVisible();
    const row = page.locator("tbody tr");
    await browserExpect(row).toHaveCount(1);
    await browserExpect(row).toContainText("TikTok · Live");
    await browserExpect(row).toContainText("Ayer, 20:00");
    await browserExpect(row).toContainText("2 h");
    await browserExpect(row).toContainText("Sin métricas");
    await browserExpect(row.getByRole("link")).toHaveAccessibleName("TikTok, Live, ayer 20:00");

    await row.getByRole("link").click();
    await waitForReactHydration(page, "form");
    await browserExpect(page.getByText("No hay cambios por guardar.")).toBeVisible();
    await page.getByLabel("Vistas").fill("1.200");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await browserExpect(page.getByRole("status").filter({ hasText: "Cambios guardados." })).toBeVisible();
    await browserExpect(page.locator("tbody tr")).toContainText("1 200 vistas");

    await page.locator("tbody tr").getByRole("link").click();
    await waitForReactHydration(page, "form");
    await page.getByRole("button", { name: "Eliminar publicación" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Eliminar publicación" }).click();
    await browserExpect(page.getByRole("status").filter({ hasText: "Publicación eliminada." })).toBeVisible();
    await browserExpect(page.getByText("Aún no registras publicaciones.")).toBeVisible();
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.socialPublication.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
