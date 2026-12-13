import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, subdomainOf, storeUrl, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { orders } from "@core/src/features/orders/composition";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { addToOrder } from "@core/tests/e2e/order-view-helpers";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import type { CompanyId, OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";

const kira = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" };

/** A business with Carla (DNI 45678912, last billing a RUC) and an order with a home delivery waiting for its buyer, tied to a customer or not. */
async function fixture(tiedTo: "carla" | "nobody") {
  const companyId = randomUUID() as CompanyId;
  const userId = randomUUID() as UserId;
  const orderId = randomUUID() as OrderId;
  const carlaId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Tienda de clientes", country: "PE", catalogSubdomain: subdomainOf(companyId) } });
    await systemPrisma.user.create({ data: { id: userId, name: "Seller", email: `${userId}@example.test`, companyId } });
    const product = await seedProduct({ name: "Vestido", variants: [{ attributes: { Talla: "M" }, salePrice: 10, stock: 3 }] });
    await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912", lastBilling: kira } });
    const created = await orders.create({ id: orderId, items: [{ variantId: product.variantIds[0] as VariantId, quantity: 1 as PositiveInteger }] }, { companyId, userId });
    if (!created.success) throw new Error("Order fixture failed");
    await prisma.order.update({ where: { id: orderId }, data: { ...tiedTo === "carla" ? { customerId: carlaId, billing: kira } : {},
      delivery: { method: "home", recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } },
        destination: { address: "Av. Arequipa 123", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null },
        pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1 }, recordedBy: { kind: "seller", userId } } } });
  });
  return { companyId, orderId, carlaId, path: storeUrl(subdomainOf(companyId), `/checkout/${orderId}`),
    read: () => withTenantIsolation(companyId, async () => ({
      order: await prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
      customers: await prisma.customer.findMany({ orderBy: { createdAt: "asc" } }) })),
    async cleanup() {
      await withTenantIsolation(companyId, async () => {
        await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
        await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
        await systemPrisma.user.delete({ where: { id: userId } }); await prisma.company.delete({ where: { id: companyId } });
      });
    } };
}

async function cleanupCompany(email: string) {
  const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.orderBuyer.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
    await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { email } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => await prisma.company.delete({ where: { id: user.companyId! } }));
}

test("seller picks a searched customer in a new sale and the buyer confirms with DNI and Necesito factura", async ({ page }) => {
  const email = `customers-${randomUUID()}@example.test`;
  const carlaId = randomUUID();
  try {
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedora Clientes", companyName: "Clientes únicos", country: "PE" });
    await withTenantIsolation(tenantId, async () => {
      await prisma.company.update({ where: { id: tenantId }, data: { catalogSubdomain: subdomainOf(tenantId) } });
      await seedProduct({ name: "Vestido floral", variants: [{ attributes: { Talla: "M" }, salePrice: 80, stock: 5 }] });
      await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912", lastBilling: kira } });
    });

    // Seller half: «Cliente · opcional» searches by the start of the DNI, picks Carla and saves the sale.
    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Vestido floral", "M");
    const search = page.getByRole("combobox", { name: "Buscar por documento o celular" });
    await browserExpect(page.getByText("Sin cliente: la venta queda como Público general.")).toBeVisible();
    await search.fill("45");
    await browserExpect(page.getByText("Escribe al menos 3 caracteres.")).toBeVisible();
    await search.fill("4567");
    await browserExpect(page.getByRole("option", { name: "Carla Ríos, DNI 45678912, celular +51 977 909 427" })).toBeVisible();
    await search.press("ArrowDown");
    await search.press("Enter");
    await browserExpect(page.getByText("Carla Ríos · +51 977 909 427")).toBeVisible();
    await browserExpect(page.getByText("DNI 45678912", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Facturación: RUC 20601234567 · Comercial Kira S.A.C.")).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Cambiar cliente" })).toBeFocused();
    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/orders\/[0-9a-f-]+$/);
    const orderId = page.url().split("/").at(-1)!;
    const sold = await withTenantIsolation(tenantId, async () => ({
      order: await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true, billing: true } }),
      customers: await prisma.customer.count(),
    }));
    // The order is tied to Carla and takes her last billing data; no second customer exists.
    expect(sold.order).toMatchObject({ customerId: carlaId, billing: kira });
    expect(sold.customers).toBe(1);

    // Buyer half: the seller shares the link, the buyer types the DNI and confirms with «Necesito factura».
    await withTenantIsolation(tenantId, async () => {
      await prisma.order.update({ where: { id: orderId }, data: { delivery: { method: "home", recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } },
        destination: { address: "Av. Arequipa 123", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null },
        pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1 }, recordedBy: { kind: "seller", userId: randomUUID() } } } });
    });
    await page.goto(storeUrl(subdomainOf(tenantId), `/checkout/${orderId}`));
    await waitForReactHydration(page, "#buyer-name");
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).toBeChecked();
    await browserExpect(page.getByLabel("RUC", { exact: true })).toHaveValue("20601234567");
    await browserExpect(page.getByLabel("Razón social", { exact: true })).toHaveValue("Comercial Kira S.A.C.");
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R. Ríos");
    await page.getByLabel("Teléfono", { exact: true }).fill("+51977909427");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await withTenantIsolation(tenantId, async () => ({
      order: await prisma.order.findUniqueOrThrow({ where: { id: orderId } }), customers: await prisma.customer.findMany() }));
    expect(stored.customers).toHaveLength(1);
    expect(stored.customers[0]).toMatchObject({ id: carlaId, name: "Carla R. Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912" });
    expect(stored.order).toMatchObject({ customerId: carlaId, billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C." } });
  } finally { await cleanupCompany(email); }
});

test("the document completes the buyer's data and a wrong document or razón social keeps the form", async ({ page }) => {
  const f = await fixture("nobody");
  try {
    await page.goto(f.path);
    await waitForReactHydration(page, "#buyer-name");
    const labels = await page.locator("#buyer-title ~ div :is(label, #document-title)").allTextContents();
    expect(labels.slice(0, 5)).toEqual(["Documento (opcional)", "Tipo de documento", "Número", "Nombre", "Teléfono"]);
    await page.getByLabel("Número", { exact: true }).fill("4567");
    await page.getByLabel("Nombre", { exact: true }).click();
    await browserExpect(page.getByText("El DNI tiene 8 dígitos.")).toBeVisible();
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).click();
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Carla Ríos");
    await browserExpect(page.getByLabel("Teléfono", { exact: true })).toHaveValue("977909427");
    await browserExpect(page.getByText("Completamos tus datos de tu última compra. Puedes corregirlos.")).toBeVisible();
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).not.toBeChecked();
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R. Ríos");
    await browserExpect(page.getByText("Completamos tus datos de tu última compra. Puedes corregirlos.")).toBeHidden();
    await page.getByRole("checkbox", { name: "Necesito factura" }).click();
    await page.getByLabel("RUC", { exact: true }).fill("20601234567");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByText("Escribe la razón social.")).toBeVisible();
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Carla R. Ríos");
    expect((await f.read()).order.checkoutConfirmedAt).toBeNull();
    await page.getByLabel("Razón social", { exact: true }).fill("Comercial Kira S.A.C.");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.customers).toHaveLength(1);
    expect(stored.customers[0]).toMatchObject({ id: f.carlaId, name: "Carla R. Ríos", documentType: "national_id", documentNumber: "45678912" });
    expect(stored.order).toMatchObject({ customerId: f.carlaId, billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" } });
  } finally { await f.cleanup(); }
});
