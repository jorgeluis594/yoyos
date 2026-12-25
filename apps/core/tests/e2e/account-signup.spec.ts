import { browserExpect, expect, test, waitForMainWarehouse } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";

const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";

/** The button of the activation email sent to this address. */
async function activationLink(email: string) {
  let link: string | undefined;
  await browserExpect.poll(async () => {
    const found = await (await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json();
    if (!found.messages?.[0]) return false;
    const message = await (await fetch(`${mailpit}/api/v1/message/${found.messages[0].ID}`)).json();
    link = [...String(message.HTML).matchAll(/href="([^"]+)"/g)].map(([, href]) => href!.replaceAll("&amp;", "&")).find((href) => href.includes("/activate-account?token="));
    return link !== undefined;
  }, { timeout: 10_000 }).toBe(true);
  return link!;
}

test("a person signed up by the sales agent opens the email, chooses a password and enters their store without horizontal scrolling", async ({ page }) => {
  const email = `activation-e2e-${crypto.randomUUID()}@example.test`;
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  try {
    await page.setViewportSize({ width: 360, height: 740 });
    const signup = await page.request.post("/api/account-signups", { headers: { authorization: `Bearer ${process.env.ACCOUNT_SIGNUP_KEY}` }, data: { email, storeName: "Kira Store" } });
    expect(await signup.json()).toEqual({ status: "email_sent" });
    const link = await activationLink(email);

    await page.goto(link);
    await browserExpect(page.getByRole("heading", { name: "Elige tu contraseña" })).toBeVisible();
    await browserExpect(page.getByText(`Entrarás a Yoyos con ${email}.`)).toBeVisible();
    expect(await fits()).toBe(true);
    await page.getByRole("button", { name: "Activar y entrar" }).click();
    await browserExpect(page.getByText("Escribe tu nombre.")).toBeVisible();
    await browserExpect(page.getByLabel("Tu nombre")).toBeFocused();
    await page.getByLabel("Tu nombre").fill("Rosa Díaz");
    await page.getByLabel("Contraseña", { exact: true }).fill("test-password-123");
    await page.getByRole("button", { name: "Activar y entrar" }).click();

    await browserExpect(page).toHaveURL(/\/es-PE\/dashboard$/);
    await browserExpect(page.getByRole("heading", { name: "Hola, Rosa Díaz" })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Primeros pasos" })).toBeVisible();
    expect(await fits()).toBe(true);
    const user = await systemPrisma.user.findUniqueOrThrow({ where: { email }, select: { companyId: true, companyRole: true } });
    expect(user.companyRole).toBe("admin");
    expect(await withTenantIsolation(user.companyId!, async () => await prisma.company.findUniqueOrThrow({ where: { id: user.companyId! }, select: { name: true, country: true } })))
      .toEqual({ name: "Kira Store", country: "PE" });
    // The new store sells and keeps stock in its main branch and warehouse.
    await waitForMainWarehouse(user.companyId!);

    await page.goto(link);
    await browserExpect(page.getByRole("heading", { name: "Tu cuenta ya está activa" })).toBeVisible();
    expect(await fits()).toBe(true);
  } finally {
    const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
    await systemPrisma.user.deleteMany({ where: { email } });
    const companyId = user?.companyId;
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});
