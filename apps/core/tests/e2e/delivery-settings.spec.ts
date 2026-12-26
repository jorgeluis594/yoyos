import { deliveryOptionsSchema, deliverySettingsSchema } from "@shared/contracts/delivery-settings";
import { mkdir } from "node:fs/promises";
import { browserExpect, expect, openOptions, prepareVerifiedCompany, subdomainOf, test } from "@core/tests/e2e/fixtures";
import { prisma, systemPrisma, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { deleteAgencies, insertAgency, seededCourier } from "@core/src/features/delivery-settings/infrastructure/courier-catalog-fixture";
import { chooseDistrict } from "@core/tests/e2e/district-combobox";
import { signedUpSeller } from "@core/tests/support/test-seller";
import { productEditing } from "@core/tests/support/main-stock";
import type { Page } from "@playwright/test";

/** Finds a place in the zone editor's search and adds it. */
async function addPlace(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Lugares", exact: true }).fill(label.split(" ")[0]!);
  await page.getByRole("option", { name: label, exact: true }).click();
  await browserExpect(page.getByRole("button", { name: `Quitar ${label}`, exact: true })).toBeVisible();
}

test("seller toggles delivery methods and the pickup point without a save button and they persist after reload", async ({ page, request }) => {
  const email = `delivery-settings-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const api = async () => deliverySettingsSchema.parse(await (await page.request.get("/api/delivery-settings")).json());
  const row = (title: string) => page.getByRole("region", { name: title, exact: true });
  try {
    expect((await request.get("/es-PE/settings/delivery", { maxRedirects: 0 })).status()).toBe(302);
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Store pickup", country: "PE" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/es-PE/dashboard");
    await page.getByRole("complementary").getByRole("link", { name: "Modalidades de entrega" }).click();
    await browserExpect(page.getByRole("button", { name: "Guardar configuración" })).toHaveCount(0);
    await browserExpect(page.getByText("Tienes cambios sin guardar.")).toHaveCount(0);
    await browserExpect(page.getByLabel("Ofrecer recojo en tienda")).not.toBeChecked();
    expect(await withTenantIsolation(companyId, async () => await prisma.companyDeliverySettings.count())).toBe(0);
    await browserExpect(page.getByLabel("Nombre del punto de recojo")).toHaveCount(0);

    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const enabled of [true, false]) {
        const home = page.getByLabel("Ofrecer entrega a domicilio");
        await (enabled ? home.check() : home.uncheck());
        await browserExpect(row("Entrega a domicilio").getByText("Guardado", { exact: true })).toBeVisible();
        expect((await api()).home.enabled).toBe(enabled);
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel("Ofrecer entrega a domicilio").check();
    await browserExpect(row("Entrega a domicilio").getByText("Guardado", { exact: true })).toBeVisible();
    await page.reload();
    await browserExpect(page.getByLabel("Ofrecer entrega a domicilio")).toBeChecked();

    // Tapping store pickup without a saved point keeps it off, opens the fields and asks for what is missing.
    await page.getByLabel("Ofrecer recojo en tienda").click();
    await browserExpect(page.getByLabel("Ofrecer recojo en tienda")).not.toBeChecked();
    await browserExpect(page.getByText("Completa el nombre y la dirección para activar el recojo.", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Nombre del punto de recojo")).toBeFocused();
    await page.getByLabel("Nombre del punto de recojo").fill("Tienda Cercado");
    await page.getByLabel("Dirección", { exact: true }).fill("Calle Mercaderes 210");
    expect((await api()).store.enabled).toBe(false);
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByLabel("Ofrecer recojo en tienda")).toBeChecked();
    await browserExpect(row("Recojo en tienda").getByText("Guardado", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Nombre del punto de recojo")).toHaveCount(0);
    expect(await api()).toMatchObject({ store: { enabled: true, pickupPoint: { name: "Tienda Cercado", address: "Calle Mercaderes 210", instructions: null } } });
    await page.reload();
    await browserExpect(page.getByLabel("Ofrecer recojo en tienda")).toBeChecked();
    await browserExpect(page.getByText("Tienda Cercado · Calle Mercaderes 210", { exact: true })).toBeVisible();

    // Nothing is saved while typing; an emptied required field is refused and Cancelar restores the saved point.
    const edit = page.getByRole("button", { name: "Editar recojo en tienda", exact: true });
    await edit.click();
    await page.getByLabel("Nombre del punto de recojo").fill("");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect(page.getByText("Completa los campos obligatorios.", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    await edit.click();
    await browserExpect(page.getByLabel("Nombre del punto de recojo")).toHaveValue("Tienda Cercado");

    // Offline the switch goes back and Reintentar saves once the connection returns.
    await page.context().setOffline(true);
    await page.getByLabel("Ofrecer envío a agencia").click();
    await browserExpect(page.getByText("No se pudo guardar. Revisa tu conexión y vuelve a intentarlo.", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).not.toBeChecked();
    await page.context().setOffline(false);
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await browserExpect(row("Envío a agencia").getByText("Guardado", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).toBeChecked();
    expect((await api()).agency.enabled).toBe(true);

    // Leaving with unsaved changes asks first; staying keeps the text.
    await page.getByLabel("Indicaciones (opcional)").fill("Portón verde");
    await page.getByRole("complementary").getByRole("link").filter({ hasNotText: "Modalidades de entrega" }).first().click();
    await browserExpect(page.getByRole("dialog").getByText("Tienes cambios sin guardar")).toBeVisible();
    await page.getByRole("button", { name: "Seguir editando", exact: true }).click();
    await browserExpect(page.getByRole("dialog")).toHaveCount(0);
    await browserExpect(page.getByLabel("Indicaciones (opcional)")).toHaveValue("Portón verde");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect.poll(async () => (await api()).store.pickupPoint?.instructions).toBe("Portón verde");

    await mkdir("../../.impeccable/review", { recursive: true });
    for (const [width, height, device] of [[1280, 900, "desktop"], [390, 844, "mobile"]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `../../.impeccable/review/delivery-methods-store-${device}.png`, fullPage: true, animations: "disabled" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByLabel("Ofrecer recojo en tienda").uncheck();
    await browserExpect(row("Recojo en tienda").getByText("Guardado", { exact: true })).toBeVisible();
    expect(await api()).toMatchObject({ home: { enabled: true }, agency: { enabled: true }, store: { enabled: false, pickupPoint: { name: "Tienda Cercado" } } });
    await page.goto("/pt-BR/settings/delivery");
    await browserExpect(page.getByLabel("Oferecer retirada na loja")).not.toBeChecked();
    await browserExpect(page.getByLabel("Oferecer envio para agência")).toBeChecked();
    await browserExpect(page.getByText("Tienda Cercado · Calle Mercaderes 210", { exact: true })).toBeVisible();
    await page.getByLabel("Oferecer entrega em domicílio").uncheck();
    await browserExpect(row("Entrega em domicílio").getByText("Salvo", { exact: true })).toBeVisible();
    expect((await api()).home.enabled).toBe(false);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "../../.impeccable/review/delivery-methods-agency-mobile.png", fullPage: true, animations: "disabled" });
  } finally {
    await page.context().setOffline(false);
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.companyCourier.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("seller keeps the pickup text when reloading after a conflict from another tab", async ({ page }) => {
  const email = `delivery-conflict-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const api = async () => deliverySettingsSchema.parse(await (await page.request.get("/api/delivery-settings")).json());
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Conflict store", country: "PE" });
    const store = { enabled: true, pickupPoint: { name: "Tienda Cercado", address: "Calle Mercaderes 210", instructions: null } };
    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: 0, home: { enabled: false }, agency: { enabled: true }, store } })).ok()).toBe(true);
    await page.goto("/es-PE/settings/delivery");
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).toBeChecked();
    await page.getByRole("button", { name: "Editar recojo en tienda", exact: true }).click();

    // Another tab turns agency off while this one still has the old version.
    const current = await api();
    expect((await page.request.put("/api/delivery-settings", { data: { expectedVersion: current.version, home: current.home, agency: { enabled: false }, store: current.store } })).ok()).toBe(true);
    await page.getByLabel("Ofrecer entrega a domicilio").click();
    await browserExpect(page.getByRole("alert")).toContainText("Otra persona cambió la configuración. Recarga para ver los cambios.");
    // The switches stay disabled meanwhile.
    await page.getByLabel("Dirección", { exact: true }).fill("Av. Ejército 101");
    await browserExpect(page.getByLabel("Ofrecer entrega a domicilio")).not.toBeChecked();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).toBeDisabled();
    await page.getByRole("button", { name: "Recargar configuración", exact: true }).click();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).not.toBeChecked();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).toBeEnabled();
    await browserExpect(page.getByLabel("Dirección", { exact: true })).toHaveValue("Av. Ejército 101");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await browserExpect.poll(async () => (await api()).store.pickupPoint?.address).toBe("Av. Ejército 101");
    await page.getByLabel("Ofrecer entrega a domicilio").check();
    await browserExpect(page.getByRole("region", { name: "Entrega a domicilio", exact: true }).getByText("Guardado", { exact: true })).toBeVisible();
    expect((await api()).home.enabled).toBe(true);

    // A lost response reverts to the last confirmed state, never says "Guardado", and retrying an applied save ends in the conflict notice.
    await page.route("**/settings/delivery.data*", async route => { if (route.request().method() === "POST") { await route.fetch(); await route.abort(); } else await route.continue(); });
    await page.getByLabel("Ofrecer envío a agencia").check({ noWaitAfter: true });
    await browserExpect(page.getByText("No pudimos confirmar si se guardó.", { exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Ofrecer envío a agencia")).not.toBeChecked();
    await browserExpect(page.getByRole("region", { name: "Envío a agencia", exact: true }).getByText("Guardado", { exact: true })).toHaveCount(0);
    await page.unroute("**/settings/delivery.data*");
    await page.getByRole("button", { name: "Reintentar", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("Otra persona cambió la configuración");
    expect((await api()).agency.enabled).toBe(true);
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.companyCourier.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("an administrator adds a Shalom option and changes only its price", async ({ page }) => {
  const email = `delivery-zones-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  let agencyId: string | undefined;
  const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}` });
  const addZone = async (name: string, places: string[]) => {
    await page.getByRole("button", { name: "Agregar zona", exact: true }).click();
    await page.getByLabel("Nombre de la zona", { exact: true }).fill(name);
    for (const place of places) await addPlace(page, place);
    await page.getByRole("button", { name: "Guardar zona", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: `Editar zona ${name}`, exact: true })).toBeVisible();
    await browserExpect(page.getByLabel("Nombre de la zona", { exact: true })).toHaveCount(0);
  };
  const addHomeOption = async (zone: string, name: string, price: string) => {
    await page.getByRole("button", { name: `Agregar envío en ${zone}`, exact: true }).click();
    await page.getByLabel("Nombre", { exact: true }).fill(name);
    await page.getByLabel("Tarifa (S/)", { exact: true }).fill(price);
    await page.getByRole("button", { name: "Guardar envío", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: new RegExp(`^${name}\\. Domicilio`) })).toBeVisible();
  };
  const storedZones = async () => deliveryOptionsSchema.parse(await (await page.request.get("/api/delivery-settings/options")).json()).zones;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Zones store", country: "PE" });
    await page.goto("/es-PE/settings/delivery");
    await page.getByLabel("Ofrecer entrega a domicilio").check();
    await browserExpect(page.getByText("Guardado", { exact: true })).toBeVisible();
    // The coverage warning lives next to the switch, not in the zones section.
    await browserExpect(page.getByRole("region", { name: "Entrega a domicilio", exact: true }).getByText("Falta una opción de domicilio activa con cobertura")).toBeVisible();
    await browserExpect(page.getByRole("region", { name: "Zonas y envíos" }).getByText("Falta una opción de domicilio activa con cobertura")).toHaveCount(0);
    await addZone("Cercana", ["Miraflores · distrito, Lima", "Cayma · distrito, Arequipa"]);
    await addHomeOption("Cercana", "Moto", "8");
    await addZone("Extendida", ["Miraflores · distrito, Lima"]);
    await addHomeOption("Extendida", "Camión", "12");
    const variantId = await withTenantIsolation(companyId, async () => {
      const created = await productEditing.create({ name: "Coverage product", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller());
      if (!created.success) throw new Error(created.error.message);
      return (await prisma.productVariant.findFirstOrThrow({ where: { productId: created.data } })).id;
    });
    const orderId = crypto.randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
    const owner = companyId;
    await withTenantIsolation(owner, async () => { await prisma.company.update({ where: { id: owner }, data: { catalogSubdomain: subdomainOf(owner) } }); });
    const enabled = await page.request.post(`/api/orders/${orderId}/checkout-link`);
    expect(enabled.ok()).toBe(true);
    const buyerPage = await buyer.newPage();
    await buyerPage.goto((await enabled.json()).url);
    await chooseDistrict(buyerPage, "150122");
    const buyerRates = await openOptions(buyerPage, "Tarifa de envío");
    await browserExpect(buyerRates).toHaveCount(2);
    await browserExpect(buyerRates).toContainText([/Moto · S\/\s?8[.,]00/, /Camión · S\/\s?12[.,]00/]);
    await buyerPage.keyboard.press("Escape");
    await page.getByRole("button", { name: "Editar zona Cercana", exact: true }).click();
    await page.getByRole("switch", { name: "Activa", exact: true }).click();
    await page.getByRole("button", { name: "Guardar zona", exact: true }).click();
    await browserExpect(page.getByRole("region", { name: "Cercana", exact: true }).getByText("Desactivada", { exact: true })).toBeVisible();
    // Only covered places are offered: move to the other covered district (Arequipa) and back to force a requote of Miraflores.
    await chooseDistrict(buyerPage, "040103");
    await chooseDistrict(buyerPage, "150122");
    await openOptions(buyerPage, "Tarifa de envío");
    await browserExpect(buyerRates).toHaveCount(1);
    await browserExpect(buyerRates).toContainText([/Camión/]);
    await buyerPage.keyboard.press("Escape");

    // Agency delivery: a Shalom option is a courier and a price; a courier without agencies is not listed.
    const courier = await seededCourier("shalom");
    agencyId = await insertAgency({ courierId: courier.id, name: "Sucursal E2E", districtCode: "150122" });
    await page.reload();
    await page.getByLabel("Ofrecer envío a agencia").check();
    await browserExpect(page.getByText("Guardado", { exact: true })).toBeVisible();
    const agencyWarning = page.getByRole("region", { name: "Envío a agencia", exact: true }).getByText("Falta una opción de agencia activa con cobertura");
    await browserExpect(agencyWarning).toBeVisible();
    await browserExpect(page.getByRole("link", { name: "Ir a zonas y envíos" }).first()).toBeVisible();
    await page.getByRole("button", { name: "Agregar envío en Extendida", exact: true }).click();
    await page.getByRole("button", { name: "Agencia", exact: true }).or(page.getByRole("radio", { name: "Agencia", exact: true })).click();
    const couriers = await openOptions(page, "Courier");
    await browserExpect(couriers.filter({ hasText: "Olva" })).toHaveCount(0);
    await couriers.filter({ hasText: "Shalom" }).click();
    await page.getByLabel("Tarifa (S/)", { exact: true }).fill("12");
    // At 360 px the seven days fit in two rows.
    await page.setViewportSize({ width: 360, height: 800 });
    const days = await Promise.all(["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]
      .map(async name => (await page.getByRole("button", { name, exact: true }).boundingBox())!));
    expect(new Set(days.map(box => Math.round(box.y))).size).toBeLessThanOrEqual(2);
    expect(days.every(box => box.width >= 44 && box.height >= 44)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await mkdir("../../.impeccable/review", { recursive: true });
    for (const [width, height, device] of [[1280, 900, "desktop"], [390, 844, "mobile"]] as const) {
      await page.setViewportSize({ width, height });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: `../../.impeccable/review/delivery-zones-agency-option-${device}.png`, fullPage: true, animations: "disabled" });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Guardar envío", exact: true }).click();
    await browserExpect(page.getByText("Envío guardado.", { exact: true }).first()).toBeVisible();
    await browserExpect(agencyWarning).toHaveCount(0);
    const row = page.getByRole("button", { name: /^Shalom\. Agencia/ });
    await browserExpect(row).toContainText("S/ 12.00");
    const before = await storedZones();

    // Another tab saves meanwhile: the draft stays, and saving again goes over the new version.
    await row.click();
    await page.getByLabel("Tarifa (S/)", { exact: true }).fill("14");
    const current = await (await page.request.get("/api/delivery-settings")).json();
    expect((await page.request.put("/api/delivery-settings", { data: {
      expectedVersion: current.version, home: current.home, agency: current.agency, store: current.store } })).status()).toBe(200);
    await page.getByRole("button", { name: "Guardar envío", exact: true }).click();
    await browserExpect(page.getByRole("alert").filter({ hasText: "La configuración cambió mientras editabas." })).toBeVisible();
    await browserExpect(page.getByLabel("Tarifa (S/)", { exact: true })).toHaveValue("14");
    await page.getByRole("button", { name: "Guardar envío", exact: true }).click();
    await browserExpect(row).toContainText("S/ 14.00");
    await browserExpect(page.getByLabel("Tarifa (S/)", { exact: true })).toHaveCount(0);
    // Only that option changed.
    expect(await storedZones()).toEqual(before.map(zone => ({ ...zone, options: zone.options.map(option =>
      option.name === "Shalom" ? { ...option, price: { amount: 14, currency: "PEN" } } : option) })));
    const agencyQuote = await page.request.post("/api/quotations", { data: { destination: { country: "PE", districtCode: "150122" } } });
    expect((await agencyQuote.json()).rates).toMatchObject([{ method: "home" },
      { method: "agency", name: "Shalom", agencies: [{ id: agencyId, name: "Sucursal E2E", courier: { name: "Shalom" }, location: { districtCode: "150122" } }] }]);
  } finally {
    await buyer.close();
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.deliveryRate.deleteMany();
      await prisma.quotation.deleteMany();
      await prisma.deliveryOptionAgency.deleteMany();
      await prisma.deliveryOption.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany();
      await prisma.deliveryZone.deleteMany();
      await prisma.companyCourier.deleteMany();
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
    if (agencyId) await deleteAgencies([agencyId]);
  }
});

test("seller saves delivery settings behind an HTTPS-terminating proxy", async ({ page }) => {
  const email = `delivery-proxy-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Proxy store", country: "PE" });
    const host = `127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}`;
    const response = await page.request.post("/es-PE/settings/delivery.data", {
      headers: { origin: `https://${host}`, "x-forwarded-proto": "https", "content-type": "application/json" },
      data: { expectedVersion: 0, agency: { enabled: false }, home: { enabled: true }, store: { enabled: false, pickupPoint: null } },
    });
    expect(response.status()).toBe(200);
    expect(await (await page.request.get("/api/delivery-settings")).json()).toMatchObject({ version: 1, home: { enabled: true } });
  } finally {
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});

test("seller creates Zona sur with Arequipa and Cusco complete and a Cayma buyer gets its rate at checkout", async ({ page }) => {
  const email = `delivery-zona-sur-${crypto.randomUUID()}@example.test`;
  let companyId: string | undefined;
  const buyer = await page.context().browser()!.newContext({ baseURL: `http://127.0.0.1:${process.env.CORE_E2E_PORT ?? "4173"}` });
  const zones = page.getByRole("region", { name: "Zonas y envíos" });
  try {
    companyId = await prepareVerifiedCompany(page, { email, name: "Seller", companyName: "Zona sur store", country: "PE" });
    await page.goto("/es-PE/settings/delivery");
    await page.getByLabel("Ofrecer entrega a domicilio").check();
    await browserExpect(page.getByText("Guardado", { exact: true })).toBeVisible();
    // An existing zone covers Cayma only, so Zona sur overlaps it by one district.
    const first = await page.request.put("/api/delivery-settings/zones", { data: { expectedVersion: (await (await page.request.get("/api/delivery-settings")).json()).version,
      zones: [{ kind: "new", name: "Arequipa ciudad", enabled: true, districtCodes: ["040103"],
        options: [{ kind: "new", method: "home", name: "Moto", enabled: true, price: { amount: 6, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null }] }] } });
    expect(first.status()).toBe(200);
    await page.reload();

    await page.getByRole("button", { name: "Agregar zona", exact: true }).click();
    await page.getByRole("button", { name: "Guardar zona", exact: true }).click();
    await browserExpect(page.getByText("Agrega al menos un lugar.", { exact: true })).toBeVisible();
    await page.getByLabel("Nombre de la zona", { exact: true }).fill("Zona sur");
    await addPlace(page, "Arequipa · departamento");
    await browserExpect(page.getByText("Comparte 1 distrito con Arequipa ciudad. Esos distritos recibirán las tarifas de ambas zonas.", { exact: true })).toBeVisible();
    await addPlace(page, "Cusco · departamento");
    for (const width of [1280, 360]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Guardar zona", exact: true }).click();
    await browserExpect(zones.getByText("Arequipa, todos los distritos; Cusco, todos los distritos", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Agregar envío en Zona sur", exact: true }).click();
    await page.getByLabel("Nombre", { exact: true }).fill("Moto sur");
    await page.getByLabel("Tarifa (S/)", { exact: true }).fill("15");
    await page.getByRole("button", { name: "Guardar envío", exact: true }).click();
    await browserExpect(page.getByRole("button", { name: /^Moto sur\. Domicilio/ })).toBeVisible();
    expect((await (await page.request.get("/api/delivery-settings/zones")).json()).zones.find((zone: { name: string }) => zone.name === "Zona sur"))
      .toMatchObject({ departmentCodes: ["04", "08"], provinceCodes: [], districtCodes: [] });

    const variantId = await withTenantIsolation(companyId, async () => {
      const created = await productEditing.create({ name: "Sur product", currency: "PEN", options: [], variants: [{ values: [], salePrice: 10, initialStock: 3 }] }, await signedUpSeller());
      if (!created.success) throw new Error(created.error.message);
      return (await prisma.productVariant.findFirstOrThrow({ where: { productId: created.data } })).id;
    });
    const orderId = crypto.randomUUID();
    expect((await page.request.post("/api/orders", { data: { id: orderId, items: [{ variantId, quantity: 1 }] } })).status()).toBe(201);
    const owner = companyId;
    await withTenantIsolation(owner, async () => { await prisma.company.update({ where: { id: owner }, data: { catalogSubdomain: subdomainOf(owner) } }); });
    const link = await page.request.post(`/api/orders/${orderId}/checkout-link`);
    expect(link.ok()).toBe(true);
    const buyerPage = await buyer.newPage();
    await buyerPage.goto((await link.json()).url);
    await chooseDistrict(buyerPage, "040103");
    const rates = await openOptions(buyerPage, "Tarifa de envío");
    await browserExpect(rates.filter({ hasText: /Moto sur · S\/\s?15[.,]00/ })).toBeVisible();
    await browserExpect(rates.filter({ hasText: /Moto · S\/\s?6[.,]00/ })).toBeVisible();
  } finally {
    await buyer.close();
    if (companyId) await withTenantIsolation(companyId, async () => {
      await prisma.payment.deleteMany(); await prisma.orderItem.deleteMany(); await prisma.order.deleteMany();
      await prisma.warehouseStock.deleteMany(); await prisma.productVariant.deleteMany(); await prisma.productOption.deleteMany(); await prisma.product.deleteMany();
      await prisma.deliveryRate.deleteMany(); await prisma.quotation.deleteMany();
      await prisma.deliveryOptionAgency.deleteMany(); await prisma.deliveryOption.deleteMany();
      await prisma.deliveryZoneDistrict.deleteMany(); await prisma.deliveryZoneProvince.deleteMany(); await prisma.deliveryZoneDepartment.deleteMany();
      await prisma.deliveryZone.deleteMany(); await prisma.companyCourier.deleteMany(); await prisma.companyDeliverySettings.deleteMany();
      await systemPrisma.user.deleteMany({ where: { email } });
      await prisma.branch.deleteMany(); await prisma.warehouse.deleteMany(); await prisma.company.delete({ where: { id: companyId } });
    });
  }
});
