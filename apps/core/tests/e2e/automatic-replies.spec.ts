import type { CompanyId } from "@shared/identity";
import { automaticRepliesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const switches = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

test("an administrator saves the pause while the switch is not available yet", async ({ page }) => {
  const email = `replies-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Kira Store", country: "PE" });
    await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, true);

    await page.goto("/es-PE/dashboard");
    await page.getByRole("complementary").getByRole("link", { name: "Respuestas automáticas" }).click();
    await browserExpect(page.getByText("Aún no disponible")).toBeVisible();
    await browserExpect(page.getByRole("switch", { name: "Respuestas automáticas" })).toBeDisabled();

    const pause = page.getByLabel("Pausa si escribes en el chat");
    await browserExpect(pause).toHaveValue("30");
    await browserExpect(page.getByRole("combobox", { name: "Unidad de la pausa" })).toContainText("minutos");
    await pause.fill("1.5");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Elige entre 1 minuto y 24 horas.")).toBeVisible();
    await browserExpect(pause).toHaveValue("1.5");

    await pause.fill("45");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Cambios guardados.").first()).toBeVisible();
    await page.reload();
    await browserExpect(pause).toHaveValue("45");
    await browserExpect(pause).toBeEnabled();
    await page.screenshot({ path: "test-results/automatic-replies.png", fullPage: true });

    // A save that gets no usable answer, or cannot leave, keeps the screen and what was typed.
    const kept = async (value: string) => {
      await browserExpect(page.getByText("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.")).toBeVisible({ timeout: 10_000 });
      await browserExpect(pause).toHaveValue(value);
      await browserExpect(page.getByRole("complementary").getByRole("link", { name: "Inicio" })).toBeVisible();
    };
    await page.route("**/settings/automatic-replies.data*", async (route) => {
      if (route.request().method() === "POST") await route.fulfill({ status: 502, body: "Bad gateway" });
      else await route.fallback();
    }, { times: 1 });
    await pause.fill("46");
    await page.getByRole("button", { name: "Guardar" }).click();
    await kept("46");
    await page.context().setOffline(true);
    await pause.fill("47");
    await page.getByRole("button", { name: "Guardar" }).click();
    await kept("47");
    await page.context().setOffline(false);
    await pause.fill("45");
    await browserExpect(page.getByRole("button", { name: "Guardar" })).toBeDisabled();
    await pause.fill("48");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Cambios guardados.").first()).toBeVisible();
    await pause.fill("45");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(pause).toBeEnabled();
    await browserExpect(page.getByRole("button", { name: "Guardar" })).toBeDisabled();

    // Leaving with an unsaved pause asks first.
    await pause.fill("50");
    await page.getByRole("complementary").getByRole("link", { name: "Inicio" }).click();
    await browserExpect(page.getByRole("dialog")).toContainText("¿Descartar los cambios?");
    await page.getByRole("button", { name: "Seguir editando" }).click();
    await browserExpect(pause).toHaveValue("50");

    expect(await withTenantIsolation(companyId, async () => await prisma.automaticReplySettings.findFirst({ select: { pauseMinutes: true, switchedOnAt: true } })))
      .toEqual({ pauseMinutes: 45, switchedOnAt: null });
  } finally {
    if (companyId) {
      await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, false);
      await withTenantIsolation(companyId, async () => { await prisma.automaticReplySettings.deleteMany(); });
    }
    await systemPrisma.user.deleteMany({ where: { email } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});
