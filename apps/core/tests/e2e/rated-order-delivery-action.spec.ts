import { browserExpect, chooseOption, expect, prepareVerifiedCompany, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { orders } from "@core/src/features/orders/composition";
import type { CompanyId, OrderId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { VariantId } from "@core/src/features/products/domain/product";
import { chooseDistrict } from "@core/tests/e2e/district-combobox";
import { chooseDeliveryOption, chosenDeliveryOption, deliveryAgencies, deliveryOptions, editDelivery } from "@core/tests/e2e/order-view-helpers";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { deliveryOptionsSchema } from "@shared/contracts/delivery-settings";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";

test("save_changes rejects an obsolete price without writes, answers the saved order and replaces a pickup from the open card", async ({ page }) => {
  const email = `rated-web-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Rated web", country: "PE" });
    const tenantId = companyId;
    const userId = (await systemPrisma.user.findUniqueOrThrow({ where: { email } })).id;
    const orderId = crypto.randomUUID();
    await withTenantIsolation(tenantId, async () => {
      const product = await productEditing.create({ name: "Rated product", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller());
      if (!product.success) throw new Error("Expected product");
      const variant = await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } });
      expect(await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId as OrderId, items: [{ variantId: variant.id as VariantId, quantity: 1 as PositiveInteger }] },
        { companyId: tenantId as CompanyId, userId: userId as UserId })).toMatchObject({ success: true });
    });
    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, agency: { enabled: false }, home: { enabled: false },
      store: { enabled: true, pickupPoint: { name: "Pickup", address: "Street", instructions: null } } } })).ok()).toBe(true);
    const url = `/es-PE/orders/${orderId}`;
    const access = { companyId: tenantId as CompanyId, userId: userId as UserId };
    const revisionsOf = () => withTenantIsolation(tenantId, async () => {
      const found = await orders.getAggregate(orderId as OrderId, access);
      if (!found.success) throw new Error("Expected order");
      return orders.revisions(found.data);
    });
    const delivery = { method: "store", recipient: { name: "Recipient", phone: "999", identity: { kind: "absent" } } };
    const post = (data: unknown) => page.request.post(`${url}.data`, { data });
    const body = async (expectedPrice: { amount: number; currency: string }) => ({ operation: "save_changes",
      delivery: { base: (await revisionsOf()).delivery, change: { kind: "replace", selection: delivery, expectedPrice } } });
    // A body without an operation, and a malformed one, are refused as invalid input.
    const obsolete = await post({ delivery, obsoleteCharge: false });
    expect(obsolete.ok()).toBe(true);
    expect(await obsolete.text()).toContain("INVALID_INPUT");
    expect(await (await post({ operation: "save_changes", delivery: { base: "short", change: { kind: "replace", selection: delivery } } })).text()).toContain("INVALID_INPUT");
    // An outdated expected price answers the current price and writes nothing.
    const stale = await post(await body({ amount: 3, currency: "PEN" }));
    expect(stale.ok()).toBe(true);
    const staleText = await stale.text();
    expect(staleText).toContain("TOTAL_CHANGED");
    expect(staleText).toContain("currentPrice");
    expect(await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json()).toMatchObject({ delivery: null, total: { amount: 10 }, stockDeducted: false });
    // The fresh price saves the delivery and answers the new order with its revisions.
    const saved = await post(await body({ amount: 0, currency: "PEN" }));
    expect(saved.ok()).toBe(true);
    expect(await saved.text()).toContain("revisions");
    expect(await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json()).toMatchObject({ id: orderId, delivery: { method: "store", recordedBy: { kind: "seller", userId } },
      deliveryCost: { amount: 0 }, deliveryCharge: { amount: 0 }, total: { amount: 10 }, stockDeducted: false });
    // A stale revision answers the conflict when the requested state differs from the stored one; the same state is a repeat and succeeds.
    const other = { ...delivery, recipient: { ...delivery.recipient, name: "Someone else" } };
    const conflict = await post({ operation: "save_changes", delivery: { base: "A".repeat(43), change: { kind: "replace", selection: other, expectedPrice: { amount: 0, currency: "PEN" } } } });
    expect(await conflict.text()).toContain("ORDER_CHANGED");

    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 1, agency: { enabled: false }, home: { enabled: true },
      store: { enabled: true, pickupPoint: { name: "Pickup", address: "Street", instructions: null } } } })).ok()).toBe(true);
    const zones = [8, 12].map((amount, index) => ({ kind: "new", name: `Zone ${index}`, enabled: true, districtCodes: ["040110"],
      options: [{ kind: "new", method: "home", name: "Home", enabled: true, price: { amount, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null }] }));
    expect((await page.request.put("/api/delivery-settings/zones", { data: { expectedVersion: 2, zones } })).ok()).toBe(true);
    await page.goto(url);
    // «Editar» of «Entrega» opens today's fields, where the pickup is replaced by a home delivery.
    await editDelivery(page);
    await chooseDistrict(page, "040110");
    // Both zones offer «Home», so each row names its zone; store pickup follows them.
    await browserExpect(deliveryOptions(page)).toHaveCount(3);
    await chooseDeliveryOption(page, "Home · Zone 0");
    await page.getByLabel("Dirección de entrega", { exact: true }).fill("Preserved street");
    await browserExpect(page.getByRole("button", { name: "Guardar cambios" }).first()).toBeEnabled();
    const storedZones = await (await page.request.get("/api/delivery-settings/zones")).json();
    expect((await page.request.put("/api/delivery-settings/zones", { data: { expectedVersion: storedZones.version,
      zones: storedZones.zones.map((zone: { id: string; name: string; enabled: boolean; districtCodes: string[]; options: { id: string; method: string; name: string; enabled: boolean; price: { amount: number; currency: string } }[] }) => ({
        kind: "existing", id: zone.id, name: zone.name, enabled: zone.enabled, districtCodes: zone.districtCodes,
        options: zone.options.map(option => ({ kind: "existing", ...option, price: { ...option.price, amount: option.price.amount + 2 } })) })) } })).ok()).toBe(true);
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).first().click();
    await browserExpect(page.getByRole("alert").filter({ hasText: "El precio de la entrega cambió a" })).toBeVisible();
    await browserExpect(page.getByLabel("Dirección de entrega", { exact: true })).toHaveValue("Preserved street");
    // The stale rate is cleared and the place quotes again by itself: the district stays, the save waits for an option chosen with the new price.
    await browserExpect(chosenDeliveryOption(page)).toHaveCount(0);
    const afterConflict = await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json();
    expect(afterConflict).toMatchObject({ delivery: { method: "store" }, total: { amount: 10 } });
    for (const [width, height, label] of [[1280, 900, "desktop"], [390, 844, "mobile"]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/rated-seller-editor-${label}.png`, fullPage: true });
    }
    // The rate the seller chose belongs to the old quotation: the view quotes again without choosing the district again, and the new rate saves at the new price.
    await browserExpect(deliveryOptions(page)).toHaveCount(3);
    await chooseDeliveryOption(page, "Home · Zone 0");
    await page.getByRole("button", { name: "Guardar cambios", exact: true }).first().click();
    await browserExpect(page.getByText("Cambios guardados.")).toBeVisible();
    const finalOrder = await (await page.request.get(`/api/orders/${orderId}/aggregate`)).json();
    expect(finalOrder.delivery).toMatchObject({ method: "home", destination: { address: "Preserved street", districtCode: "040110" }, pricing: { rateId: expect.any(String) } });
    expect(finalOrder.deliveryCharge.amount).toBeGreaterThan(0);
    expect(finalOrder.total.amount).toBe(10 + finalOrder.deliveryCharge.amount);
  } finally {
    await page.goto("about:blank");
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.deliveryRate.deleteMany(); await prisma.quotation.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryOptionAgency.deleteMany(); await prisma.deliveryOption.deleteMany(); await prisma.deliveryZone.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("a seller moves an order from home delivery to an agency without choosing the district again", async ({ page }) => {
  const email = `move-order-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const agencyIds: string[] = [];
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Moved delivery", country: "PE" });
    const tenantId = companyId;
    const userId = (await systemPrisma.user.findUniqueOrThrow({ where: { email } })).id;
    const orderId = crypto.randomUUID();
    await withTenantIsolation(tenantId, async () => {
      const product = await productEditing.create({ name: "Moved product", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller());
      if (!product.success) throw new Error("Expected product");
      const variant = await prisma.productVariant.findFirstOrThrow({ where: { productId: product.data } });
      expect(await orders.create({ place: { kind: "main" }, pricing: "automatic_discounts", id: orderId as OrderId, items: [{ variantId: variant.id as VariantId, quantity: 1 as PositiveInteger }] },
        { companyId: tenantId as CompanyId, userId: userId as UserId })).toMatchObject({ success: true });
    });
    const shalom = await seededCourier("shalom");
    agencyIds.push(await insertAgency({ courierId: shalom.id, name: "Shalom Cercado", districtCode: "040110" }));
    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, home: { enabled: true }, agency: { enabled: true }, store: { enabled: false, pickupPoint: null } } })).ok()).toBe(true);
    const saved = async (response: Awaited<ReturnType<typeof page.request.post>>) => {
      expect(response.status()).toBe(201);
      return deliveryOptionsSchema.parse(await response.json());
    };
    const zone = await saved(await page.request.post("/api/delivery-settings/zones", { data: { expectedVersion: 1, name: "Arequipa", enabled: true,
      departmentCodes: [], provinceCodes: [], districtCodes: ["040110"] } }));
    const options = `/api/delivery-settings/zones/${zone.zones[0]!.id}/options`;
    const common = { enabled: true, deliveryPayment: "prepaid", extraFee: null };
    const home = await saved(await page.request.post(options, { data: { ...common, expectedVersion: zone.version, method: "home", name: "Motorizado", price: { amount: 5, currency: "PEN" }, dispatch: null } }));
    await saved(await page.request.post(options, { data: { ...common, expectedVersion: home.version, method: "agency", courierId: shalom.id, price: { amount: 12, currency: "PEN" },
      dispatch: { weekdays: [1, 2, 3, 4, 5, 6, 7], transitDays: 2 } } }));
    const url = `/es-PE/orders/${orderId}`;
    const save = async () => {
      await page.getByRole("button", { name: "Guardar cambios", exact: true }).first().click();
      await browserExpect(page.getByRole("status").filter({ hasText: "Cambios guardados." })).toBeVisible();
    };
    const aggregate = async () => await (await page.request.get(`/api/orders/${orderId}/aggregate`, { headers: { "x-delivery-dispatch": "1" } })).json();
    await page.goto(url);
    await editDelivery(page);
    await chooseDistrict(page, "040110");
    await chooseDeliveryOption(page, "Motorizado");
    await page.getByLabel("Dirección de entrega", { exact: true }).fill("Av. Ejército 100");
    await page.getByLabel("Nombre del destinatario").fill("Destinataria");
    await page.getByLabel("Teléfono del destinatario").fill("999001002");
    await save();
    await page.reload();
    await editDelivery(page);
    // Every option of the saved district is listed with no district to choose.
    await browserExpect(page.getByRole("combobox", { name: "Distrito", exact: true })).toHaveValue(/.+/);
    await browserExpect(deliveryOptions(page)).toHaveCount(2);
    // A district of another province can be chosen, and the saved one brought back.
    await chooseDistrict(page, "150122");
    await browserExpect(page.getByText("No hay envíos para Miraflores.")).toBeVisible();
    await chooseDistrict(page, "040110");
    await browserExpect(deliveryOptions(page)).toHaveCount(2);
    await chooseDeliveryOption(page, "Shalom");
    await browserExpect(deliveryOptions(page).filter({ hasText: "Shalom" })).toContainText("Llega en 2 días");
    await browserExpect(deliveryAgencies(page)).toHaveCount(1);
    await browserExpect(page.getByText("Llega aproximadamente el", { exact: false })).toBeVisible();
    await chooseOption(page, "Documento de identidad (obligatorio)", "Pasaporte");
    await page.getByLabel("Número de documento").fill("00-A-001");
    await save();
    const moved = await aggregate();
    expect(moved).toMatchObject({ delivery: { method: "agency", destination: { districtCode: "040110" }, agency: { name: "Shalom Cercado" } }, deliveryCharge: { amount: 12 }, total: { amount: 22 }, deliveryTransitDays: 2 });
    expect(moved.scheduledDispatchDate).toEqual(expect.any(String));
    // «Listo» leaves the summary, with the dispatch day and the arrival date.
    await page.getByRole("button", { name: "Listo", exact: true }).click();
    await browserExpect(page.locator("#order-delivery")).toContainText("llega aprox.");
    await editDelivery(page);
    for (const [width, height, label] of [[1280, 900, "desktop"], [360, 780, "mobile"]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `test-results/order-delivery-options-${label}.png`, fullPage: true });
    }
  } finally {
    await page.goto("about:blank");
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.deliveryRate.deleteMany(); await prisma.quotation.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryOptionAgency.deleteMany(); await prisma.deliveryOption.deleteMany(); await prisma.deliveryZone.deleteMany();
      await prisma.companyCourier.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } }); await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
    await deleteAgencies(agencyIds);
  }
});
