import { browserExpect, expect, prepareVerifiedCompany, test } from "./fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "../../src/shared/infrastructure/persistance";
import { deleteSeededProducts, seedProduct } from "../../src/features/products/infrastructure/product-seed";

const mailpit = process.env.MAILPIT_URL ?? "http://127.0.0.1:8025";
const password = "test-password-123";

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

test("an administrator invites a seller, who registers, joins and sees the store's orders", async ({ page }) => {
  const adminEmail = `team-admin-${crypto.randomUUID()}@example.test`;
  const sellerEmail = `team-seller-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const sellerContext = await page.context().browser()!.newContext({ baseURL: new URL(process.env.BETTER_AUTH_URL!).origin });
  try {
    companyId = await prepareVerifiedCompany(page, { email: adminEmail, name: "Rosa", companyName: "Kira Store", country: "PE" });
    // An order the store already had before the seller arrived.
    const variantId = await withTenantIsolation(companyId, async () => (await seedProduct({ name: "Polo", variants: [{ salePrice: 10, stock: 3 }] })).variantIds[0]!);
    const sale = await page.request.post("/api/orders", { data: { id: crypto.randomUUID(), items: [{ variantId, quantity: 1 }] } });
    expect(sale.status()).toBe(201);
    const orderNumber = `#${(await sale.json()).number}`;

    await page.goto("/es-PE/dashboard");
    await page.getByRole("complementary").getByRole("link", { name: "Equipo" }).click();
    await browserExpect(page.getByText("Por ahora solo estás tú.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Invitar persona" }).click();
    await page.getByLabel("Correo").fill(sellerEmail);
    await page.getByRole("button", { name: "Enviar invitación" }).click();
    await browserExpect(page.getByText(`Enviamos la invitación a ${sellerEmail}.`).first()).toBeVisible();
    await browserExpect(page.getByRole("list", { name: "Invitaciones pendientes" })).toContainText(sellerEmail);

    const seller = await sellerContext.newPage();
    // The email's button: without a session it leads to the registration.
    await seller.goto(await emailLink(sellerEmail, "/invitations"));
    await browserExpect(seller).toHaveURL(/\/register\?from=invitation$/);
    await seller.getByLabel("Nombre", { exact: true }).fill("Ana Pérez");
    await seller.getByLabel("Correo electrónico").fill(sellerEmail);
    await seller.getByLabel("Contraseña", { exact: true }).fill(password);
    await seller.getByRole("button", { name: "Crear cuenta" }).click();
    await browserExpect(seller.getByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
    await seller.goto(await emailLink(sellerEmail, "/api/auth/verify-email"));
    await seller.getByRole("link", { name: "Iniciar sesión" }).click();
    await seller.getByLabel("Correo electrónico").fill(sellerEmail);
    await seller.getByLabel("Contraseña", { exact: true }).fill(password);
    await seller.getByRole("button", { name: "Entrar" }).click();

    await browserExpect(seller.getByRole("heading", { name: "Kira Store te invitó como Vendedor" })).toBeVisible();
    await browserExpect(seller.getByLabel("Nombre de empresa")).toHaveCount(0);
    await seller.getByRole("button", { name: "Unirme" }).click();
    await browserExpect(seller).toHaveURL(/\/es-PE\/dashboard$/);
    await seller.getByRole("complementary").getByRole("link", { name: "Ventas" }).click();
    await browserExpect(seller.getByText(orderNumber).first()).toBeVisible();
    await browserExpect(seller.getByRole("complementary").getByRole("link", { name: "Equipo" })).toHaveCount(0);

    await page.reload();
    await browserExpect(page.getByRole("list", { name: "Personas" })).toContainText("Ana Pérez");
    await browserExpect(page.getByRole("list", { name: "Invitaciones pendientes" })).toHaveCount(0);
    expect(await systemPrisma.user.findUniqueOrThrow({ where: { email: sellerEmail }, select: { companyId: true, companyRole: true } })).toEqual({ companyId, companyRole: "seller" });
  } finally {
    await sellerContext.close();
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await deleteSeededProducts(); await prisma.teamInvitation.deleteMany(); });
    await systemPrisma.user.deleteMany({ where: { email: { in: [adminEmail, sellerEmail] } } });
    if (companyId) await withTenantIsolation(companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.deleteMany({ where: { id: companyId } }); });
  }
});

test("someone who opened the link and registered with another email reads that there is no invitation for it", async ({ page }) => {
  const email = `team-other-${crypto.randomUUID()}@example.test`;
  const otherBrowser = await page.context().browser()!.newContext({ baseURL: new URL(process.env.BETTER_AUTH_URL!).origin });
  try {
    await page.goto("/invitations");
    // Through «Iniciar sesión» and back, to prove the origin is not lost between the two pages.
    await page.getByRole("link", { name: "Inicia sesión" }).click();
    await page.getByRole("link", { name: "Regístrate" }).click();
    await page.getByLabel("Nombre", { exact: true }).fill("Ana Pérez");
    await page.getByLabel("Correo electrónico").fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await browserExpect(page.getByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
    // The verification email is opened in another browser.
    const tab = await otherBrowser.newPage();
    await tab.goto(await emailLink(email, "/api/auth/verify-email"));
    await tab.getByRole("link", { name: "Iniciar sesión" }).click();
    await tab.getByLabel("Correo electrónico").fill(email);
    await tab.getByLabel("Contraseña", { exact: true }).fill(password);
    await tab.getByRole("button", { name: "Entrar" }).click();
    await browserExpect(tab.getByText(`No hay invitaciones para ${email}.`, { exact: false })).toBeVisible();
    await browserExpect(tab.getByLabel("Nombre de empresa")).toBeVisible();
    await browserExpect(tab.getByRole("button", { name: "Cerrar sesión" })).toBeVisible();
  } finally {
    await otherBrowser.close();
    await systemPrisma.user.deleteMany({ where: { email } });
  }
});
