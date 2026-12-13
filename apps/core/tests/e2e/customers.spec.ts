import { randomUUID } from "node:crypto";
import { browserExpect, expect, subdomainOf, storeUrl, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { orders } from "@core/src/features/orders/composition";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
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

// The seller's search and pick in the new sale arrive with the seller screens; here the order is tied to Carla as that pick leaves it.
test("seller picks a searched customer in a new sale and the buyer confirms with DNI and Necesito factura", async ({ page }) => {
  const f = await fixture("carla");
  try {
    await page.goto(f.path);
    await waitForReactHydration(page, "#buyer-name");
    await browserExpect(page.getByLabel("Número", { exact: true })).toHaveValue("");
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).toBeChecked();
    await browserExpect(page.getByLabel("RUC", { exact: true })).toHaveValue("20601234567");
    await browserExpect(page.getByLabel("Razón social", { exact: true })).toHaveValue("Comercial Kira S.A.C.");
    await browserExpect(page.getByLabel("Dirección fiscal (opcional)", { exact: true })).toHaveValue("Av. Arequipa 123, Lince");
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R. Ríos");
    await page.getByLabel("Teléfono", { exact: true }).fill("+51977909427");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.customers).toHaveLength(1);
    expect(stored.customers[0]).toMatchObject({ id: f.carlaId, name: "Carla R. Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912", lastBilling: kira });
    expect(stored.order).toMatchObject({ customerId: f.carlaId, billing: kira });
  } finally { await f.cleanup(); }
});

test("the document completes the buyer's data and a wrong document or razón social keeps the form", async ({ page }) => {
  const f = await fixture("nobody");
  try {
    await page.goto(f.path);
    await waitForReactHydration(page, "#buyer-name");
    const labels = await page.locator("#buyer-title ~ div label, #buyer-title ~ div legend").allTextContents();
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
