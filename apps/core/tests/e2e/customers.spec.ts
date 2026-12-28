import { randomUUID } from "node:crypto";
import { browserExpect, expect, prepareVerifiedCompany, subdomainOf, storeUrl, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { orders } from "@core/src/features/orders/composition";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { addToOrder } from "@core/tests/e2e/order-view-helpers";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import type { CompanyId as AppearanceCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import type { CompanyId, OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { BuyerName } from "@core/src/features/orders/domain/checkout";
import type { CustomerId, PhoneNumber } from "@core/src/features/customers/domain/customer";

const kira = { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123, Lince" };

/** A business with Carla (DNI 45678912, last billing a RUC) and an order with a home delivery waiting for its buyer, tied to a customer or not. */
async function fixture(tiedTo: "carla" | "nobody") {
  const companyId = randomUUID() as CompanyId;
  const userId = randomUUID() as UserId;
  const orderId = randomUUID() as OrderId;
  const carlaId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Tienda de clientes", country: "PE", catalogSubdomain: subdomainOf(companyId) } });
    await systemPrisma.user.create({ data: { id: userId, name: "Seller", email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    const product = await seedProduct({ name: "Vestido", variants: [{ attributes: { Talla: "M" }, salePrice: 10, stock: 3 }] });
    await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912", lastBilling: kira } });
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: product.variantIds[0] as VariantId, quantity: 1 as PositiveInteger }] }, { companyId, userId });
    if (!created.success) throw new Error("Order fixture failed");
    await prisma.order.update({ where: { id: orderId }, data: { ...tiedTo === "carla" ? { customerId: carlaId, billing: kira } : {},
      delivery: { method: "home", recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } },
        destination: { address: "Av. Arequipa 123", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null },
        pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId } } } });
  });
  return { companyId, orderId, carlaId, path: storeUrl(subdomainOf(companyId), `/checkout/${orderId}`),
    read: () => withTenantIsolation(companyId, async () => ({
      order: await prisma.order.findUniqueOrThrow({ where: { id: orderId } }),
      customers: await prisma.customer.findMany({ orderBy: { createdAt: "asc" } }) })),
    async cleanup() {
      await withTenantIsolation(companyId, async () => {
        await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany(); await prisma.companyCheckoutAppearance.deleteMany();
        await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
        await systemPrisma.user.delete({ where: { id: userId } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
      });
    } };
}

async function cleanupCompany(email: string) {
  const user = await systemPrisma.user.findUnique({ where: { email }, select: { companyId: true } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => {
    await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.orderBuyer.deleteMany(); await prisma.order.deleteMany(); await prisma.customer.deleteMany();
    await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
  });
  await systemPrisma.user.deleteMany({ where: { email } });
  if (user?.companyId) await withTenantIsolation(user.companyId, async () => { await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: user.companyId! } }); });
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

    // Seller half: «Cliente» → Editar cliente searches by the start of the DNI, picks Carla and saves the sale.
    await page.goto("/es-PE/orders/new");
    await addToOrder(page, "Vestido floral", "M");
    const customerCard = page.locator("#order-customer");
    await browserExpect(customerCard).toContainText("Público general");
    await customerCard.getByRole("button", { name: "Editar cliente" }).click();
    const search = page.getByRole("combobox", { name: "Buscar por documento o celular" });
    await search.fill("45");
    await browserExpect(page.getByText("Escribe al menos 3 caracteres.")).toBeVisible();
    await search.fill("4567");
    await browserExpect(page.getByRole("option", { name: "Carla Ríos, DNI 45678912, celular +51 977 909 427" })).toBeVisible();
    await search.press("ArrowDown");
    await search.press("Enter");
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(customerCard).toContainText("Carla Ríos+51 977 909 427DNI 45678912");
    await browserExpect(customerCard).toContainText("FacturaciónRUC 20601234567Comercial Kira S.A.C.");
    await browserExpect(customerCard.getByRole("button", { name: "Editar cliente" })).toBeFocused();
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
        pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId: randomUUID() } } } });
    });
    await page.goto(storeUrl(subdomainOf(tenantId), `/checkout/${orderId}`));
    await waitForReactHydration(page, "#buyer-name");
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).toBeChecked();
    await browserExpect(page.getByLabel("RUC", { exact: true })).toHaveValue("20601234567");
    await browserExpect(page.getByLabel("Razón social", { exact: true })).toHaveValue("Comercial Kira S.A.C.");
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R. Ríos");
    await page.getByLabel("Celular", { exact: true }).fill("+51977909427");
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
    expect(labels.slice(0, 3)).toEqual(["Documento (opcional)", "Nombre", "Celular"]);
    await page.getByLabel("Número", { exact: true }).fill("4567");
    await page.getByLabel("Nombre", { exact: true }).click();
    await browserExpect(page.getByText("El DNI tiene 8 dígitos.")).toBeVisible();
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).click();
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Carla Ríos");
    await browserExpect(page.getByLabel("Celular", { exact: true })).toHaveValue("977909427");
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).not.toBeChecked();
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R. Ríos");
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

test("the rosa design's checkout never asks for an invoice and keeps the RUC the seller set", async ({ page }) => {
  const f = await fixture("carla");
  try {
    await storeAppearance.assignPrivateTheme({ privateTheme: "rosa" }, { companyId: f.companyId as string as AppearanceCompanyId });
    await page.goto(f.path);
    await waitForReactHydration(page, "#buyer-name");
    await browserExpect(page.locator("[data-store-theme]").first()).toHaveAttribute("data-store-theme-id", "rosa");
    await browserExpect(page.getByRole("checkbox", { name: "Otra persona recibe el pedido" })).toBeVisible();
    await browserExpect(page.getByRole("checkbox", { name: "Necesito factura" })).toHaveCount(0);
    await browserExpect(page.getByLabel("RUC", { exact: true })).toHaveCount(0);
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).fill("Carla Ríos");
    await page.getByLabel("Celular", { exact: true }).fill("+51977909427");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).order).toMatchObject({ customerId: f.carlaId, billing: kira });
  } finally { await f.cleanup(); }
});

test("seller corrects a customer's phone in Editar cliente and sees Cliente guardado", async ({ page }) => {
  const email = `customers-edit-${randomUUID()}@example.test`;
  const carlaId = randomUUID();
  const rosaId = randomUUID();
  const orderId = randomUUID() as OrderId;
  try {
    const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedora Editar", companyName: "Editar clientes", country: "PE" });
    const user = await systemPrisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
    await withTenantIsolation(tenantId, async () => {
      const product = await seedProduct({ name: "Vestido floral", variants: [{ attributes: { Talla: "M" }, salePrice: 80, stock: 5 }] });
      // Carla's phone was mistyped (…472); Rosa Díaz has +51 988 111 222.
      await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909472" } });
      await prisma.customer.create({ data: { id: rosaId, createdAt: new Date(), name: "Rosa Díaz", phone: "+51988111222" } });
      const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: product.variantIds[0] as VariantId, quantity: 1 as PositiveInteger }],
        customer: { kind: "picked", customerId: carlaId as CustomerId, name: "Carla Ríos" as BuyerName, phone: "+51977909472" as PhoneNumber } }, { companyId: tenantId as CompanyId, userId: user.id as UserId });
      if (!created.success) throw new Error("Order fixture failed");
    });
    const read = () => withTenantIsolation(tenantId, async () => ({
      order: await prisma.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true, buyer: true } }),
      customers: await prisma.customer.findMany({ orderBy: { createdAt: "asc" }, select: { id: true, name: true, phone: true } }) }));

    // AC14: a phone nobody else has corrects Carla; the order stays with her and no customer is created.
    await page.goto(`/es-PE/orders/${orderId}`);
    await page.getByRole("button", { name: "Editar cliente" }).click();
    const dialog = page.getByRole("dialog", { name: "Editar cliente" });
    // The customer's summary row: the name, then what identifies them.
    await browserExpect(dialog.getByTestId("edit-customer-line").getByText("Carla Ríos", { exact: true })).toBeVisible();
    await browserExpect(dialog.getByTestId("edit-customer-line").getByText("+51 977 909 472", { exact: true })).toBeVisible();
    await browserExpect(dialog.getByRole("button", { name: "Cambiar cliente" })).toBeVisible();
    await dialog.getByLabel("Celular").fill("977909427");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByText("Cliente guardado.", { exact: true }).and(page.locator("[data-slot=toast-message]"))).toBeVisible();
    await browserExpect(dialog).toBeHidden();
    await browserExpect(page.getByRole("button", { name: "Editar cliente" })).toBeFocused();
    const fixed = await read();
    expect(fixed.order.customerId).toBe(carlaId);
    expect(fixed.customers).toEqual([{ id: carlaId, name: "Carla Ríos", phone: "+51977909427" }, { id: rosaId, name: "Rosa Díaz", phone: "+51988111222" }]);

    // AC15: the same correction to Rosa's phone is refused under the field; Cambiar a Rosa Díaz moves the order and changes neither customer.
    await page.getByRole("button", { name: "Editar cliente" }).click();
    await dialog.getByLabel("Celular").fill("988111222");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(dialog.getByText("Este celular ya es de Rosa Díaz.")).toBeVisible();
    expect((await read()).order.customerId).toBe(carlaId);
    await dialog.getByRole("button", { name: "Cambiar a Rosa Díaz" }).click();
    await browserExpect(page.getByText("Pedido asignado a Rosa Díaz.", { exact: true }).and(page.locator("[data-slot=toast-message]"))).toBeVisible();
    const switched = await read();
    expect(switched.order.customerId).toBe(rosaId);
    expect(switched.customers).toEqual([{ id: carlaId, name: "Carla Ríos", phone: "+51977909427" }, { id: rosaId, name: "Rosa Díaz", phone: "+51988111222" }]);
  } finally { await cleanupCompany(email); }
});

/** A seller's business with Carla Ríos (+51 977 909 427, DNI 45678912), Rosa Díaz, and one order of Carla's. */
async function sectionFixture(page: Parameters<typeof prepareVerifiedCompany>[0], email: string) {
  const carlaId = randomUUID();
  const rosaId = randomUUID();
  const orderId = randomUUID() as OrderId;
  const tenantId = await prepareVerifiedCompany(page, { email, name: "Vendedora Clientes", companyName: "Clientes", country: "PE" });
  const user = await systemPrisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } });
  await withTenantIsolation(tenantId, async () => {
    const product = await seedProduct({ name: "Vestido floral", variants: [{ attributes: { Talla: "M" }, salePrice: 80, stock: 5 }] });
    await prisma.customer.create({ data: { id: carlaId, createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912" } });
    await prisma.customer.create({ data: { id: rosaId, createdAt: new Date(), name: "Rosa Díaz", phone: "+51988111222" } });
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: product.variantIds[0] as VariantId, quantity: 1 as PositiveInteger }],
      customer: { kind: "picked", customerId: carlaId as CustomerId, name: "Carla Ríos" as BuyerName, phone: "+51977909427" as PhoneNumber } }, { companyId: tenantId as CompanyId, userId: user.id as UserId });
    if (!created.success) throw new Error("Order fixture failed");
  });
  const phoneOf = (id: string) => withTenantIsolation(tenantId, async () => (await prisma.customer.findUniqueOrThrow({ where: { id }, select: { phone: true } })).phone);
  return { carlaId, rosaId, orderId, phoneOf };
}

test("seller finds a customer by the last phone digits, opens an order from the detail and corrects the phone", async ({ page }) => {
  const email = `customers-section-${randomUUID()}@example.test`;
  try {
    const { carlaId, orderId, phoneOf } = await sectionFixture(page, email);
    await page.goto("/es-PE/customers");
    await waitForReactHydration(page, "input[type=search], [role=searchbox]");
    await page.getByRole("searchbox", { name: "Buscar por nombre, documento o celular" }).fill("9427");
    await page.getByRole("link", { name: "Carla Ríos" }).click();
    await browserExpect(page.getByRole("heading", { name: "Carla Ríos" })).toBeVisible();
    await browserExpect(page).toHaveURL(new RegExp(`/customers/${carlaId}$`));

    // The order opens from the detail, and back returns to the same customer.
    await page.getByRole("link", { name: /^Pedido #\d+$/ }).click();
    await browserExpect(page).toHaveURL(new RegExp(`/orders/${orderId}$`));
    await page.goBack();
    await browserExpect(page.getByRole("heading", { name: "Carla Ríos" })).toBeVisible();

    // A refused phone keeps the dialog as typed; a free phone saves, closes with the toast and gives focus back to Editar.
    await waitForReactHydration(page, "button[aria-label='Editar datos del cliente']");
    await page.getByRole("button", { name: "Editar datos del cliente" }).click();
    const dialog = page.getByRole("dialog", { name: "Editar datos del cliente" });
    await dialog.getByLabel("Celular").fill("988111222");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(dialog.getByText("Este celular ya es de Rosa Díaz.")).toBeVisible();
    await browserExpect(dialog.getByRole("link", { name: "Ver Rosa Díaz (se abre en otra pestaña)" })).toBeVisible();
    expect(await phoneOf(carlaId)).toBe("+51977909427");
    await dialog.getByLabel("Celular").fill("977909428");
    await dialog.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByText("Cliente guardado.", { exact: true }).and(page.locator("[data-slot=toast-message]"))).toBeVisible();
    await browserExpect(dialog).toBeHidden();
    await browserExpect(page.getByRole("button", { name: "Editar datos del cliente" })).toBeFocused();
    await browserExpect(page.getByRole("link", { name: "+51 977 909 428" })).toBeVisible();
    expect(await phoneOf(carlaId)).toBe("+51977909428");
  } finally { await cleanupCompany(email); }
});

test("seller opens the customer from an order with Ver cliente", async ({ page }) => {
  const email = `customers-view-${randomUUID()}@example.test`;
  try {
    const { carlaId, orderId } = await sectionFixture(page, email);
    await page.goto(`/es-PE/orders/${orderId}`);
    await page.getByRole("link", { name: "Ver cliente Carla Ríos" }).click();
    await browserExpect(page).toHaveURL(new RegExp(`/customers/${carlaId}$`));
    await browserExpect(page.getByRole("heading", { name: "Carla Ríos" })).toBeVisible();
  } finally { await cleanupCompany(email); }
});
