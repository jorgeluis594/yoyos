import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, publishCatalog, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

test("the seller sends the link of a chat order whose contact has a number", async ({ page }) => {
  const email = `send-order-link-${randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Vendedor Demo", companyName: "Kira Store", country: "PE" });
    const tenantId = companyId;
    await publishCatalog(tenantId);
    const variantId = await withTenantIsolation(tenantId, async () => (await seedProduct({ name: "Polera gris", variants: [{ attributes: { Talla: "M" }, salePrice: 59, stock: 20 }] })).variantIds[0]!);
    const orderId = randomUUID();
    const created = await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } });
    expect(created.status()).toBe(201);
    const number = (await created.json()).number as number;
    // The reader is not under test: the order is the one a chat made, with a contact whose number the phone reported.
    await withTenantIsolation(tenantId, async () => {
      const contactId = randomUUID();
      const chatId = randomUUID();
      await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "111@lid", whatsappLid: "222@lid", phone: "+51987654321" } });
      await prisma.chat.create({ data: { id: chatId, contactId } });
      await prisma.order.update({ where: { id: orderId }, data: { chatId, checkoutEnabledAt: new Date() } });
      await prisma.orderBuyer.create({ data: { orderId, contactId } });
    });

    // A browser tab opened to a provider address is answered locally: the test never reaches the internet.
    await page.context().route("https://wa.me/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<p>chat</p>" }));
    await page.goto(`/es-PE/orders/${orderId}`);
    const popup = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Enviar enlace por WhatsApp a +51 987 654 321" }).click();
    const tab = await popup;
    const opened = new URL(tab.url());
    expect(opened.origin + opened.pathname).toBe("https://wa.me/51987654321");
    expect(opened.searchParams.get("text")).toMatch(new RegExp(`^¡Hola! Aquí está tu pedido #${number} de Kira Store\\. Revísalo y confírmalo aquí: http`, "u"));

    await browserExpect.poll(async () => withTenantIsolation(tenantId, async () => prisma.orderLinkAction.findMany({ where: { orderId }, select: { action: true } }))).toEqual([{ action: "send" }]);
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      for (const table of ["orderLinkAction", "orderBuyer", "payment", "orderItem", "order", "chatMessage", "chat", "contact", "warehouseStock", "productVariant", "productOption", "product"])
        await (prisma[table as "product"] as unknown as { deleteMany(): Promise<unknown> }).deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
