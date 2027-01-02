import type { CompanyId } from "@shared/identity";
import { automaticRepliesFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const switches = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");

test("an administrator keeps «Atiende solo» without a connected number, saves its pause and switches it off", async ({ page }) => {
  const email = `replies-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Kira Store", country: "PE" });
    const entry = page.getByRole("complementary").getByRole("link", { name: "Respuestas automáticas" });

    // Without the feature and with nothing saved the order is taken, and there is no «Atiende solo».
    await page.goto("/es-PE/dashboard");
    await entry.click();
    await browserExpect(page.getByRole("radio", { name: "Solo toma el pedido" })).toBeChecked();
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toHaveCount(0);
    await browserExpect(page.getByText("Aún no disponible")).toBeVisible();
    await browserExpect(page.getByText("WhatsApp desconectado")).toHaveCount(0);

    await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, true);
    // Nothing connects a number here: one that was disconnected and the option in use are seeded.
    await withTenantIsolation(companyId, async () => {
      await prisma.messagingNumberMark.create({ data: { id: crypto.randomUUID(), externalNumberId: crypto.randomUUID(), kind: "ended", at: new Date() } });
      await prisma.automaticReplySettings.create({ data: { mode: "attends", switchedOnAt: new Date() } });
    });

    await page.reload();
    await browserExpect(page.getByText("WhatsApp desconectado")).toBeVisible();
    await browserExpect(page.getByText("Aún no disponible")).toBeVisible();
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toBeChecked();
    await browserExpect(page.getByRole("radio", { name: "Solo toma el pedido" })).toBeDisabled();
    // Without a connected number there is no counter.
    await browserExpect(page.getByText("Mensajes de Yoyos este mes")).toHaveCount(0);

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

    await pause.fill("45");

    expect(await withTenantIsolation(companyId, async () => await prisma.automaticReplySettings.findFirst({ select: { pauseMinutes: true, mode: true } })))
      .toEqual({ pauseMinutes: 45, mode: "attends" });

    // With the keyboard the arrows only move; Space chooses, and the focus stays after the save.
    await page.getByRole("radio", { name: "Atiende solo" }).focus();
    await page.keyboard.press("ArrowDown");
    await browserExpect(page.getByRole("radio", { name: "Apagado" })).toBeFocused();
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toBeChecked();
    await page.keyboard.press("Space");
    await browserExpect(page.getByRole("radio", { name: "Apagado" })).toBeChecked();
    await browserExpect(pause).toHaveCount(0);
    await browserExpect(page.getByRole("radio", { name: "Apagado" })).toBeFocused();
    await browserExpect(pause).toHaveCount(0);
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toBeDisabled();

    // A keyword that is not one word says why and keeps what was typed. The option is seeded as above.
    await withTenantIsolation(companyId, async () => { await prisma.automaticReplySettings.updateMany({ data: { mode: "takes_order", switchedOnAt: new Date() } }); });
    await page.reload();
    const keyword = page.getByLabel("Palabra clave");
    await browserExpect(keyword).toHaveValue("asistente");
    await keyword.fill("mi asistente");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Usa una sola palabra, de 3 a 30 letras o números.")).toBeVisible();
    await browserExpect(keyword).toHaveValue("mi asistente");
    await keyword.fill("bot");
    await page.getByRole("button", { name: "Guardar" }).click();
    await browserExpect(page.getByText("Cambios guardados.").first()).toBeVisible();
    // The count of this load is waited for, or it could use up the one-time failure below.
    const counted = page.waitForResponse("**/api/automatic-replies/message-count");
    await page.reload();
    await browserExpect(keyword).toHaveValue("bot");
    await counted;

    // A count that cannot be read offers to try again and leaves the setting usable.
    await page.route("**/api/automatic-replies/message-count", (route) => route.fulfill({ status: 503, body: "{}" }), { times: 1 });
    await page.reload();
    await browserExpect(page.getByText("No se pudo cargar.")).toBeVisible();
    await browserExpect(page.getByRole("radio", { name: "Apagado" })).toBeEnabled();
    await page.getByRole("button", { name: "Reintentar" }).click();
    await browserExpect(page.getByText("No se pudo cargar.")).toHaveCount(0);

    // «Atiende solo» without the feature reads as «Solo toma el pedido», and is back with it.
    await withTenantIsolation(companyId, async () => { await prisma.automaticReplySettings.updateMany({ data: { mode: "attends", switchedOnAt: new Date() } }); });
    await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, false);
    await page.reload();
    await browserExpect(page.getByRole("radio", { name: "Solo toma el pedido" })).toBeChecked();
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toHaveCount(0);
    await browserExpect(page.getByText("WhatsApp desconectado")).toBeVisible();
    await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, true);
    await page.reload();
    await browserExpect(page.getByRole("radio", { name: "Atiende solo" })).toBeChecked();
  } finally {
    if (companyId) {
      await switches().setFeature(companyId as CompanyId, automaticRepliesFeature, false);
      await withTenantIsolation(companyId, async () => { await prisma.automaticReplySettings.deleteMany(); await prisma.messagingNumberMark.deleteMany(); });
    }
    await systemPrisma.user.deleteMany({ where: { email } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});
