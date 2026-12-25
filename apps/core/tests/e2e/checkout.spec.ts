import { readFileSync } from "node:fs";
import { createOrderApi } from "@mobile/features/orders/infrastructure/order-api";
import { ok, err } from "@shared/functional";
import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { browserExpect, chooseOption, expect, openOptions, prepareVerifiedCompany, publishCatalog, storeUrl, subdomainOf, test, waitForReactHydration } from "@core/tests/e2e/fixtures";
import { seedWalletMethod } from "@core/tests/support/payment-method-seed";
import { deliverySettings } from "@core/src/features/delivery-settings";
import { deleteAgencies, insertAgency, seededCatalogId, withCatalogAdmin } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { orders } from "@core/src/features/orders/composition";
import { parseRatedDeliverySelection } from "@core/src/features/orders/domain/order-state-machine";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import type { CompanyId, ContactId, OrderId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { chooseDistrict, chooseDistrictInProvince, expectDistrict } from "@core/tests/e2e/district-combobox";
import { copyOrderLink, orderTotal } from "@core/tests/e2e/order-view-helpers";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";
import { replacementOf } from "@core/src/features/orders/application/set-delivery";

function requestLogs(requestId: string) {
  return readFileSync("test-results/server.jsonl", "utf8").trim().split("\n")
    .flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } })
    .filter((event) => event.requestId === requestId);
}

async function fixture(prefill: "none" | "phone" | "full" = "none", enabled = true, assigned = true) {
  const companyId = randomUUID() as CompanyId;
  const userId = randomUUID() as UserId;
  const orderId = randomUUID() as OrderId;
  const contactId = randomUUID() as ContactId;
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Tienda del checkout", country: "PE" } });
    await systemPrisma.user.create({ data: { id: userId, name: "Seller", email: `${userId}@example.test`, companyId, companyRole: "admin" } });
    const variant = { id: (await seedProduct({ name: "Cuaderno", variants: [{ attributes: { Color: "Azul" }, salePrice: 10, stock: 3 }] })).variantIds[0] };
    if (prefill !== "none") await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "1@lid", whatsappLid: "2@lid" } });
    const created = await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId, items: [{ variantId: variant.id as VariantId, quantity: 1 as PositiveInteger }] }, { companyId, userId });
    if (!created.success) throw new Error("Order fixture failed");
    if (prefill !== "none") await prisma.orderBuyer.create({ data: { orderId, contactId, name: prefill === "full" ? "Anterior" : null, phone: "+51987654321" } });
    if (assigned) await prisma.order.update({ where: { id: orderId }, data: { delivery: { method: "home",
      recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } }, destination: { address: "Historical address", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null }, pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
      recordedBy: { kind: "seller", userId } } } });
    // The checkout lives on the brand host; the catalog stays hidden, which the checkout must not care about.
    await prisma.company.update({ where: { id: companyId }, data: { catalogSubdomain: subdomainOf(companyId) } });
    // Orders are born enabled; a legacy row without the timestamp is simulated.
    if (!enabled) await prisma.order.update({ where: { id: orderId }, data: { checkoutEnabledAt: null } });
  });
  return { companyId, userId, orderId, route: `/checkout/${orderId}`, path: storeUrl(subdomainOf(companyId), `/checkout/${orderId}`), host: (route: string) => storeUrl(subdomainOf(companyId), route),
    read: () => withTenantIsolation(companyId, async () => await prisma.order.findUniqueOrThrow({ where: { id: orderId }, include: { buyer: true, payments: true } })),
    cancel: () => withTenantIsolation(companyId, () => orders.cancel(orderId, { companyId, userId })),
    async cleanup() {
      await withTenantIsolation(companyId, async () => {
        await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
        await prisma.contact.deleteMany(); await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
        await prisma.deliveryRate.deleteMany(); await prisma.quotation.deleteMany(); await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZoneProvince.deleteMany(); await prisma.deliveryZoneDepartment.deleteMany();
        await prisma.deliveryOptionAgency.deleteMany(); await prisma.deliveryOption.deleteMany(); await prisma.deliveryZone.deleteMany(); await prisma.companyCourier.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
        await systemPrisma.user.delete({ where: { id: userId } }); await prisma.customer.deleteMany(); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
      });
    },
  };
}

// The hidden input of the home rate Select holds the chosen rate id.
const rateValue = (page: Page) => page.locator("#delivery-rate ~ input");

test("anonymous mobile buyer reviews fixed products, corrects prefilled data and confirms once", async ({ page }) => {
  const f = await fixture("phone");
  const requestId = `checkout-${randomUUID()}`;
  await page.setExtraHTTPHeaders({ "x-request-id": requestId });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    const response = await page.goto(f.path);
    expect(response?.headers()["cache-control"]).toBe("no-store");
    expect(response?.headers()["referrer-policy"]).toBe("no-referrer");
    await browserExpect(page.getByRole("heading", { name: "Pedido #1001" })).toBeVisible();
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("");
    await browserExpect(page.getByLabel("Celular", { exact: true })).toHaveValue("987654321");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await browserExpect(page.getByText("Cuaderno", { exact: true })).toBeVisible();
    await page.getByLabel("Celular", { exact: true }).fill("invalid");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByText("Ingresa tu nombre.")).toBeVisible();
    await browserExpect(page.locator("#phone-error")).toBeVisible();
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+14155552671");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);
    await expect.poll(() => requestLogs(requestId).some((event) => event.event === "http_request_completed" && event.method === "POST" && event.outcome === "confirmed")).toBe(true);
    const logs = requestLogs(requestId);
    expect(logs.filter((event) => event.event === "order_checkout_confirmed")).toEqual([
      expect.objectContaining({ requestId, companyId: f.companyId, orderNumber: 1001, operation: "confirm_checkout" }),
    ]);
    for (const secret of [f.orderId, "+14155552671", "Tienda del checkout"]) expect(JSON.stringify(logs)).not.toContain(secret);
    const stored = await f.read();
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+14155552671" });
    expect(stored.payments).toEqual([]);
    expect(stored.stockDeducted).toBe(false);
    await page.goto(f.path);
    await browserExpect(page.getByRole("heading", { name: "Cómo pagar", exact: true })).toBeVisible();
    const replay = await page.request.post(f.path, { maxRedirects: 0, data: { delivery: { kind: "keep" }, buyer: { name: "Replacement", phone: "+51999999999" }, expectedTotal: { amount: 1, currency: "USD" } } });
    expect(replay.status()).toBe(302);
    expect(replay.headers().location).toBe(f.route);
    expect(await f.read()).toEqual(stored);
    await f.cancel();
    await page.goto(f.path);
    await browserExpect(page.getByRole("heading", { name: "Pedido cancelado", exact: true })).toBeVisible();
  } finally { await f.cleanup(); }
});

test("changed total preserves buyer input and needs an explicit new confirmation", async ({ page }) => {
  const f = await fixture();
  const requestId = `checkout-${randomUUID()}`;
  await page.setExtraHTTPHeaders({ "x-request-id": requestId });
  try {
    await page.goto(f.path);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await withTenantIsolation(f.companyId, async () => {
      await prisma.order.update({ where: { id: f.orderId }, data: { total: 12, deliveryCost: 2, deliveryCharge: 2,
        delivery: { method: "home", recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } }, destination: { address: "Address", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null }, pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId: f.userId } } } });
    });
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("El total cambió");
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Ana");
    await browserExpect(page.getByLabel("Celular", { exact: true })).toHaveValue("987654321");
    await browserExpect(page.getByText("S/ 12.00", { exact: true })).toBeVisible();
    expect((await f.read()).checkoutConfirmedAt).toBeNull();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).total.toNumber()).toBe(12);
    await expect.poll(() => requestLogs(requestId).filter((event) => event.event === "http_request_completed" && event.method === "POST" && event.operation !== "lookup_checkout_customer").map((event) => event.outcome))
      .toEqual(["total_changed", "confirmed"]);
    expect(requestLogs(requestId).filter((event) => event.event === "order_checkout_confirmed")).toHaveLength(1);
    expect(JSON.stringify(requestLogs(requestId))).not.toContain(f.orderId);
  } finally { await f.cleanup(); }
});

test("public links hide unavailable orders and show cancellation received during submission", async ({ page }) => {
  const f = await fixture("full");
  const disabled = await fixture("none", false);
  try {
    // Hidden catalog: only an order of the host's own company opens; anything else is the host's «Catálogo no disponible», revealing nothing.
    for (const path of [f.host("/checkout/bad"), f.host("/checkout/bad/1001"), f.host(`/checkout/${randomUUID()}`), f.host(`/checkout/${disabled.orderId}`), f.host(`/checkout/${f.companyId}/${f.orderId}`)]) {
      expect((await page.goto(path))?.status()).toBe(404);
      await browserExpect(page.getByRole("heading", { name: "Catálogo no disponible" })).toBeVisible();
      await browserExpect(page.getByText("Cuaderno")).toHaveCount(0);
    }
    expect((await page.goto(disabled.path))?.status()).toBe(404);
    await browserExpect(page.getByRole("heading", { name: "Enlace no disponible" })).toBeVisible();
    // Published catalog: the checkout's own «no disponible» state, the same for a missing order and another company's.
    await publishCatalog(f.companyId);
    for (const path of [f.host("/checkout/bad"), f.host("/checkout/bad/1001"), f.host(`/checkout/${randomUUID()}`), f.host(`/checkout/${disabled.orderId}`), f.host(`/checkout/${f.companyId}/${f.orderId}`), disabled.path]) {
      expect((await page.goto(path))?.status()).toBe(404);
      await browserExpect(page.getByRole("heading", { name: "Enlace no disponible" })).toBeVisible();
      await browserExpect(page.getByText("Cuaderno")).toHaveCount(0);
    }
    // The app host no longer serves the checkout.
    expect((await page.goto(`/checkout/${f.orderId}`))?.status()).toBe(404);
    await page.goto(f.path);
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Anterior");
    await f.cancel();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Pedido cancelado", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toHaveCount(0);
    expect((await f.read()).checkoutConfirmedAt).toBeNull();
  } finally { await f.cleanup(); await disabled.cleanup(); }
});

test("failed network requests recover pending orders and lost responses recover committed confirmations", async ({ page }) => {
  const f = await fixture();
  const requestId = `checkout-${randomUUID()}`;
  await page.setExtraHTTPHeaders({ "x-request-id": requestId });
  try {
    await page.goto(f.path);
    await waitForHydration(page);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.route("**/checkout/**", async (route) => {
      if (route.request().method() === "POST" && !route.request().postData()?.includes("lookup_customer")) await route.abort("failed");
      else await route.continue();
    });
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "No se pudo cargar el pedido" })).toBeVisible();
    expect((await f.read()).checkoutConfirmedAt).toBeNull();
    await page.unrouteAll();
    await page.getByRole("link", { name: "Reintentar" }).click();
    await waitForHydration(page);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.route("**/checkout/**", async (route) => {
      if (route.request().method() === "POST" && !route.request().postData()?.includes("lookup_customer")) { await route.fetch(); await route.abort("failed"); }
      else await route.continue();
    });
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "No se pudo cargar el pedido" })).toBeVisible();
    const persisted = await f.read();
    expect(persisted.checkoutConfirmedAt).not.toBeNull();
    await page.unrouteAll();
    await page.getByRole("link", { name: "Reintentar" }).click();
    await browserExpect(page.getByRole("heading", { name: "Cómo pagar", exact: true })).toBeVisible();
    expect(await f.read()).toEqual(persisted);
    await expect.poll(() => requestLogs(requestId).filter((event) => event.event === "order_checkout_confirmed").length).toBe(1);
    expect(requestLogs(requestId)).toContainEqual(expect.objectContaining({ event: "http_request_completed", method: "POST", outcome: "confirmed" }));
    expect(JSON.stringify(requestLogs(requestId))).not.toContain(f.orderId);
  } finally { await page.unrouteAll(); await f.cleanup(); }
});

test("a lookup lost on the network fills nothing, keeps the form and the buyer still confirms", async ({ page }) => {
  const f = await fixture();
  await withTenantIsolation(f.companyId, async () => {
    await prisma.customer.create({ data: { id: randomUUID(), createdAt: new Date(), name: "Carla Ríos", phone: "+51977909427", documentType: "national_id", documentNumber: "45678912" } });
  });
  let lookups = 0;
  try {
    await page.goto(f.path);
    await waitForHydration(page);
    await page.route("**/checkout/**", async (route) => {
      if (route.request().method() === "POST" && route.request().postData()?.includes("lookup_customer")) { lookups++; await route.abort("failed"); }
      else await route.continue();
    });
    await page.getByLabel("Número", { exact: true }).fill("45678912");
    await page.getByLabel("Nombre", { exact: true }).click();
    await expect.poll(() => lookups).toBe(1);
    // «Buscando tus datos…» empties once the failed lookup has settled.
    await browserExpect(page.locator("#buyer-lookup-status")).toHaveText("");
    await browserExpect(page.getByRole("heading", { name: "No se pudo cargar el pedido" })).toHaveCount(0);
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("");
    await browserExpect(page.getByLabel("Celular", { exact: true })).toHaveValue("");
    await page.getByLabel("Nombre", { exact: true }).fill("Carla R.");
    await page.getByLabel("Celular", { exact: true }).fill("+51977909427");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).checkoutConfirmedAt).not.toBeNull();
  } finally { await page.unrouteAll(); await f.cleanup(); }
});

test("seller copies a stable link and sees buyer confirmation separately from payment", async ({ page }) => {
  const email = `checkout-seller-${randomUUID()}@example.test`;
  const companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Seller checkout", country: "PE" });
  const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`, viewport: { width: 390, height: 844 } });
  try {
    const product = await withTenantIsolation(companyId, async () => productEditing.create({ name: "Producto compartido", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller()));
    if (!product.success) throw new Error("Product fixture failed");
    const variantId = await withTenantIsolation(companyId, async () => (await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } })).id);
    const firstId = randomUUID();
    const orderId = randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: firstId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
    await withTenantIsolation(companyId, async () => { await prisma.company.update({ where: { id: companyId }, data: { nextOrderNumber: 10000n } }); });
    expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
    await withTenantIsolation(companyId, async () => {
      const stored = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
      await prisma.order.update({ where: { id: orderId }, data: { delivery: { method: "home", recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } },
        destination: { address: "Historical address", country: "PE", districtCode: "150101", district: "Lima", province: "Lima", department: "Lima", instructions: null }, pricing: { quotationId: randomUUID(), rateId: randomUUID(), optionId: randomUUID(), settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null }, recordedBy: { kind: "seller", userId: stored.sellerId } } } });
    });
    // Without a subdomain the card guides to the store link instead of showing one.
    await page.goto(`/es-PE/orders/${orderId}`);
    await browserExpect(page.getByRole("button", { name: "Copiar enlace", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Elegir link de la tienda", exact: true }).click();
    await browserExpect(page).toHaveURL(/\/es-PE\/settings\/store-appearance#catalog-publication$/);
    await withTenantIsolation(companyId, async () => { await prisma.company.update({ where: { id: companyId }, data: { catalogSubdomain: subdomainOf(companyId) } }); });
    await page.goto(`/es-PE/orders/${orderId}`);
    await browserExpect(page.getByRole("heading", { name: "Pedido #10000" })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Obtener enlace", exact: true })).toHaveCount(0);
    const copied = await copyOrderLink(page);
    expect(copied).toBe(storeUrl(subdomainOf(companyId), `/checkout/${orderId}`));
    const mobileApi = createOrderApi(async (path, init) => {
      const response = await page.request.fetch(path, { method: init?.method ?? "GET" });
      const body: unknown = await response.json();
      return response.ok() ? ok(body) : err({ code: "API_ERROR", message: "Order request failed", http: { status: response.status(), body } });
    });
    expect(await mobileApi.enableCheckout(orderId)).toEqual(ok({ url: copied }));
    const buyerPage = await buyer.newPage();
    await buyerPage.goto(copied);
    await buyerPage.getByLabel("Nombre", { exact: true }).fill("Ana");
    await buyerPage.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await buyerPage.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(buyerPage.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect(await mobileApi.getAggregate(orderId)).toMatchObject({ data: { number: 10000, buyer: { name: "Ana" }, checkoutConfirmedAt: expect.any(String), paymentStatus: "pending" } });
    expect(await mobileApi.listAggregates({ page: 1, customer: "all" })).toMatchObject({ data: { total: 2, items: expect.arrayContaining([expect.objectContaining({ number: 10000, checkoutConfirmedAt: expect.any(String) })]) } });
    await page.reload();
    await browserExpect(page.locator("#order-customer")).toContainText("Ana");
    await browserExpect(page.getByText("Se puede enviar cuando haya un pago confirmado.")).toBeVisible();
    await browserExpect(orderTotal(page)).toHaveText("S/ 10.00");
    await page.goto("/es-PE/orders");
    const table = page.getByRole("table", { name: "Órdenes" });
    await browserExpect(table.getByRole("link", { name: "Pedido #10000" })).toBeVisible();
    await browserExpect(table.getByRole("link", { name: "Pedido #1001" })).toBeVisible();
    // The list no longer shows the buyer's confirmation; the order detail does.
    await browserExpect(table.getByText(/Confirmado por el comprador|Pendiente de confirmación/)).toHaveCount(0);
  } finally {
    await buyer.close();
    await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.customer.deleteMany(); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("old links remain usable for paid, shipped and delivered orders", async ({ page }) => {
  for (const state of ["paid", "shipped", "delivered"] as const) {
    const f = await fixture();
    try {
      await withTenantIsolation(f.companyId, async () => {
        const context = { companyId: f.companyId, userId: f.userId };
        expect(await orders.registerPayment({ orderId: f.orderId, paymentId: randomUUID() as PaymentId,
          amount: { amount: 10, currency: "PEN" }, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false }, context)).toMatchObject({ success: true });
        if (state !== "paid") expect(await orders.ship(f.orderId, context)).toMatchObject({ success: true });
        if (state === "delivered") expect(await orders.deliver(f.orderId, context)).toMatchObject({ success: true });
        await prisma.order.update({ where: { id: f.orderId }, data: { checkoutEnabledAt: new Date("2000-01-01") } });
        expect(await orders.enableCheckout(f.orderId, context)).toMatchObject({ data: { url: f.path } });
      });
      const before = await f.read();
      await page.goto(f.path);
      await page.getByLabel("Nombre", { exact: true }).fill("Ana");
      await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
      await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
      await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
      const after = await f.read();
      expect(after.payments).toEqual(before.payments);
      expect(after.deliveryStatus).toBe(before.deliveryStatus);
      expect(after.stockDeducted).toBe(before.stockDeducted);
      expect(after.checkoutEnabledAt).toEqual(before.checkoutEnabledAt);
    } finally { await f.cleanup(); }
  }
});

test("pending submit is disabled and browser history cannot reopen confirmed buyer editing", async ({ page }) => {
  const f = await fixture();
  const intercepted = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let submissions = 0;
  try {
    await page.goto(f.path);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.route("**/checkout/**", async (route) => {
      if (route.request().method() === "POST" && !route.request().postData()?.includes("lookup_customer")) { submissions++; intercepted.resolve(); await release.promise; }
      await route.continue();
    });
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await intercepted.promise;
    await browserExpect(page.getByRole("button", { name: "Confirmando…", exact: true })).toBeDisabled();
    await page.getByRole("button", { name: "Confirmando…", exact: true }).evaluate((button: HTMLButtonElement) => button.click());
    release.resolve();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect(submissions).toBe(1);
    await page.goto(f.host("/checkout/unavailable"));
    await page.goBack();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    await browserExpect(page.getByRole("textbox")).toHaveCount(0);
  } finally { release.resolve(); await page.unrouteAll({ behavior: "wait" }); await f.cleanup(); }
});

test("buyer selects a district rate, preserves the form on price conflict and continues to payment", async ({ page }) => {
  const f = await fixture("none", true, false);
  // The longest name a rate may have: the list wraps it, the closed control keeps one line.
  const rateName = "Motorizado a domicilio para Lima Metropolitana ".repeat(3).slice(0, 120).trim().padEnd(120, "s");
  const quoted: string[] = [];
  page.on("request", request => { if (request.url().endsWith("/api/quotations")) quoted.push(request.postData() ?? ""); });
  try {
    const zones = await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      const saved = await deliverySettings.saveZones({ expectedVersion: 0, zones: [8, 8].map(amount => ({ kind: "new", name: "Zone", enabled: true, districtCodes: ["150122"],
        options: [{ kind: "new", method: "home", name: rateName, enabled: true, price: { amount, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] })) }, access);
      if (!saved.success) throw new Error(saved.error.message);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } }, access)).success).toBe(true);
      return saved.data.zones;
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(f.path);
    // The store covers only Miraflores: the three levels arrive filled, the notice says so and the quotation starts without a pick.
    await expectDistrict(page, "150122");
    await browserExpect(page.getByRole("combobox", { name: "Departamento", exact: true })).toHaveValue("Lima");
    await browserExpect(page.getByRole("combobox", { name: "Provincia", exact: true })).toHaveValue("Lima");
    await browserExpect(page.getByText("Completamos automáticamente los campos que tienen una sola opción.")).toBeVisible();
    // Departamento and Provincia keep two columns on the phone, inside the screen.
    const [department, province] = [await page.getByRole("combobox", { name: "Departamento", exact: true }).boundingBox(), await page.getByRole("combobox", { name: "Provincia", exact: true }).boundingBox()];
    expect(Math.abs(department!.y - province!.y), "same row").toBeLessThan(2);
    expect(department!.x + department!.width, "no overlap").toBeLessThanOrEqual(province!.x);
    expect(province!.x + province!.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(2);
    // Taller than one line of text.
    expect((await options.nth(0).boundingBox())!.height).toBeGreaterThan(48);
    await options.nth(0).click();
    const firstRateId = await rateValue(page).inputValue();
    await chooseOption(page, "Tarifa de envío", 1);
    await browserExpect(rateValue(page)).not.toHaveValue(firstRateId);
    await chooseOption(page, "Tarifa de envío", 0);
    await browserExpect(rateValue(page)).toHaveValue(firstRateId);
    // The closed control keeps one line, with the price whole inside it.
    const control = page.getByRole("combobox", { name: "Tarifa de envío", exact: true });
    expect(await control.evaluate(element => element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth)).toBe(true);
    const [controlBox, priceBox] = [await control.boundingBox(), await control.getByText(/8[.,]00/).boundingBox()];
    expect(priceBox!.x + priceBox!.width).toBeLessThanOrEqual(controlBox!.x + controlBox!.width);
    expect(quoted).toHaveLength(1);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await browserExpect(page.getByLabel("Otra persona recibe el pedido")).not.toBeChecked();
    await page.getByLabel("País del teléfono").first().click();
    await page.getByRole("option", { name: /^PE \+51/ }).click();
    await page.getByLabel("Celular", { exact: true }).fill("977 909 427");
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveCount(0);
    await page.getByLabel("Dirección de entrega").fill("Street 123");
    await page.getByLabel("Indicaciones de entrega").fill("Door 3");
    await browserExpect(page.getByText("Subtotal de productos", { exact: true }).locator("..")).toContainText(/10[.,]00/);
    await browserExpect(page.locator("dl").getByText("Entrega", { exact: true }).locator("..")).toContainText(/8[.,]00/);
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/18[.,]00/);
    expect(quoted).toHaveLength(1);
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: "test-results/checkout-delivery-mobile.png", fullPage: true });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: "test-results/checkout-delivery-desktop.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await withTenantIsolation(f.companyId, async () => {
      expect((await deliverySettings.saveZones({ expectedVersion: 2, zones: zones.map(zone => ({ kind: "existing", id: zone.id,
        name: zone.name, enabled: true, districtCodes: zone.districtCodes,
        options: zone.options.map(option => ({ kind: "existing", id: option.id, method: "home", name: option.name, enabled: true, price: { amount: 10, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null })) })) }, { companyId: f.companyId, userId: f.userId })).success).toBe(true);
    });
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("El total cambió");
    // The chosen option stays chosen. The new price only shows once the new quotation arrives, so these cannot pass during the reload.
    await browserExpect(page.locator("dl").getByText("Entrega", { exact: true }).locator("..")).toContainText(/10[.,]00/);
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/20[.,]00/);
    await browserExpect(rateValue(page)).not.toHaveValue("");
    await browserExpect(rateValue(page)).not.toHaveValue(firstRateId);
    await browserExpect(page.getByLabel("Dirección de entrega")).toHaveValue("Street 123");
    await browserExpect(page.getByLabel("Indicaciones de entrega")).toHaveValue("Door 3");
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Ana");
    expect((await f.read()).checkoutConfirmedAt).toBeNull();
    expect(quoted).toHaveLength(2);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    await browserExpect(page.getByText("Total del pedido", { exact: true }).locator("..")).toContainText(/20[.,]00/);
    await browserExpect(page.getByText("Monto a pagar", { exact: true }).locator("..")).toContainText(/20[.,]00/);
    const stored = await f.read();
    expect(stored.total.toNumber()).toBe(20);
    expect(stored.deliveryCharge.toNumber()).toBe(10);
    expect(stored.delivery).toMatchObject({ method: "home", recordedBy: { kind: "buyer" }, destination: { districtCode: "150122", address: "Street 123" },
      recipient: { name: "Ana", phone: "+51977909427" } });
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+51977909427" });
    expect(stored.payments).toEqual([]);
    expect(stored.stockDeducted).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await f.cleanup(); }
});

test("buyer of a store covering province Lima sees Lima preselected, picks Miraflores and confirms home delivery", async ({ page }) => {
  const f = await fixture("none", true, false);
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0, zones: [{ kind: "new", name: "Lima Metropolitana", enabled: true, provinceCodes: ["1501"], districtCodes: [],
        options: [{ kind: "new", method: "home", name: "Motorizado", enabled: true, price: { amount: 10, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    });
    await page.goto(f.path);
    await browserExpect(page.getByRole("combobox", { name: "Departamento", exact: true })).toBeEnabled();
    await browserExpect(page.getByRole("combobox", { name: "Departamento", exact: true })).toHaveValue("Lima");
    await browserExpect(page.getByRole("combobox", { name: "Provincia", exact: true })).toHaveValue("Lima");
    await browserExpect(page.getByText("Completamos automáticamente los campos que tienen una sola opción.")).toBeVisible();
    await browserExpect(page.getByText("Solo aparecen los lugares donde la tienda entrega", { exact: false })).toBeVisible();
    await page.getByRole("combobox", { name: "Distrito", exact: true }).fill("Huamantanga");
    await browserExpect(page.getByText("Ningún distrito de la lista coincide. Revisa cómo lo escribiste.")).toBeVisible();
    await chooseDistrictInProvince(page, "150122");
    await browserExpect(page.getByText("Completamos automáticamente los campos que tienen una sola opción.")).toHaveCount(0);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await options.nth(0).click();
    await page.getByLabel("Dirección de entrega").fill("Street 123");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).delivery).toMatchObject({ method: "home", destination: { districtCode: "150122", address: "Street 123" } });
  } finally { await f.cleanup(); }
});

test("buyer pickup confirms explicit zero without district or quotation", async ({ page }) => {
  const f = await fixture("none", true, false);
  let quotations = 0;
  page.on("request", request => { if (request.url().endsWith("/api/quotations")) quotations++; });
  try {
    await withTenantIsolation(f.companyId, async () => {
      expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: false }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } }, { companyId: f.companyId, userId: f.userId })).success).toBe(true);
    });
    await page.goto(f.path);
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await browserExpect(page.getByText("Pickup address", { exact: true })).toBeVisible();
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    const before = await f.read();
    const missingDelivery = await page.request.post(f.path, { data: {
      buyer: { name: "Bypass", phone: "+51987654321" }, expectedTotal: { amount: 10, currency: "PEN" },
    } });
    expect(missingDelivery.status()).toBe(422);
    expect(await f.read()).toEqual(before);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.total.toNumber()).toBe(10);
    expect(stored.deliveryCharge.toNumber()).toBe(0);
    expect(stored.delivery).toMatchObject({ method: "store", recordedBy: { kind: "buyer" }, settingsVersion: 1,
      recipient: { name: "Recipient", phone: "+51999999999" } });
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+51987654321" });
    expect(stored.delivery).not.toHaveProperty("pricing");
    expect(quotations).toBe(0);
  } finally { await f.cleanup(); }
});

test("buyer pickup with nobody else receiving saves the buyer, typed in national format, as the recipient", async ({ page }) => {
  const f = await fixture("none", true, false);
  try {
    await withTenantIsolation(f.companyId, async () => {
      expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: false }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: null } } }, { companyId: f.companyId, userId: f.userId })).success).toBe(true);
    });
    await page.goto(f.path);
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("977 909 427");
    await browserExpect(page.getByLabel("País del teléfono")).toHaveText(/^PE \+51/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+51977909427" });
    expect(stored.delivery).toMatchObject({ method: "store", recipient: { name: "Ana", phone: "+51977909427" } });
  } finally { await f.cleanup(); }
});

async function saveRecipient(f: Awaited<ReturnType<typeof fixture>>, name: string, phone: string) {
  await withTenantIsolation(f.companyId, async () => {
    const order = await prisma.order.findUniqueOrThrow({ where: { id: f.orderId } });
    await prisma.order.update({ where: { id: f.orderId }, data: { delivery: { ...(order.delivery as object), recipient: { name, phone, identity: { kind: "absent" } } } } });
  });
}

test("a kept delivery saved for someone else opens with the check ticked and keeps the recipient the buyer confirms", async ({ page }) => {
  const f = await fixture("full");
  try {
    await saveRecipient(f, "Recipient", "+51999999999");
    await page.goto(f.path);
    await browserExpect(page.getByRole("radiogroup", { name: "Forma de entrega" }).locator('input[value="keep"]')).toBeChecked();
    await browserExpect(page.getByLabel("Otra persona recibe el pedido")).toBeChecked();
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Recipient");
    await browserExpect(page.getByLabel("Celular de quien recibe")).toHaveValue("999999999");
    await browserExpect(page.getByText("Recibe: Recipient · +51999999999")).toBeVisible();
    await page.getByLabel("Nombre de quien recibe").fill("Luis");
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+51987654321" });
    expect(stored.delivery).toMatchObject({ method: "home", recipient: { name: "Luis", phone: "+51999999999" }, destination: { address: "Historical address" } });
  } finally { await f.cleanup(); }
});

test("a kept delivery saved for the buyer opens unticked and follows the buyer's corrected data", async ({ page }) => {
  const f = await fixture("full");
  try {
    await saveRecipient(f, "Anterior", "+51987654321");
    await page.goto(f.path);
    await browserExpect(page.getByLabel("Otra persona recibe el pedido")).not.toBeChecked();
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveCount(0);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("977 909 427");
    await browserExpect(page.getByText("Recibe: Ana · +51977909427")).toBeVisible();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.buyer).toMatchObject({ name: "Ana", phone: "+51977909427" });
    expect(stored.delivery).toMatchObject({ method: "home", recipient: { name: "Ana", phone: "+51977909427" }, destination: { address: "Historical address" } });
  } finally { await f.cleanup(); }
});

test("the recipient check sits beside its label and shows a checked state that differs from the unchecked one", async ({ page }) => {
  const f = await fixture("none", true, false);
  try {
    await withTenantIsolation(f.companyId, async () => {
      expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: false }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: null } } }, { companyId: f.companyId, userId: f.userId })).success).toBe(true);
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(f.path);
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    const check = page.getByLabel("Otra persona recibe el pedido");
    const label = page.locator('label[for="other-recipient"]');
    const box = await check.boundingBox();
    const text = await label.boundingBox();
    expect(Math.abs((box?.y ?? 0) - (text?.y ?? 99)) < 12).toBe(true);
    expect((box?.x ?? 0) + (box?.width ?? 0) <= (text?.x ?? 0) + 1).toBe(true);
    const color = (target: typeof check) => target.evaluate(node => { const style = getComputedStyle(node); return `${style.backgroundColor}|${style.borderColor}`; });
    const unchecked = await color(check);
    await check.check();
    await expect.poll(() => color(check)).not.toBe(unchecked);
  } finally { await f.cleanup(); }
});


type ZoneOption = Readonly<{ name: string; price: number | null; agencyIds?: readonly string[]; atDestination?: boolean; extraFee?: Readonly<{ name: string; amount: number; payment: "prepaid" | "at_destination" }> }>;
type AgencyZone = Readonly<{ districtCodes: readonly string[]; options: readonly ZoneOption[] }>;

/** One zone per entry; an option with agencyIds is an agency option, any other is a home option. */
async function configureDelivery(f: Awaited<ReturnType<typeof fixture>>, zones: readonly AgencyZone[], home = false) {
  await withTenantIsolation(f.companyId, async () => {
    const access = { companyId: f.companyId, userId: f.userId };
    expect((await deliverySettings.save({ expectedVersion: 0, home: { enabled: home }, agency: { enabled: true },
      store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    expect((await deliverySettings.saveZones({ expectedVersion: 1, zones: zones.map((zone, index) => ({ kind: "new" as const, name: `Zone ${index}`, enabled: true,
      districtCodes: [...zone.districtCodes], options: zone.options.map(option => option.agencyIds
        ? { kind: "new" as const, method: "agency" as const, name: option.name, enabled: true, price: option.price === null ? null : { amount: option.price, currency: "PEN" as const }, deliveryPayment: option.atDestination ? "at_destination" as const : "prepaid" as const, extraFee: option.extraFee ? { name: option.extraFee.name, amount: { amount: option.extraFee.amount, currency: "PEN" as const }, payment: option.extraFee.payment } : null, agencyIds: [...option.agencyIds] }
        : { kind: "new" as const, method: "home" as const, name: option.name, enabled: true, price: option.price === null ? null : { amount: option.price, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null }) })) }, access)).success).toBe(true);
  });
}

/** Typing before hydration is wiped when React hydrates; «Confirmar pedido» stays disabled until the client sets the delivery draft. */
async function waitForHydration(page: Page) {
  await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeEnabled();
}

async function pickDistrict(page: Page, _department: string, _province: string, district: string) {
  await chooseDistrict(page, district);
}

async function fillRecipient(page: Page, document?: string) {
  await page.getByLabel("Nombre", { exact: true }).fill("Ana");
  await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
  await page.getByLabel("Otra persona recibe el pedido").check();
  await page.getByLabel("Nombre de quien recibe").fill("Recipient");
  await page.getByLabel("Celular de quien recibe").fill("+51999999999");
  if (document) await page.getByLabel("Documento de quien recibe", { exact: true }).fill(document);
}

const mode = (page: Page, value: string) => page.getByRole("radiogroup", { name: "Forma de entrega" }).locator(`input[value="${value}"]`);
const agencyRadios = (page: Page) => page.getByRole("radiogroup", { name: "Agencia de destino" }).getByRole("radio");
const agencyOptions = (page: Page) => page.getByRole("radiogroup", { name: "Agencia de destino" }).locator("label");
const agencyRadio = (page: Page, id: string) => page.getByRole("radiogroup", { name: "Agencia de destino" }).locator(`[role="radio"][value="${id}"]`);
const dayButtons = (page: Page) => page.locator(`[aria-labelledby="delivery-day-label"]`).getByRole("radio");

test("buyer in Cayma chooses Envío a agencia, picks the cheaper Cayma agency and reaches payment with courier and agency in the snapshot", async ({ page }) => {
  const f = await fixture("none", true, false);
  const [shalom, olva] = [await seededCatalogId("shalom"), await seededCatalogId("olva")];
  const agencies = await Promise.all([insertAgency({ courierId: shalom, name: "Agencia Cayma", districtCode: "040103" }),
    insertAgency({ courierId: shalom, name: "Agencia Yanahuara", districtCode: "040126" }),
    insertAgency({ courierId: olva, name: "Olva Cayma", districtCode: "040103" })]);
  try {
    await configureDelivery(f, [{ districtCodes: ["040103", "040105"], options: [
      { name: "Shalom", price: 12, agencyIds: [agencies[0], agencies[1]] }, { name: "Olva", price: 10, agencyIds: [agencies[2]] }] }], true);
    await page.goto(f.path);
    // Only agency is covered, so home is not offered and the page opens on agency.
    await browserExpect(mode(page, "agency")).toBeChecked();
    await browserExpect(mode(page, "home")).toHaveCount(0);
    await pickDistrict(page, "04", "0401", "040103");
    const agency = agencyRadios(page);
    await browserExpect(agency).toHaveCount(2);
    await browserExpect(agencyOptions(page).nth(0)).toContainText("Olva Cayma");
    await browserExpect(agencyOptions(page).nth(1)).toContainText("Agencia Cayma");
    await browserExpect(page.getByLabel("Tarifa de envío")).toHaveCount(0);
    await browserExpect(page.getByText("No hay agencias en", { exact: false })).toHaveCount(0);
    await fillRecipient(page, "12345678");
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeDisabled();
    await agencyRadio(page, agencies[2]).check();
    await browserExpect(page.getByLabel("Dirección de entrega", { exact: true })).toHaveCount(0);
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Total a pagar", { exact: true }) })).toContainText(/20[.,]00/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.total.toNumber()).toBe(20);
    expect(stored.deliveryCharge.toNumber()).toBe(10);
    expect(stored.delivery).toMatchObject({ method: "agency", courier: { name: "Olva Courier" },
      agency: { id: agencies[2], name: "Olva Cayma", location: { districtCode: "040103" } },
      recipient: { identity: { kind: "document", documentType: "national_id", document: "12345678" } },
      destination: { districtCode: "040103" }, recordedBy: { kind: "buyer" } });
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("buyer moves from Cayma to Characato, sees the province agencies and switches to home delivery keeping the district", async ({ page }) => {
  const f = await fixture("none", true, false);
  const [shalom, olva] = [await seededCatalogId("shalom"), await seededCatalogId("olva")];
  const agencies = await Promise.all([insertAgency({ courierId: shalom, name: "Agencia Cayma", districtCode: "040103" }),
    insertAgency({ courierId: shalom, name: "Agencia Yanahuara", districtCode: "040126" }),
    insertAgency({ courierId: olva, name: "Olva Cayma", districtCode: "040103" })]);
  // Enough agencies for the list to scroll, as in the province of Lima.
  for (let index = 1; index <= 40; index += 1) agencies.push(await insertAgency({ courierId: shalom, name: `Yanahuara ${index}`, districtCode: "040126" }));
  try {
    await configureDelivery(f, [{ districtCodes: ["040103", "040105"], options: [{ name: "Home", price: 5 },
      { name: "Shalom", price: 12, agencyIds: [agencies[0], agencies[1]] }, { name: "Olva", price: 10, agencyIds: [agencies[2]] }] }], true);
    await page.goto(f.path);
    await mode(page, "agency").check();
    await pickDistrict(page, "04", "0401", "040103");
    const agency = agencyRadios(page);
    await browserExpect(agency).toHaveCount(2);
    await agencyRadio(page, agencies[0]).check();
    await chooseDistrictInProvince(page, "040105");
    await browserExpect(page.getByText("No hay agencias en Characato. Estas son las de la provincia de Arequipa.", { exact: true })).toBeVisible();
    await browserExpect(agency).toHaveCount(43);
    // The rows scroll inside the list: the page ends where its content ends, without blank space below.
    const list = page.locator("[data-store-part=option-group][data-scrollable]");
    expect(await list.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollHeight - document.body.getBoundingClientRect().height)).toBeLessThanOrEqual(1);
    await browserExpect(agencyRadios(page).and(page.locator("[data-state=checked]"))).toHaveCount(0);
    await mode(page, "home").check();
    await expectDistrict(page, "040105");
    await browserExpect(agency).toHaveCount(0);
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await browserExpect(options).toContainText([/5[.,]00/]);
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("buyer without agencies in the department switches to home delivery from the no-agencies message", async ({ page }) => {
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Arequipa", districtCode: "040101" })];
  try {
    await configureDelivery(f, [{ districtCodes: ["040701"], options: [{ name: "Home Mollendo", price: 6 }, { name: "Shalom", price: 12, agencyIds: agencies }] }], true);
    await page.goto(f.path);
    await browserExpect(page.getByRole("combobox", { name: "Departamento", exact: true })).toBeEnabled();
    // Coverage removed after the page loaded: the agency is disabled in the catalog, the page still offers Mollendo and the server answers without agencies.
    await withCatalogAdmin(query => query('UPDATE "DeliveryAgency" SET enabled = false WHERE id = ANY($1::uuid[])', [[...agencies]]));
    await mode(page, "agency").check();
    await expectDistrict(page, "040701");
    await browserExpect(page.getByText("No hay agencias disponibles para envío a Mollendo.", { exact: true })).toBeVisible();
    await browserExpect(agencyRadios(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Cambiar distrito" }).click();
    await browserExpect(page.getByLabel("Distrito", { exact: true })).toBeFocused();
    await page.getByRole("button", { name: "Pasar a Entrega a domicilio" }).click();
    await browserExpect(mode(page, "home")).toBeChecked();
    await expectDistrict(page, "040701");
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await browserExpect(options).toContainText(["Home Mollendo"]);
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("a buyer chooses a nearby agency and a day and the seller reads the arrival date", async ({ page }) => {
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Cayma", districtCode: "040103" })];
  const plan = (dispatchWeekdays: number[], transitDays: number | null) => withTenantIsolation(f.companyId, async () => {
    await prisma.deliveryOption.updateMany({ data: { dispatchWeekdays, transitDays } });
  });
  try {
    await configureDelivery(f, [{ districtCodes: ["040103"], options: [{ name: "Shalom", price: 12, agencyIds: agencies }] }]);
    await plan([1, 2, 3, 4, 5, 6, 7], 2);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040103");
    await fillRecipient(page, "12345678");
    await browserExpect(agencyRadio(page, agencies[0])).toBeChecked();
    await browserExpect(page.getByText("Llega en 2 días", { exact: true })).toBeVisible();
    // Every day of the 14 from tomorrow, the first one selected.
    await browserExpect(dayButtons(page)).toHaveCount(14);
    await browserExpect(dayButtons(page).first()).toBeChecked();
    await dayButtons(page).nth(1).click();
    // The store stops dispatching on fixed days while the checkout is open.
    await plan([], null);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("Este envío ya no tiene día de despacho. Revisa tu entrega y confirma de nuevo.");
    await browserExpect(dayButtons(page)).toHaveCount(0);
    // The new quotation is on screen: restoring the days any sooner could reach it.
    await browserExpect(agencyRadio(page, agencies[0])).toBeChecked();
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Recipient");
    // It adds them back: none is selected until the buyer chooses.
    await plan([1, 2, 3, 4, 5, 6, 7], 2);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toHaveText("La tienda ahora despacha en días fijos. Elige un día de despacho.");
    await browserExpect(dayButtons(page)).toHaveCount(14);
    await browserExpect(dayButtons(page).and(page.locator("[data-state=on]"))).toHaveCount(0);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByText("Elige un día de despacho.", { exact: true })).toBeVisible();
    await dayButtons(page).nth(1).click();
    await browserExpect(page.getByText("Llega aproximadamente el", { exact: false })).toBeVisible();
    // After a later refusal the field is not marked until the buyer tries to confirm again.
    await plan([], null);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(dayButtons(page)).toHaveCount(0);
    // The new quotation is on screen: restoring the days any sooner could reach it.
    await browserExpect(agencyRadio(page, agencies[0])).toBeChecked();
    await plan([1, 2, 3, 4, 5, 6, 7], 2);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(dayButtons(page)).toHaveCount(14);
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeEnabled();
    await browserExpect(page.getByText("Elige un día de despacho.", { exact: true })).toHaveCount(0);
    await dayButtons(page).nth(1).click();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    await browserExpect(page.getByTestId("buyer-details")).toContainText(/Despacho.*llega aprox\./s);
    const stored = await f.read();
    expect(stored).toMatchObject({ deliveryTransitDays: 2 });
    expect(stored.scheduledDispatchDate).not.toBeNull();
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("buyer picks another agency after the seller disables the chosen one before confirming", async ({ page }) => {
  const f = await fixture("none", true, false);
  const shalom = await seededCatalogId("shalom");
  const agencies = await Promise.all([insertAgency({ courierId: shalom, name: "Agencia Cayma", districtCode: "040103" }),
    insertAgency({ courierId: shalom, name: "Agencia Yanahuara", districtCode: "040103" })]);
  try {
    await configureDelivery(f, [{ districtCodes: ["040103"], options: [{ name: "Shalom", price: 12, agencyIds: agencies }] }]);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040103");
    await fillRecipient(page, "12345678");
    const agency = agencyRadios(page);
    await browserExpect(agency).toHaveCount(2);
    await agencyRadio(page, agencies[0]).check();
    await withCatalogAdmin(query => query('UPDATE "DeliveryAgency" SET enabled = false WHERE id = $1', [agencies[0]]));
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toBeVisible();
    await browserExpect(agency).toHaveCount(1);
    await browserExpect(agencyRadio(page, agencies[1])).toBeChecked();
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Recipient");
    await expectDistrict(page, "040103");
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).delivery).toMatchObject({ agency: { id: agencies[1] } });
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("buyer confirms an agency with a prepaid packaging fee and sees it in the summary and total", async ({ page }) => {
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Cayma", districtCode: "040103" })];
  try {
    await configureDelivery(f, [{ districtCodes: ["040103"], options: [{ name: "Shalom", price: 12, agencyIds: agencies, extraFee: { name: "Embalaje", amount: 5, payment: "prepaid" } }] }]);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040103");
    await fillRecipient(page, "12345678");
    await agencyRadio(page, agencies[0]).check();
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Embalaje", { exact: true }) })).toContainText(/5[.,]00/);
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Total a pagar", { exact: true }) })).toContainText(/27[.,]00/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect([stored.deliveryCharge.toNumber(), stored.extraFeeCharge.toNumber(), stored.total.toNumber()]).toEqual([12, 5, 27]);
    expect(stored.delivery).toMatchObject({ pricing: { extraFee: { name: "Embalaje", payment: "prepaid" } } });
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Embalaje", { exact: true }) })).toContainText(/5[.,]00/);
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("a buyer picks a paid-at-destination agency and the total excludes the fee", async ({ page }) => {
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Cayma", districtCode: "040103" })];
  try {
    await configureDelivery(f, [{ districtCodes: ["040103"], options: [{ name: "Shalom", price: 12, agencyIds: agencies, atDestination: true }] }]);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040103");
    await fillRecipient(page, "12345678");
    await agencyRadio(page, agencies[0]).check();
    const delivery = page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Entrega/ }) });
    await browserExpect(delivery).toContainText(/12[.,]00/);
    await browserExpect(delivery).toContainText("Pago en destino");
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Total a pagar", { exact: true }) })).toContainText(/10[.,]00/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect([stored.deliveryCost!.toNumber(), stored.deliveryCharge.toNumber(), stored.total.toNumber()]).toEqual([12, 0, 10]);
    expect(stored.delivery).toMatchObject({ pricing: { deliveryPayment: "at_destination", extraFee: null } });
    await browserExpect(page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Entrega/ }) })).toContainText("Pago en destino");
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});

test("buyer confirms an agency without price, pays and sees La entrega se paga en destino", async ({ page }) => {
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Cayma", districtCode: "040103" })];
  try {
    await configureDelivery(f, [{ districtCodes: ["040103"], options: [{ name: "Shalom", price: null, agencyIds: agencies, atDestination: true }] }]);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040103");
    await fillRecipient(page, "12345678");
    await agencyRadio(page, agencies[0]).check();
    const delivery = page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Entrega/ }) });
    await browserExpect(delivery).toContainText("Se paga en destino");
    await browserExpect(page.locator("dl > div").filter({ has: page.getByText("Total a pagar", { exact: true }) })).toContainText(/10[.,]00/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.deliveryCost).toBeNull();
    expect([stored.deliveryCharge.toNumber(), stored.total.toNumber()]).toEqual([0, 10]);
    await browserExpect(page.locator("dl > div").filter({ has: page.locator("dt", { hasText: /^Entrega/ }) })).toContainText("Se paga en destino");
    await withTenantIsolation(f.companyId, async () => {
      const qrImageId = randomUUID();
      await prisma.image.create({ data: { id: qrImageId, storageKey: `test/${qrImageId}` } });
      await seedWalletMethod("Plin Tienda", { position: 0, provider: "Plin", holder: "Tienda", imageId: qrImageId });
    });
    await page.reload();
    await waitForReactHydration(page, "#receipt");
    const imageId = randomUUID();
    await withTenantIsolation(f.companyId, async () => await prisma.image.create({ data: { id: imageId, storageKey: `test/${imageId}` } }));
    await page.route(`**/api/buyer/orders/${f.orderId}/images`, (route) => route.fulfill({ status: 201, contentType: "application/json",
      body: JSON.stringify({ id: imageId, url: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}/test-images/test%2F${imageId}` }) }));
    await page.getByLabel("Captura del pago").setInputFiles({ name: "pago.png", mimeType: "image/png",
      buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==", "base64") });
    await page.getByRole("button", { name: "Ya pagué" }).click();
    await browserExpect(page.getByRole("heading", { name: "Recibimos tu comprobante" })).toBeVisible();
    await browserExpect(page.getByText("La entrega se paga en destino.")).toBeVisible();
  } finally {
    await withTenantIsolation(f.companyId, async () => { await prisma.payment.deleteMany(); await prisma.companyPaymentMethod.deleteMany(); await prisma.image.deleteMany(); });
    await f.cleanup(); await deleteAgencies(agencies);
  }
});

test("mobile buyer at 390 px confirms Envío a agencia with a province agency", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const f = await fixture("none", true, false);
  const agencies = [await insertAgency({ courierId: await seededCatalogId("shalom"), name: "Agencia Cayma", districtCode: "040103" })];
  try {
    await configureDelivery(f, [{ districtCodes: ["040105"], options: [{ name: "Shalom", price: 12, agencyIds: agencies }] }]);
    await page.goto(f.path);
    await pickDistrict(page, "04", "0401", "040105");
    await browserExpect(page.getByText("No hay agencias en Characato. Estas son las de la provincia de Arequipa.", { exact: true })).toBeVisible();
    await fillRecipient(page, "12345678");
    await browserExpect(agencyRadio(page, agencies[0])).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    expect((await f.read()).delivery).toMatchObject({ method: "agency", agency: { id: agencies[0] }, destination: { districtCode: "040105" } });
  } finally { await f.cleanup(); await deleteAgencies(agencies); }
});


test("buyer waits for a district and recovers a failed quotation without losing the form", async ({ page }) => {
  const f = await fixture("none", true, false);
  let attempts = 0;
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0,
        zones: [{ kind: "new", name: "Home", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    });
    await page.route("**/api/quotations", async route => {
      attempts++;
      if (attempts === 1) return route.abort("failed");
      const response = await route.fetch();
      await hold;
      await route.fulfill({ response });
    });
    await page.goto(f.path);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    const confirm = page.getByRole("button", { name: "Confirmar pedido", exact: true });
    await browserExpect(confirm).toBeDisabled();
    // The only covered district is preselected, so the first quotation starts by itself and fails.
    await browserExpect(page.getByRole("alert")).toContainText("No se pudieron cargar las tarifas. Tus datos siguen aquí.");
    await browserExpect(confirm).toBeDisabled();
    await browserExpect(page.getByText("Gratis", { exact: true })).toHaveCount(0);
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Ana");
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Recipient");
    await page.getByRole("button", { name: "Reintentar tarifas", exact: true }).click();
    await browserExpect(page.getByRole("status").filter({ hasText: "Consultando opciones de envío…" })).toBeVisible();
    await browserExpect(confirm).toBeDisabled();
    release();
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    expect(attempts).toBe(2);
    await options.nth(0).click();
    await page.getByLabel("Dirección de entrega").fill("Street 123");
    await browserExpect(confirm).toBeEnabled();
    await confirm.click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.total.toNumber()).toBe(18);
    expect(stored.delivery).toMatchObject({ recipient: { name: "Recipient" }, destination: { address: "Street 123" } });
    expect(stored.payments).toEqual([]);
  } finally { release(); await page.unrouteAll({ behavior: "wait" }); await f.cleanup(); }
});


test("buyer distinguishes uncovered shipping from an explicit free home rate", async ({ page }) => {
  const f = await fixture("none", true, false);
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0,
        zones: [{ kind: "new", name: "Free home", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 0, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
          { kind: "new", name: "Later removed", enabled: true, districtCodes: ["040110"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 7, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } }, access)).success).toBe(true);
    });
    await page.goto(f.path);
    await browserExpect(page.getByRole("combobox", { name: "Departamento", exact: true })).toBeEnabled();
    // Coverage removed after the page loaded: the seller disables the zone of Arequipa, the page still offers it and the quotation comes back empty.
    await withTenantIsolation(f.companyId, async () => {
      const current = await deliverySettings.getZones({ companyId: f.companyId, userId: f.userId });
      if (!current.success) throw new Error(current.error.message);
      expect((await deliverySettings.saveZones({ expectedVersion: 2, zones: current.data.zones.map(zone => ({ kind: "existing" as const, id: zone.id, name: zone.name, enabled: zone.name === "Free home",
        districtCodes: zone.districtCodes, options: zone.options.map(option => ({ kind: "existing" as const, id: option.id, method: "home" as const, name: option.name, enabled: true, price: option.price, deliveryPayment: option.deliveryPayment, extraFee: option.extraFee })) })) },
        { companyId: f.companyId, userId: f.userId })).success).toBe(true);
    });
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    await chooseDistrict(page, "040110");
    const confirm = page.getByRole("button", { name: "Confirmar pedido", exact: true });
    await browserExpect(page.getByText("No hay opciones de envío para este distrito. Elige otro distrito o recojo en tienda.", { exact: true })).toBeVisible();
    await browserExpect(confirm).toBeDisabled();
    await browserExpect(page.getByLabel("Tarifa de envío")).toHaveCount(0);
    await browserExpect(page.getByText("Gratis", { exact: true })).toHaveCount(0);
    await page.getByRole("radio", { name: "Recojo en tienda · Gratis" }).check();
    await browserExpect(confirm).toBeEnabled();
    await browserExpect(page.getByText("Pickup address", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Door 2", { exact: true })).toBeVisible();
    await page.getByRole("radiogroup", { name: "Forma de entrega" }).locator('input[value="home"]').check();
    await chooseDistrict(page, "150122");
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await browserExpect(options).toContainText(["Gratis"]);
    await options.nth(0).click();
    await page.getByLabel("Dirección de entrega").fill("Street 123");
    await browserExpect(page.getByText("Gratis", { exact: true })).toBeVisible();
    await browserExpect(confirm).toBeEnabled();
    await confirm.click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    await browserExpect(page.getByText("Monto a pagar", { exact: true }).locator("..")).toContainText(/10[.,]00/);
    const stored = await f.read();
    expect(stored.delivery).toMatchObject({ method: "home", destination: { districtCode: "150122" }, pricing: { settingsVersion: 3, deliveryPayment: "prepaid" as const, extraFee: null } });
    expect(stored.total.toNumber()).toBe(10);
    expect(stored.deliveryCharge.toNumber()).toBe(0);
    expect(stored.payments).toEqual([]);
  } finally { await f.cleanup(); }
});


test("buyer keeps the selected district rate when an earlier real quotation arrives late", async ({ page }) => {
  const f = await fixture("none", true, false);
  let release!: () => void;
  let received!: () => void;
  let delivered!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const firstReceived = new Promise<void>(resolve => { received = resolve; });
  const firstDelivered = new Promise<void>(resolve => { delivered = resolve; });
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0, zones: [
        { kind: "new", name: "District A", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
        { kind: "new", name: "District B", enabled: true, districtCodes: ["040110"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 12, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
      ] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    });
    await page.route("**/api/quotations", async route => {
      if (route.request().postDataJSON().destination.districtCode !== "150122") return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      received();
      await hold;
      await route.fulfill({ response });
      delivered();
    });
    await page.goto(f.path);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    await chooseDistrict(page, "150122");
    await firstReceived;
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeDisabled();
    await chooseDistrict(page, "040110");
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await options.nth(0).click();
    const selected = await rateValue(page).inputValue();
    await page.getByLabel("Dirección de entrega").fill("District B street");
    release();
    await firstDelivered;
    await browserExpect(rateValue(page)).toHaveValue(selected);
    await browserExpect(page.getByRole("combobox", { name: "Tarifa de envío", exact: true })).toContainText(/12[.,]00/);
    await expectDistrict(page, "040110");
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/22[.,]00/);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.delivery).toMatchObject({ destination: { districtCode: "040110", address: "District B street" }, pricing: { rateId: selected } });
    expect(stored.total.toNumber()).toBe(22);
  } finally { release(); await page.unrouteAll({ behavior: "wait" }); await f.cleanup(); }
});


test("buyer pickup removes the shipping rate and ignores a quotation still in flight", async ({ page }) => {
  const f = await fixture("none", true, false);
  let attempts = 0;
  let release!: () => void;
  let received!: () => void;
  let delivered!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const heldResponse = new Promise<void>(resolve => { received = resolve; });
  const releasedResponse = new Promise<void>(resolve => { delivered = resolve; });
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0,
        zones: [{ kind: "new", name: "Home", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
        store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } }, access)).success).toBe(true);
    });
    await page.route("**/api/quotations", async route => {
      attempts++;
      if (attempts !== 2) return route.continue();
      const response = await route.fetch();
      expect(response.status()).toBe(201);
      received();
      await hold;
      await route.fulfill({ response });
      delivered();
    });
    await page.goto(f.path);
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    await chooseDistrict(page, "150122");
    const rate = page.getByLabel("Tarifa de envío");
    const options = await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    await options.nth(0).click();
    const originalRate = await rateValue(page).inputValue();
    await page.getByLabel("Dirección de entrega").fill("Original street");
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/18[.,]00/);
    const mode = (value: string) => page.getByRole("radiogroup", { name: "Forma de entrega" }).locator(`input[value="${value}"]`);
    await mode("store").check();
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/10[.,]00/);
    await browserExpect(rate).toHaveCount(0);
    expect(attempts).toBe(1);
    await mode("home").check();
    await heldResponse;
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeDisabled();
    await mode("store").check();
    release();
    await releasedResponse;
    await browserExpect(mode("store")).toBeChecked();
    await browserExpect(rate).toHaveCount(0);
    await browserExpect(page.getByText("Gratis", { exact: true })).toBeVisible();
    await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/10[.,]00/);
    await mode("home").check();
    await browserExpect(rateValue(page)).toHaveValue("");
    await openOptions(page, "Tarifa de envío");
    await browserExpect(options).toHaveCount(1);
    expect(attempts).toBe(3);
    await options.nth(0).click();
    await browserExpect(rateValue(page)).not.toHaveValue(originalRate);
    await browserExpect(page.getByLabel("Dirección de entrega")).toHaveValue("Original street");
    await mode("store").check();
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
    const stored = await f.read();
    expect(stored.delivery).toMatchObject({ method: "store", pickupPoint: { address: "Pickup address" } });
    expect(stored.delivery).not.toHaveProperty("pricing");
    expect(stored.deliveryCharge.toNumber()).toBe(0);
    expect(stored.total.toNumber()).toBe(10);
    expect(attempts).toBe(3);
  } finally { release(); await page.unrouteAll({ behavior: "wait" }); await f.cleanup(); }
});

test("buyer cannot use disabled pickup or confirm pickup disabled after opening checkout", async ({ page }) => {
  const f = await fixture("none", true, false);
  let quotations = 0;
  page.on("request", request => { if (request.url().endsWith("/api/quotations")) quotations++; });
  try {
    await page.goto(f.path);
    const mode = (value: string) => page.getByRole("radiogroup", { name: "Forma de entrega" }).locator(`input[value="${value}"]`);
    await browserExpect(mode("store")).toHaveCount(0);
    const savePickup = (enabled: boolean, expectedVersion: number) => withTenantIsolation(f.companyId, () => deliverySettings.save({
      expectedVersion, home: { enabled: true }, agency: { enabled: false },
      store: enabled ? { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } : { enabled: false, pickupPoint: null },
    }, { companyId: f.companyId, userId: f.userId }));
    expect((await savePickup(true, 0)).success).toBe(true);
    await page.reload();
    await page.getByLabel("Nombre", { exact: true }).fill("Ana");
    await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
    await mode("store").check();
    await page.getByLabel("Otra persona recibe el pedido").check();
    await page.getByLabel("Nombre de quien recibe").fill("Recipient");
    await page.getByLabel("Celular de quien recibe").fill("+51999999999");
    await browserExpect(page.getByText("Pickup address", { exact: true })).toBeVisible();
    const before = await f.read();
    expect((await savePickup(false, 1)).success).toBe(true);
    await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("Revisa la entrega y vuelve a confirmar.");
    await browserExpect(page.getByLabel("Nombre", { exact: true })).toHaveValue("Ana");
    await browserExpect(page.getByLabel("Nombre de quien recibe")).toHaveValue("Recipient");
    expect(await f.read()).toEqual(before);
    expect(quotations).toBe(0);
    await page.reload();
    await browserExpect(mode("store")).toHaveCount(0);
  } finally { await f.cleanup(); }
});

test("buyer keeps a historical rate after its zone changes or replaces it with a current option", async ({ page }) => {
  for (const replace of [false, true]) {
    const f = await fixture("none", true, false);
    try {
      const original = await withTenantIsolation(f.companyId, async () => {
        const access = { companyId: f.companyId, userId: f.userId };
        const saved = await deliverySettings.saveZones({ expectedVersion: 0,
          zones: [{ kind: "new", name: "Original", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 8, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access);
        if (!saved.success) throw new Error(saved.error.message);
        expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false },
          store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
        const quote = await deliverySettings.createQuotation({ companyId: f.companyId, country: "PE", districtCode: "150122", address: null, instructions: null });
        if (!quote.success) throw new Error(quote.error.message);
        const selection = parseRatedDeliverySelection({ method: "home", rateId: quote.data.rates[0].rate.id,
          recipient: { name: "Recipient", phone: "+51999999999", identity: { kind: "absent" } },
          destination: { districtCode: "150122", address: "Historical street", instructions: null } });
        if (!selection.success) throw new Error(selection.error.message);
        expect((await orders.setDelivery(replacementOf({ orderId: f.orderId, delivery: selection.data, expectedPrice: { amount: 8, currency: "PEN" } }), access)).success).toBe(true);
        expect((await deliverySettings.saveZones({ expectedVersion: 2, zones: [
          { kind: "existing", id: saved.data.zones[0].id, name: "Original", enabled: false, districtCodes: ["150122"],
            options: [{ kind: "existing", id: saved.data.zones[0].options[0].id, method: "home", name: "Home", enabled: true, price: { amount: 10, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
          { kind: "new", name: "Current", enabled: true, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 12, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] },
        ] }, access)).success).toBe(true);
        return quote.data.rates[0].rate.id;
      });
      const before = await f.read();
      let quotations = 0;
      const countQuotation = (request: { url: () => string }) => { if (request.url().endsWith("/api/quotations")) quotations++; };
      page.on("request", countQuotation);
      try {
        await page.goto(f.path);
        await browserExpect(page.getByRole("radiogroup", { name: "Forma de entrega" }).locator('input[value="keep"]')).toBeChecked();
        await browserExpect(page.getByText("Historical street, MIRAFLORES", { exact: true })).toBeVisible();
        await browserExpect(page.getByText("Total a pagar", { exact: true }).locator("..")).toContainText(/18[.,]00/);
        expect(quotations).toBe(0);
        await page.getByLabel("Nombre", { exact: true }).fill("Ana");
        await page.getByLabel("Celular", { exact: true }).fill("+51987654321");
        if (replace) {
          await page.getByRole("radiogroup", { name: "Forma de entrega" }).locator('input[value="home"]').check();
          const options = await openOptions(page, "Tarifa de envío");
          await browserExpect(options).toHaveCount(1);
          await browserExpect(options).toContainText([/12[.,]00/]);
          await options.nth(0).click();
          await browserExpect(rateValue(page)).not.toHaveValue(original);
          await browserExpect(page.getByLabel("Dirección de entrega")).toHaveValue("Historical street");
          await page.getByLabel("Dirección de entrega").fill("Replacement street");
          await browserExpect(page.getByLabel("Otra persona recibe el pedido")).toBeChecked();
          await page.getByLabel("Celular de quien recibe").fill("+51999999999");
        }
        await page.getByRole("button", { name: "Confirmar pedido", exact: true }).click();
        await browserExpect(page.getByRole("region", { name: "Pago del pedido", exact: true })).toBeVisible();
        const total = replace ? 22 : 18;
        await browserExpect(page.getByText("Total del pedido", { exact: true }).locator("..")).toContainText(new RegExp(`${total}[.,]00`));
        const stored = await f.read();
        expect(stored.total.toNumber()).toBe(total);
        expect(stored.deliveryCharge.toNumber()).toBe(replace ? 12 : 8);
        if (replace) {
          expect(stored.delivery).toMatchObject({ destination: { address: "Replacement street" } });
          expect(stored.delivery).not.toEqual(before.delivery);
        }
        else expect(stored.delivery).toEqual(before.delivery);
        expect(quotations).toBe(replace ? 1 : 0);
        expect(stored.payments).toEqual([]);
      } finally { page.off("request", countQuotation); }
    } finally { await f.cleanup(); }
  }
});

test("buyer sees the no-method text and cannot confirm when home is on but uncovered and nothing else is offered", async ({ page }) => {
  const f = await fixture("none", true, false);
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0,
        zones: [{ kind: "new", name: "Disabled", enabled: false, districtCodes: ["150122"], options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid" as const, extraFee: null }] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    });
    await page.goto(f.path);
    await browserExpect(page.getByText("No hay modalidades de entrega disponibles. Consulta con la tienda cómo recibir tu pedido.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeDisabled();
  } finally { await f.cleanup(); }
});

test("buyer picks a place whose coverage was removed after load, sees the no-options text, and a reload offers a newly covered Callao", async ({ page }) => {
  const f = await fixture("none", true, false);
  const home = (name: string) => ({ kind: "new" as const, method: "home" as const, name, enabled: true, price: { amount: 5, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null });
  try {
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      expect((await deliverySettings.saveZones({ expectedVersion: 0,
        zones: [{ kind: "new", name: "Miraflores", enabled: true, districtCodes: ["150122"], options: [home("Moto")] },
          { kind: "new", name: "Barranco", enabled: true, districtCodes: ["150104"], options: [home("Moto Barranco")] }] }, access)).success).toBe(true);
      expect((await deliverySettings.save({ expectedVersion: 1, home: { enabled: true }, agency: { enabled: false }, store: { enabled: false, pickupPoint: null } }, access)).success).toBe(true);
    });
    await page.goto(f.path);
    // Two covered districts, so nothing is preselected and the buyer's pick is what quotes.
    await browserExpect(page.getByRole("combobox", { name: "Distrito", exact: true })).toBeEnabled();
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      const current = await deliverySettings.getZones(access);
      if (!current.success) throw new Error(current.error.message);
      expect((await deliverySettings.saveZones({ expectedVersion: 2, zones: current.data.zones.map(zone => ({ kind: "existing" as const, id: zone.id, name: zone.name, enabled: zone.name === "Barranco",
        districtCodes: zone.districtCodes, options: zone.options.map(option => ({ kind: "existing" as const, id: option.id, method: "home" as const, name: option.name, enabled: true, price: option.price, deliveryPayment: option.deliveryPayment, extraFee: option.extraFee })) })) }, access)).success).toBe(true);
    });
    await chooseDistrict(page, "150122");
    await browserExpect(page.getByText("No hay opciones de envío para este distrito. Elige otro distrito.", { exact: true })).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Confirmar pedido", exact: true })).toBeDisabled();
    await withTenantIsolation(f.companyId, async () => {
      const access = { companyId: f.companyId, userId: f.userId };
      const current = await deliverySettings.getZones(access);
      if (!current.success) throw new Error(current.error.message);
      expect((await deliverySettings.saveZones({ expectedVersion: 3, zones: [...current.data.zones.map(zone => ({ kind: "existing" as const, id: zone.id, name: zone.name, enabled: zone.name === "Barranco",
        districtCodes: zone.districtCodes, options: zone.options.map(option => ({ kind: "existing" as const, id: option.id, method: "home" as const, name: option.name, enabled: true, price: option.price, deliveryPayment: option.deliveryPayment, extraFee: option.extraFee })) })),
        { kind: "new" as const, name: "Callao", enabled: true, districtCodes: ["070101"], options: [home("Moto Callao")] }] }, access)).success).toBe(true);
    });
    await page.reload();
    const department = page.getByRole("combobox", { name: "Departamento", exact: true });
    await department.click();
    await department.fill("callao");
    await browserExpect(page.getByRole("option", { name: "Callao", exact: true })).toBeVisible();
  } finally { await f.cleanup(); }
});
