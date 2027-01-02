import { peruPlaces } from "@shared/countries/peru/places";
import express from "express";
import { afterEach, expect, test, vi } from "vitest";
import { ok, err } from "@shared/functional";
import type { CompanyId, OrderId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import { orders } from "@core/src/features/orders";
import type { CreatedQuotation } from "@core/src/features/delivery-settings/application/create-quotation";
import { deliverySettings } from "@core/src/features/delivery-settings/composition";
import * as apiAuth from "@core/src/shared/infrastructure/api-auth-middleware";
import { log } from "@core/src/shared/infrastructure/logger";
import { quotationRoutes } from "@core/src/features/delivery-settings/presentation/quotation-routes";

const companyId = "00000000-0000-4000-8000-000000000001" as CompanyId;
const orderId = "00000000-0000-4000-8000-000000000002" as OrderId;
const servers: import("node:http").Server[] = [];
async function request(extra: Record<string, unknown> = {}, districtCode = "150122", buyer = true, headers: Record<string, string> = {}) {
  const app = express();
  app.use(express.json());
  // The buyer's quotation is served on the brand host of the order's company.
  app.use((_request, response, next) => {
    if (buyer) response.locals.brandHostCompanyId = companyId;
    next();
  });
  app.use("/api/quotations", quotationRoutes);
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  const response = await fetch(`http://127.0.0.1:${address.port}/api/quotations`, { method: "POST", headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ ...(buyer ? { orderId } : {}), ...extra, destination: { country: "PE", districtCode } }) });
  return { status: response.status, body: await response.json() };
}
function authorize() {
  vi.spyOn(orders, "resolveBuyerAccess").mockResolvedValue(ok({ kind: "buyer", companyId, orderId }));
  vi.spyOn(orders, "activeFreeDeliveries").mockResolvedValue(ok([]));
  return vi.spyOn(orders, "getCheckoutView").mockResolvedValue(ok({ companyName: "Shop", number: 1001 as OrderNumber, buyer: null, delivery: null, deliveryCost: { amount: 0, currency: "PEN" }, items: [],
    itemsTotal: { amount: 10, currency: "PEN" }, total: { amount: 10, currency: "PEN" }, state: { kind: "pending" } }));
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(servers.splice(0).map(server => new Promise<void>(resolve => server.close(() => resolve()))));
});

test("quotation HTTP keeps storage failures distinct from empty coverage and sanitizes private errors", async () => {
  const checkout = authorize();
  const create = vi.spyOn(deliverySettings, "createQuotation");
  for (const [error, status] of [
    [{ code: "SERVICE_UNAVAILABLE", message: "private database detail" }, 503],
    [{ code: "INTERNAL_ERROR", message: "private stored data" }, 500],
    [{ code: "INVALID_DELIVERY_SETTINGS", message: "private settings" }, 422],
    [{ code: "INVALID_DELIVERY_RATE", message: "private price" }, 422],
    [{ code: "INVALID_INPUT", message: "private identity" }, 400],
    [{ code: "INVALID_DESTINATION", message: "private address", field: "address" }, 422],
    [{ code: "INVALID_DISTRICT", message: "private district", districtCode: "999999" }, 422],
  ] as const) {
    create.mockResolvedValueOnce(err(error));
    const response = await request();
    expect(response.status).toBe(status);
    expect(response.body).toMatchObject({ code: error.code, error: "Unable to create quotation" });
    expect(JSON.stringify(response.body)).not.toContain("private");
    expect(response.body).not.toHaveProperty("rates");
  }
  expect(checkout).toHaveBeenCalledWith({ companyId, orderId });
  expect(create).toHaveBeenCalledWith({ companyId, country: "PE", districtCode: "150122", address: null, instructions: null });
});

test("failed checkout authorization never creates a quotation or falls back to seller context", async () => {
  const checkout = authorize();
  const create = vi.spyOn(deliverySettings, "createQuotation");
  checkout.mockResolvedValueOnce(err({ code: "PERSISTENCE_UNAVAILABLE", message: "private storage" }));
  expect(await request()).toMatchObject({ status: 503, body: { code: "SERVICE_UNAVAILABLE" } });
  checkout.mockResolvedValueOnce(err({ code: "INVALID_CHECKOUT", message: "private corrupted data" }));
  expect(await request()).toMatchObject({ status: 500, body: { code: "INTERNAL_ERROR" } });
  checkout.mockResolvedValueOnce(err({ code: "CHECKOUT_UNAVAILABLE", message: "private disabled" }));
  expect(await request()).toMatchObject({ status: 404, body: { code: "CHECKOUT_UNAVAILABLE" } });
  expect(create).not.toHaveBeenCalled();
});

test("agency rates are answered with their eligible agencies, courier and catalog location", async () => {
  authorize();
  const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
  const base = { id: id(10), companyId, quotationId: id(11), price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, settingsVersion: 1, createdAt: new Date(0), optionId: id(12), districtCode: "150122" };
  const value = { quotation: { id: id(11), companyId, destination: { country: "PE", districtCode: "150122", address: null, instructions: null }, createdAt: new Date(0) }, locations: peruPlaces,
    rates: [{ rate: { ...base, method: "agency" }, name: "Agency", zoneName: "Lima", dispatch: null, level: "district", agencies: [{ agency: { id: id(20), courierId: id(30), name: "Branch", address: "Av. Test 123",
      districtCode: "150122", enabled: true, courierEnabled: true }, courier: { id: id(31), catalogId: id(30), name: "Shalom", enabled: true, catalogEnabled: true } }] }] };
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(ok(value as unknown as CreatedQuotation));
  const response = await request();
  expect(response.status).toBe(201);
  expect(response.body.rates).toEqual([{ id: id(10), method: "agency", optionId: id(12), name: "Agency", zoneName: "Lima", price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, orderTotal: { amount: 15, currency: "PEN" }, deliveryCharge: { amount: 5, currency: "PEN" },
    agencies: [{ id: id(20), name: "Branch", address: "Av. Test 123", courier: { id: id(31), name: "Shalom" },
      location: { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" } }] }]);
});

test("quotation authorization reads the checkout without looking up product photos", async () => {
  authorize();
  const withPhotos = vi.spyOn(orders, "getCheckout");
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(err({ code: "SERVICE_UNAVAILABLE", message: "stop here" }));
  await request();
  expect(orders.getCheckoutView).toHaveBeenCalledOnce();
  expect(withPhotos).not.toHaveBeenCalled();
});

const rateId = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
function quoted(districtCode: string, rates: readonly unknown[]) {
  return ok({ quotation: { id: rateId(11), companyId, destination: { country: "PE", districtCode, address: null, instructions: null }, createdAt: new Date(0) }, rates, savedOption: null, locations: peruPlaces } as unknown as CreatedQuotation);
}
const homeRate = { rate: { id: rateId(10), companyId, quotationId: rateId(11), method: "home", price: { amount: 5, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null, settingsVersion: 1, createdAt: new Date(0), optionId: rateId(12), districtCode: "080101" }, name: "Home", zoneName: "Zone", dispatch: null };
const shalom = { rate: { ...homeRate.rate, id: rateId(13), method: "agency" }, name: "Shalom", zoneName: "Zone", dispatch: null, level: "department", agencies: [{ agency: { id: rateId(20), courierId: rateId(30), name: "Branch",
  address: "Av. Test 123", districtCode: "040101", enabled: true, courierEnabled: true }, courier: { id: rateId(31), catalogId: rateId(30), name: "Shalom", enabled: true, catalogEnabled: true } }] };

test("buyer quotation logs trigger, rate counts and how near the agencies are without the order id", async () => {
  authorize();
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  const create = vi.spyOn(deliverySettings, "createQuotation");
  create.mockResolvedValueOnce(quoted("150506", []));
  expect((await request({}, "150506")).status).toBe(201);
  create.mockResolvedValueOnce(quoted("150506", []));
  expect((await request({ trigger: "automatic" }, "150506")).status).toBe(201);
  create.mockResolvedValueOnce(quoted("080101", [homeRate, shalom]));
  expect((await request({ trigger: "picked" }, "080101")).status).toBe(201);
  const events = info.mock.calls.map(([fields]) => fields as Record<string, unknown>).filter(fields => fields.event === "buyer_quotation_created");
  expect(events).toEqual([
    { event: "buyer_quotation_created", quotationId: rateId(11), trigger: "picked", homeRateCount: 0, agencyRateCount: 0, atDestinationRateCount: 0, agencyLevels: [], dispatchRateCount: 0 },
    { event: "buyer_quotation_created", quotationId: rateId(11), trigger: "automatic", homeRateCount: 0, agencyRateCount: 0, atDestinationRateCount: 0, agencyLevels: [], dispatchRateCount: 0 },
    { event: "buyer_quotation_created", quotationId: rateId(11), trigger: "picked", homeRateCount: 1, agencyRateCount: 1, atDestinationRateCount: 0, agencyLevels: ["department"], dispatchRateCount: 0 },
  ]);
  expect(JSON.stringify(info.mock.calls)).not.toContain(orderId);
});

test("seller quotation does not log the buyer quotation event", async () => {
  const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
  vi.spyOn(apiAuth, "loadApiAccess").mockImplementation(async (_request, response, next) => {
    response.locals.auth = { status: "ready", company: { id: companyId } } as unknown as typeof response.locals.auth;
    next();
  });
  vi.spyOn(apiAuth, "requireApiCompany").mockImplementation((_request, _response, next) => next());
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(quoted("080101", [homeRate]));
  expect((await request({}, "080101", false)).status).toBe(201);
  expect(info.mock.calls.some(([fields]) => (fields as { event?: string }).event === "buyer_quotation_created")).toBe(false);
});

const offer = { id: rateId(40), name: "Free", minimum: { amount: 10, currency: "PEN" }, zones: { kind: "some", zoneIds: [rateId(41)] } } as const;

test("the buyer's rate of a covered zone charges no delivery over the products after the order discount", async () => {
  authorize();
  vi.spyOn(orders, "activeFreeDeliveries").mockResolvedValue(ok([offer]));
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(quoted("080101", [{ ...homeRate, zoneId: rateId(41) }, { ...homeRate, rate: { ...homeRate.rate, id: rateId(14) }, zoneId: rateId(42) }]));
  expect((await request({}, "080101")).body.rates).toMatchObject([
    { orderTotal: { amount: 10 }, deliveryCharge: { amount: 0 } },
    { orderTotal: { amount: 15 }, deliveryCharge: { amount: 5 } },
  ]);
});

test("the buyer's rates carry savings only for a page that reads them", async () => {
  const view = authorize();
  const base = await view.getMockImplementation()!({ companyId, orderId });
  if (!base.success) throw new Error("No view");
  view.mockResolvedValue(ok({ ...base.data, savings: { beforeDelivery: { amount: 3, currency: "PEN" }, withDelivery: { amount: 3, currency: "PEN" } } }));
  vi.spyOn(orders, "activeFreeDeliveries").mockResolvedValue(ok([offer]));
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(quoted("080101", [{ ...homeRate, zoneId: rateId(41) }, { ...homeRate, rate: { ...homeRate.rate, id: rateId(14) }, zoneId: rateId(42) }]));
  const plain = await request({}, "080101");
  expect(plain.body.rates.map(Object.keys)).toEqual([expect.not.arrayContaining(["savings"]), expect.not.arrayContaining(["savings"])]);
  const informed = await request({}, "080101", true, { "x-order-discounts": "1" });
  expect(informed.body.rates).toMatchObject([{ savings: { amount: 8 } }, { savings: { amount: 3 } }]);
  expect(informed.body.rates[0]).not.toHaveProperty("zoneId");
  expect(informed.body).not.toHaveProperty("freeDeliveries");
});

test("only a seller that reads discounts receives the zones and the active free deliveries", async () => {
  vi.spyOn(apiAuth, "loadApiAccess").mockImplementation(async (_request, response, next) => {
    response.locals.auth = { status: "ready", company: { id: companyId } } as unknown as typeof response.locals.auth;
    next();
  });
  vi.spyOn(apiAuth, "requireApiCompany").mockImplementation((_request, _response, next) => next());
  const offers = vi.spyOn(orders, "activeFreeDeliveries").mockResolvedValue(ok([offer]));
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(quoted("080101", [{ ...homeRate, zoneId: rateId(41) }]));
  const plain = await request({}, "080101", false);
  expect(plain.body).not.toHaveProperty("freeDeliveries");
  expect(plain.body.rates[0]).not.toHaveProperty("zoneId");
  expect(offers).not.toHaveBeenCalled();
  const informed = await request({}, "080101", false, { "x-order-discounts": "1" });
  expect(informed.body).toMatchObject({ freeDeliveries: [offer], rates: [{ zoneId: rateId(41) }] });
});

const offered = { days: ["2026-12-29", "2026-12-31"], transitDays: 2 } as const;
const withDays = () => ok({ ...(quoted("080101", [{ ...shalom, dispatch: offered }]) as { data: CreatedQuotation }).data, savedOption: { dispatch: offered } } as unknown as CreatedQuotation);

test("only a client that reads dispatch days receives the level, the days and the saved option", async () => {
  authorize();
  vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(withDays());
  const plain = await request({}, "080101");
  expect(plain.body).not.toHaveProperty("savedOption");
  expect(plain.body.rates[0]).not.toHaveProperty("dispatch");
  expect(plain.body.rates[0]).not.toHaveProperty("level");
  const buyer = await request({}, "080101", true, { "x-delivery-dispatch": "1" });
  expect(buyer.body.rates).toMatchObject([{ level: "department", dispatch: offered }]);
  expect(buyer.body).not.toHaveProperty("savedOption");
});

test("the saved option is asked for and answered for the seller only", async () => {
  const create = vi.spyOn(deliverySettings, "createQuotation").mockResolvedValue(withDays());
  authorize();
  await request({ savedOptionId: rateId(12) }, "080101");
  expect(create.mock.calls[0][0].savedOptionId).toBeUndefined();
  vi.spyOn(apiAuth, "loadApiAccess").mockImplementation(async (_request, response, next) => {
    response.locals.auth = { status: "ready", company: { id: companyId } } as unknown as typeof response.locals.auth;
    next();
  });
  vi.spyOn(apiAuth, "requireApiCompany").mockImplementation((_request, _response, next) => next());
  const seller = await request({ savedOptionId: rateId(12) }, "080101", false, { "x-delivery-dispatch": "1" });
  expect(create.mock.calls[1][0].savedOptionId).toBe(rateId(12));
  expect(seller.body.savedOption).toEqual({ dispatch: offered });
});
