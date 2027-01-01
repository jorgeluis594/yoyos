import { randomInt } from "node:crypto";
import type { CompanyId } from "@shared/identity";
import { messagingConnectionFeature } from "@core/src/features/business-features/domain/feature";
import { createFeatureSwitchStore } from "@core/src/features/business-features/infrastructure/feature-switch-store";
import { startFakeMetaServer } from "@core/src/features/messaging-connection/infrastructure/meta/fake-meta-server";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { browserExpect, prepareVerifiedCompany, test, waitForReactHydration } from "./fixtures";

/** Meta's script, as the page sees it: the window answers at once with the code and its message. */
const fakeSdk = (accountId: string, numberId: string) => `
  window.FB = {
    init() {},
    login(done) {
      if (window.closeTheWindow) return done({ authResponse: null, status: "unknown" });
      window.dispatchEvent(new MessageEvent("message", { origin: "https://www.facebook.com", data: JSON.stringify({
        type: "WA_EMBEDDED_SIGNUP", event: "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
        data: { messaging_account_ids: ["${accountId}"], phone_number_id: "${numberId}" } }) }));
      done({ authResponse: { code: "e2e-signup-code" }, status: "connected" });
    },
  };
  window.fbAsyncInit?.();
`;

test("an administrator connects WhatsApp, sees the number connected and disconnects it", async ({ page }) => {
  const switches = () => createFeatureSwitchStore(process.env.MIGRATION_TEST_DATABASE_URL ?? "");
  const email = `messaging-connection-${crypto.randomUUID()}@example.test`;
  const fake = await startFakeMetaServer({ port: Number(new URL(process.env.META_API_URL!).port) });
  const digits = `519${randomInt(10_000_000, 100_000_000)}`;
  fake.script.displayPhoneNumber = digits;
  const shownNumber = `+51 ${digits.slice(2, 5)} ${digits.slice(5, 8)} ${digits.slice(8)}`;
  let companyId: CompanyId | undefined;
  try {
    let scriptAvailable = false;
    await page.route("https://connect.facebook.net/**", (route) => scriptAvailable
      ? route.fulfill({ contentType: "text/javascript", body: fakeSdk(fake.script.accountId, fake.script.numberId) })
      : route.abort());
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Tienda Demo", country: "PE" }) as CompanyId;
    await switches().setFeature(companyId, messagingConnectionFeature, true);

    await page.goto("/es-PE/settings/messaging");
    await browserExpect(page.getByRole("heading", { name: "WhatsApp", level: 1 })).toBeVisible();
    await browserExpect(page.getByRole("complementary").getByRole("link", { name: "WhatsApp" })).toHaveAttribute("aria-current", "page");
    const connect = page.getByRole("button", { name: "Conectar WhatsApp" });
    await waitForReactHydration(page, "main button");
    // Meta's script is blocked: the window cannot open, and the next press loads it again.
    await connect.click();
    await browserExpect(page.getByRole("alert")).toHaveText("No pudimos abrir la ventana de Meta. Inténtalo otra vez.");
    scriptAvailable = true;

    // The answer of the first connection is lost after it was saved: the page reads again and shows it, without an error.
    await page.route(/settings\/messaging\.data/, async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fetch();
      await route.abort();
    });
    await connect.click();
    // That press also loaded the script again, and the window opened.
    await browserExpect(page.getByText(shownNumber, { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Conectado", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    await browserExpect(page.getByText(/^Tienda Demo · Conectado el \d{1,2} [a-z]{3} \d{4}$/)).toBeVisible();
    const disconnect = page.getByRole("button", { name: "Desconectar", exact: true });
    await browserExpect(disconnect).toBeFocused();

    await disconnect.click();
    await page.getByRole("button", { name: "Mantener conectado" }).click();
    await browserExpect(disconnect).toBeFocused();
    await disconnect.click();
    await page.getByRole("button", { name: "Desconectar WhatsApp" }).click();
    await browserExpect(connect).toBeFocused();
    await browserExpect(page.getByText(shownNumber, { exact: true })).toHaveCount(0);
    // The disconnection's answer was lost too: the earlier lost connection does not come back as an error.
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    await page.unroute(/settings\/messaging\.data/);

    // At a phone's width: number, badge, date and button, one under the other, the button as wide as the card.
    await connect.click();
    await browserExpect(disconnect).toBeVisible();
    // Nor does the lost disconnection, once connected again.
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    await page.setViewportSize({ width: 360, height: 740 });
    const boxes = await Promise.all([page.getByText(shownNumber, { exact: true }), page.getByText("Conectado", { exact: true }), page.getByText(/^Tienda Demo · Conectado el/), disconnect].map(async (found) => (await found.boundingBox())!));
    for (const [index, box] of boxes.slice(1).entries()) browserExpect(box.y).toBeGreaterThanOrEqual(boxes[index]!.y + boxes[index]!.height);
    const card = (await page.locator('[data-slot="messaging-connection"]').boundingBox())!;
    browserExpect(boxes[3]!.width).toBeGreaterThan(card.width - 40);
    browserExpect(boxes[0]!.x + boxes[0]!.width).toBeLessThanOrEqual(card.x + card.width);

    // A cut: the number and its date stay, and closing Meta's window leaves it as it was.
    await withTenantIsolation(companyId, async () => await prisma.messagingConnection.updateMany({ data: { status: "disconnected", access: null, disconnectedAt: new Date("2027-01-14T15:00:00Z") } }));
    await page.reload();
    await browserExpect(page.getByText("WhatsApp cortó la conexión el 14 ene 2027")).toBeVisible();
    await waitForReactHydration(page, "main button");
    await page.evaluate(() => Object.assign(window, { closeTheWindow: true }));
    const reconnect = page.getByRole("button", { name: "Volver a conectar" });
    await reconnect.click();
    await browserExpect(reconnect).toBeFocused({ timeout: 10_000 });
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
  } finally {
    await fake.close();
    if (companyId) await switches().setFeature(companyId, messagingConnectionFeature, false);
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.messagingConnection.deleteMany();
      await prisma.messagingNumberMark.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
