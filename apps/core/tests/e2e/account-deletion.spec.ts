import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const password = "test-password-123";
const newPassword = "new-password-456";

/** The link of the newest email to this address whose path holds `part`. */
async function emailLink(email: string, part: string) {
  let link: string | undefined;
  await browserExpect.poll(async () => {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    if (!found.messages?.[0]) return false;
    const message = await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json();
    link = [...String(message.HTML).matchAll(/href="([^"]+)"/g)].map(([, href]) => href!.replaceAll("&amp;", "&")).find((href) => href.includes(part));
    return link !== undefined;
  }, { timeout: 10_000 }).toBe(true);
  return link!;
}

test("a person opens the public page, signs in, deletes the business and reads the confirmation", async ({ page }) => {
  const email = `deletion-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Rosa", companyName: "Kira Store", country: "PE" });
    await page.context().clearCookies();

    const response = await page.goto("/delete-account");
    expect(response!.headers()["x-frame-options"]).toBe("DENY");
    await browserExpect(page.getByRole("heading", { name: "Eliminar tu cuenta de Yoyos" })).toBeVisible();
    await page.getByRole("link", { name: "Iniciar sesión para continuar" }).click();

    // Rosa forgot her password: the email's link and signing in bring her back to the page.
    await page.getByRole("link", { name: "¿Olvidaste tu contraseña?" }).click();
    await page.waitForURL("**/forgot-password?from=account-deletion");
    // Before the page is interactive the browser would submit the form by itself and ask for nothing.
    await page.waitForLoadState("networkidle");
    await page.getByLabel("Correo electrónico").fill(email);
    const requested = page.waitForResponse((answer) => answer.url().includes("/api/auth/request-password-reset"));
    await page.getByRole("button", { name: "Enviar enlace" }).click();
    expect((await requested).status()).toBe(200);
    await page.goto(await emailLink(email, "/reset-password"));
    await page.getByLabel("Nueva contraseña", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Cambiar contraseña" }).click();
    await page.getByRole("link", { name: "Iniciar sesión" }).click();
    await page.getByLabel("Correo electrónico").fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Entrar" }).click();

    await browserExpect(page.getByText(`Cuenta: ${email}`)).toBeVisible();
    await browserExpect(page.getByText("Eres la única persona que administra Kira Store", { exact: false })).toBeVisible();
    await page.getByLabel("Tu contraseña", { exact: true }).fill("wrong-password-1");
    await page.getByRole("button", { name: "Eliminar cuenta y negocio" }).click();
    await browserExpect(page.getByText("La contraseña no es correcta.")).toBeVisible();
    await page.getByLabel("Tu contraseña", { exact: true }).fill(newPassword);
    await page.getByRole("button", { name: "Eliminar cuenta y negocio" }).click();
    await browserExpect(page.getByText("Kira Store fue eliminada.", { exact: false })).toBeVisible();

    expect(await systemPrisma.user.findUnique({ where: { email } })).toBeNull();
    const company = await withTenantIsolation(companyId, async () => await prisma.company.findUniqueOrThrow({ where: { id: companyId } }));
    expect(company.deletionRequestedAt).not.toBeNull();
    await page.getByRole("link", { name: "Volver al inicio" }).click();
    await browserExpect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  } finally {
    // The worker does not run here: the marked company is removed by hand.
    await systemPrisma.user.deleteMany({ where: { OR: [{ email }, ...companyId ? [{ companyId }] : []] } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});
