import { browserExpect, expect, prepareVerifiedCompany, subdomainOf, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { addToOrder } from "@core/tests/e2e/order-view-helpers";

const carlaId = "00000000-0000-4000-8000-00000000ca01";

async function cleanup(email: string) {
  const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.orderBuyer.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
    await prisma.productStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { email } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => await prisma.company.delete({ where: { id: user.companyId! } }));
}

test("seller picks a searched customer in a new sale and the buyer confirms with DNI and Necesito factura", async ({ page }) => {
  const email = `customers-${crypto.randomUUID()}@example.test`;
  try {
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedora Clientes", companyName: "Clientes únicos", country: "PE" });
    await withTenantIsolation(tenantId, async () => {
      await prisma.company.update({ where: { id: tenantId }, data: { catalogSubdomain: subdomainOf(tenantId) } });
      await seedProduct({ name: "Vestido floral", variants: [{ attributes: { Talla: "M" }, salePrice: 80, stock: 5 }] });
      await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912",
        lastBilling: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } } });
    });

    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Vestido floral", "M");
    // «Cliente · opcional»: the search replaces the typed fields; «4567» finds Carla by the start of her DNI.
    const search = page.getByRole("combobox", { name: "Buscar por documento o celular" });
    await browserExpect(page.getByText("Sin cliente: la venta queda como Público general.")).toBeVisible();
    await search.fill("45");
    await browserExpect(page.getByText("Escribe al menos 3 caracteres.")).toBeVisible();
    await search.fill("4567");
    const carla = page.getByRole("option", { name: "Carla Ríos, DNI 45678912, celular +51 977 909 427" });
    await browserExpect(carla).toBeVisible();
    await search.press("ArrowDown");
    await search.press("Enter");

    await browserExpect(page.getByText("Carla Ríos · +51 977 909 427")).toBeVisible();
    await browserExpect(page.getByText("DNI 45678912", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Facturación: RUC 20601234567 · Comercial Kira S.A.C.")).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Cambiar cliente" })).toBeFocused();

    await page.getByRole("button", { name: "Guardar venta" }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/orders\/[0-9a-f-]+$/);
    const id = page.url().split("/").at(-1)!;
    const saved = await (await page.request.get(`/api/orders/${id}/aggregate`)).json();
    expect(saved.buyer).toMatchObject({ name: "Carla Ríos", phone: "+51977909427" });
    const customer = await withTenantIsolation(tenantId, async () => ({
      orderCustomerId: (await prisma.order.findUniqueOrThrow({ where: { id }, select: { customerId: true } })).customerId,
      customers: await prisma.customer.count(),
      carla: await prisma.customer.findUniqueOrThrow({ where: { id: carlaId }, select: { name: true, phone: true, documentNumber: true } }),
    }));
    // The order is tied to Carla, she is not changed and no second customer exists.
    expect(customer.orderCustomerId).toBe(carlaId);
    expect(customer.customers).toBe(1);
    expect(customer.carla).toEqual({ name: "Carla Ríos", phone: "+51977909427", documentNumber: "45678912" });
    // The buyer half (checkout with DNI and Necesito factura) belongs to the checkout task and extends this test.
  } finally {
    await cleanup(email);
  }
});
