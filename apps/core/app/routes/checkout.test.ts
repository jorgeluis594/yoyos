import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { RouterContextProvider, type ActionFunctionArgs, type ClientActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import resources from "@core/app/locales";
import { brandHostCompanyContext } from "@core/app/brand-host-context";
import { action, clientAction, handle, headers, loader, shouldRevalidate } from "@core/app/routes/checkout";
import { fillFromLookup, lookupRequestFor, noFilled, type LookupForm } from "@core/app/checkout-lookup";
import { orders } from "@core/src/features/orders/composition";
import { deliverySettings } from "@core/src/features/delivery-settings";
import { storefrontContent } from "@core/src/features/catalog/content-composition";
import { storeAppearance } from "@core/src/features/store-appearance/composition";
import { parseCompanyId } from "@core/src/features/store-appearance/domain/store-appearance";
import { bindRequestOperation, log } from "@core/src/shared/infrastructure/logger";
import { ok, err } from "@shared/functional";
import type { CheckoutPage } from "@core/src/features/orders/application/checkout";
import type { VariantId } from "@core/src/features/products/domain/product";
import type { CheckoutView, OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { PositiveInteger } from "@core/src/features/orders/domain/order";

vi.mock("@core/src/shared/infrastructure/logger", async (importOriginal) => ({
  ...await importOriginal<typeof import("@core/src/shared/infrastructure/logger")>(), bindRequestOperation: vi.fn(),
}));

vi.mock("@core/src/features/store-appearance/domain/store-appearance", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/features/store-appearance/domain/store-appearance")>();
  return { ...actual, parseCompanyId: vi.fn(actual.parseCompanyId) };
});

const companyId = "00000000-0000-4000-8000-000000000001";
const params = { orderId: "00000000-0000-4000-8000-000000000002" };
const access = { companyId, ...params };
const hostContext = (host: string | null = companyId) => {
  const context = new RouterContextProvider();
  context.set(brandHostCompanyContext, host as never);
  return context;
};
const context = hostContext();
const total = { amount: 10, currency: "PEN" as const };
const view: CheckoutView = { companyName: "Store", number: 1001 as OrderNumber, buyer: null, itemsTotal: total, total, delivery: null, deliveryCost: { amount: 0, currency: "PEN" },
  items: [{ variantId: "00000000-0000-4000-8000-000000000004" as VariantId, productName: "Product", sku: null, variantAttributes: {}, quantity: 1 as PositiveInteger, unitPrice: total, subtotal: total }], state: { kind: "pending" } };
const page = (checkout: CheckoutView, photos: CheckoutPage["photos"] = new Map()): CheckoutPage => ({ checkout, photos });
const publicView = { ...view, items: [{ productName: "Product", sku: null, variantAttributes: {}, imageUrl: null, quantity: 1, unitPrice: total, subtotal: total }] };
const body = { buyer: { name: "Ana", phone: "+51987654321" }, expectedTotal: total, delivery: { kind: "keep" as const } };
const args = (payload: unknown, path = params) => ({ params: path, context, request: new Request("http://localhost/checkout/order", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
}) } as unknown as ActionFunctionArgs);
beforeEach(() => { vi.mocked(bindRequestOperation).mockClear(); vi.spyOn(storeAppearance, "getPublic").mockResolvedValue({ kind: "default" }); });
afterEach(() => vi.restoreAllMocks());

test("the former /checkout/:companyId/:orderId path is not served: the loader and the action answer «no disponible» without reading the order", async () => {
  const read = vi.spyOn(orders, "getCheckout");
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
  for (const old of [{ companyId, ...params }, { "*": `${companyId}/${params.orderId}` }]) {
    await expect(loader({ params: old, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
    expect(await action(args(body, old as never))).toMatchObject({ data: { unavailable: true }, init: { status: 404 } });
  }
  expect(read).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

test("the loader and the action answer «no disponible» without reading the order when no brand host serves the request", async () => {
  const read = vi.spyOn(orders, "getCheckout");
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
  const host = hostContext(null);
  await expect(loader({ params, context: host } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
  expect(await action({ ...args(body), context: host } as unknown as ActionFunctionArgs)).toMatchObject({ data: { unavailable: true, message: "Enlace no disponible" }, init: { status: 404 } });
  expect(read).not.toHaveBeenCalled();
  expect(confirm).not.toHaveBeenCalled();
});

test("the order is read under the company of the brand host only, so another company's order is the same «no disponible»", async () => {
  const otherCompany = "00000000-0000-4000-8000-0000000000ff";
  const unavailable = err({ code: "CHECKOUT_UNAVAILABLE" as const, message: "not public" });
  const read = vi.spyOn(orders, "getCheckout").mockResolvedValue(unavailable);
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(unavailable as never);
  const host = hostContext(otherCompany);
  await expect(loader({ params, context: host } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
  expect(await action({ ...args(body), context: host } as unknown as ActionFunctionArgs)).toMatchObject({ data: { unavailable: true }, init: { status: 404 } });
  expect(read).toHaveBeenCalledWith({ companyId: otherCompany, ...params });
  expect(confirm).toHaveBeenCalledWith(expect.anything(), { companyId: otherCompany, ...params });
});

test("public loader preserves wire amounts and privacy headers without requiring an authenticated context", async () => {
  const settings = vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  expect(await loader({ params, context } as unknown as LoaderFunctionArgs)).toMatchObject({ data: { checkout: publicView }, init: { headers: headers() } });
  await expect(loader({ params: { orderId: "1001" }, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
  vi.mocked(orders.getCheckout).mockResolvedValue(err({ code: "CHECKOUT_UNAVAILABLE", message: "not public" }));
  await expect(loader({ params, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
  expect(settings).toHaveBeenCalledTimes(1);
});

test("never reads the storefront content for the checkout", async () => {
  const read = vi.spyOn(storefrontContent, "read");
  const names = vi.spyOn(storefrontContent, "paymentMethodNames");
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  await loader({ params, context } as unknown as LoaderFunctionArgs);
  expect(read).not.toHaveBeenCalled();
  expect(names).not.toHaveBeenCalled();
});

test("projects each item's current photo URL and no variant id", async () => {
  const [first] = view.items;
  const second = { ...first, variantId: "00000000-0000-4000-8000-000000000005" as VariantId, productName: "Taza blanca" };
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page({ ...view, items: [first, second] }, new Map([[first.variantId, "https://cdn.example/polo.webp"]]))));
  const result = await loader({ params, context } as unknown as LoaderFunctionArgs) as unknown as { data: { checkout: { items: Record<string, unknown>[] } } };
  expect(result.data.checkout.items.map((item) => item.imageUrl)).toEqual(["https://cdn.example/polo.webp", null]);
  expect(JSON.stringify(result.data)).not.toContain("variantId");
});

test("loads the checkout with markers when the photos cannot be read", async () => {
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view, new Map())));
  expect(await loader({ params, context } as unknown as LoaderFunctionArgs)).toMatchObject({ data: { checkout: { items: [{ imageUrl: null }] } } });
});

test("public action rejects tampering and attaches field errors before calling the use case", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
  expect(await action(args({ ...body, companyId }))).toMatchObject({ init: { status: 422 } });
  expect(await action(args({ ...body, buyer: { name: " ", phone: "invalid" } }))).toMatchObject({
    data: { fieldErrors: { name: expect.any(String), phone: expect.any(String) } }, init: { status: 422 },
  });
  expect(await action(args(body, { ...params, orderId: "bad" }))).toMatchObject({ data: { unavailable: true }, init: { status: 404 } });
  expect(confirm).not.toHaveBeenCalled();
});

test("total conflict returns the current checkout and requires another explicit confirmation", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(err({ code: "TOTAL_CHANGED", message: "changed" }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page({ ...view, total: { ...total, amount: 12 } })));
  expect(await action(args(body))).toMatchObject({ data: { checkout: { total: { amount: 12 } }, message: expect.stringContaining("vuelve a confirmar") }, init: { status: 409 } });
  expect(confirm).toHaveBeenCalledTimes(1);
});

test("confirmation requires an explicit delivery choice for JSON and form requests", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
  const withoutDelivery = { buyer: body.buyer, expectedTotal: body.expectedTotal };
  expect(await action(args(withoutDelivery))).toMatchObject({ init: { status: 422 } });
  const fields = new URLSearchParams({ ...body.buyer, expectedTotal: JSON.stringify(total) });
  const request = new Request("http://localhost/checkout/order", { method: "POST", body: fields });
  expect(await action({ params, context, request } as unknown as ActionFunctionArgs)).toMatchObject({ init: { status: 422 } });
  expect(confirm).not.toHaveBeenCalled();
});

test("cancelled, unavailable and technical failures never return false confirmation", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(err({ code: "ORDER_CANCELLED", message: "cancelled" }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page({ ...view, state: { kind: "cancelled" } })));
  expect(await action(args(body))).toMatchObject({ data: { checkout: { state: { kind: "cancelled" } } }, init: { status: 409 } });
  confirm.mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "private cause" }));
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  expect(await action(args(body))).toMatchObject({ data: { checkout: null }, init: { status: 503 } });
  expect(error).not.toHaveBeenCalled();
  confirm.mockRejectedValue(new Error("private cause"));
  expect(await action(args(body))).toMatchObject({ data: { checkout: null }, init: { status: 503 } });
  expect(error).toHaveBeenCalledTimes(1);
});

test("delivery confirmation constructs domain selection and redirects to payment only on success", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
  const delivery = { kind: "replace", selection: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } } }, expectedPrice: { amount: 0, currency: "PEN" } };
  const result = await action(args({ ...body, delivery }));
  expect(result).toBeInstanceOf(Response);
  expect((result as Response).headers.get("Location")).toBe(`/checkout/${params.orderId}`);
  expect((result as Response).headers.get("Cache-Control")).toBe("no-store");
  expect(confirm).toHaveBeenCalledWith({ ...body, delivery: { ...delivery, dispatchDay: null, selection: { ...delivery.selection, recipient: { ...delivery.selection.recipient, phone: body.buyer.phone } } } }, access);
});

test("a refused dispatch day answers its code without a text, for the page to write it and quote again", async () => {
  vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(err({ code: "DISPATCH_DAY_UNAVAILABLE", message: "private" }));
  expect(await action(args(body))).toMatchObject({ data: { checkout: null, code: "DISPATCH_DAY_UNAVAILABLE", message: null }, init: { status: 422 } });
});

describe("recipient rule", () => {
  const recipient = (name: string, phone: string, identity: unknown = { kind: "absent" }) => ({ name, phone, identity });
  const rateId = "00000000-0000-4000-8000-000000000010";
  const selections = (who: ReturnType<typeof recipient>) => ({
    home: { method: "home", rateId, recipient: who, destination: { districtCode: "150101", address: "Av. Lima 123", instructions: null } },
    agency: { method: "agency", rateId, recipient: recipient(who.name, who.phone, { kind: "document", documentType: "national_id", document: "12345678" }), districtCode: "150101", agencyId: "00000000-0000-4000-8000-000000000011" },
    store: { method: "store", recipient: who },
  });
  const submit = (selection: unknown, extra: Record<string, unknown> = {}) =>
    action(args({ ...body, ...extra, delivery: { kind: "replace", selection, expectedPrice: { amount: 5, currency: "PEN" } } }));

  test.each(["home", "agency", "store"] as const)("saves the buyer as the %s recipient when nobody else receives, ignoring the recipient fields sent", async (method) => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    expect(await submit(selections(recipient("Tampered", "+51900000000"))[method], { otherRecipient: false })).toBeInstanceOf(Response);
    const sent = confirm.mock.calls[0][0].delivery;
    expect(sent).toMatchObject({ kind: "replace", selection: { method, recipient: { name: "Ana", phone: "+51987654321" } } });
  });

  test("treats an absent flag as nobody else receiving", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    await submit(selections(recipient("Tampered", "+51900000000")).home);
    expect(confirm.mock.calls[0][0].delivery).toMatchObject({ selection: { recipient: { name: "Ana", phone: "+51987654321" } } });
  });

  test("keeps the document of the agency recipient when the buyer is the recipient", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    await submit(selections(recipient("x", "y")).agency, { otherRecipient: false });
    expect(confirm.mock.calls[0][0].delivery).toMatchObject({ selection: { recipient: { identity: { kind: "document", document: "12345678" } } } });
  });

  test.each(["home", "agency", "store"] as const)("saves another %s recipient and leaves the buyer unchanged when the flag is set", async (method) => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    expect(await submit(selections(recipient("Luis", "+14155552671"))[method], { otherRecipient: true })).toBeInstanceOf(Response);
    const call = confirm.mock.calls[0][0];
    expect(call.buyer).toEqual(body.buyer);
    expect(call.delivery).toMatchObject({ selection: { method, recipient: { name: "Luis", phone: "+14155552671" } } });
  });

  test("requires a valid international recipient phone when someone else receives and answers in place", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
    const result = await submit(selections(recipient("Luis", "999")).home, { otherRecipient: true });
    expect(result).toMatchObject({ init: { status: 422 }, data: { fieldErrors: { recipientPhone: expect.any(String) } } });
    expect(confirm).not.toHaveBeenCalled();
  });

  test("requires the recipient name and phone together when someone else receives", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
    expect(await submit(selections(recipient(" ", "999")).home, { otherRecipient: true }))
      .toMatchObject({ init: { status: 422 }, data: { fieldErrors: { recipientName: "Ingresa el nombre de quien recibe.", recipientPhone: expect.any(String) } } });
    expect(await submit(selections(recipient(" ", "+14155552671")).home, { otherRecipient: true })).toMatchObject({ init: { status: 422 }, data: { fieldErrors: { recipientName: expect.any(String) } } });
    const { fieldErrors } = (await submit(selections(recipient("Luis", "999")).home, { otherRecipient: true }) as unknown as { data: { fieldErrors: Record<string, string> } }).data;
    expect(fieldErrors.recipientPhone).toBe(resources.es.translation.checkoutRecipient.phoneInvalid);
    expect(confirm).not.toHaveBeenCalled();
  });

  test("ignores empty or invalid recipient fields entirely when nobody else receives", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    expect(await submit(selections(recipient("", "")).home, { otherRecipient: false })).toBeInstanceOf(Response);
    expect(confirm.mock.calls[0][0].delivery).toMatchObject({ selection: { recipient: { name: "Ana", phone: "+51987654321" } } });
  });

  test("a kept delivery goes to the buyer when nobody else receives, whatever recipient the client sent", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    await action(args({ ...body, otherRecipient: false, delivery: { kind: "keep", recipient: { name: "Tampered", phone: "+51900000000" } } }));
    expect(confirm.mock.calls[0][0].delivery).toEqual({ kind: "keep", recipient: { name: "Ana", phone: "+51987654321" } });
  });

  test("a kept delivery goes to the person named when someone else receives, and needs a valid one", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    await action(args({ ...body, otherRecipient: true, delivery: { kind: "keep", recipient: { name: "Luis", phone: "+14155552671" } } }));
    expect(confirm.mock.calls[0][0].delivery).toEqual({ kind: "keep", recipient: { name: "Luis", phone: "+14155552671" } });
    confirm.mockClear();
    expect(await action(args({ ...body, otherRecipient: true, delivery: { kind: "keep" } })))
      .toMatchObject({ init: { status: 422 }, data: { fieldErrors: { recipientName: expect.any(String), recipientPhone: expect.any(String) } } });
    expect(confirm).not.toHaveBeenCalled();
  });
});

test("delivery price conflict preserves current checkout and returns the price for explicit reconfirmation", async () => {
  vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(err({ code: "TOTAL_CHANGED", message: "Private reason", currentPrice: { amount: 12, currency: "PEN" } }));
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  expect(await action(args({ ...body, delivery: { kind: "keep" } }))).toMatchObject({ init: { status: 409 },
    data: { checkout: publicView, code: "TOTAL_CHANGED", currentPrice: { amount: 12, currency: "PEN" }, message: expect.stringContaining("vuelve a confirmar") } });
});

test("delivery business failures do not redirect or falsely confirm", async () => {
  const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
  for (const error of [{ code: "RATE_UNAVAILABLE", message: "Private reason" }, { code: "INVALID_DISTRICT", message: "Private reason" },
    { code: "DELIVERY_METHOD_DISABLED", message: "Private reason" }] as const) {
    const code = error.code;
    confirm.mockResolvedValue(err(error));
    expect(await action(args({ ...body, delivery: { kind: "keep" } }))).toMatchObject({ init: { status: 422 }, data: { checkout: null, code } });
  }
});

test("delivery form accepts only its fields and rejects repeated delivery values", async () => {
  vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
  const fields = new URLSearchParams({ ...body.buyer, expectedTotal: JSON.stringify(total), delivery: JSON.stringify({ kind: "keep" }) });
  const request = () => new Request("http://localhost/checkout/order", { method: "POST", body: fields });
  expect(await action({ params, context, request: request() } as unknown as ActionFunctionArgs)).toBeInstanceOf(Response);
  fields.append("delivery", JSON.stringify({ kind: "keep" }));
  expect(await action({ params, context, request: request() } as unknown as ActionFunctionArgs)).toMatchObject({ init: { status: 422 } });
});

const lima = { departmentCodes: [], provinceCodes: ["1501"], districtCodes: [] };
const arequipa = { departmentCodes: ["04"], provinceCodes: [], districtCodes: [] };

test("public checkout exposes current pickup configuration without courier names or seller identity", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 7, home: { enabled: true }, agency: { enabled: false }, couriers: [],
    store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } }, coverage: { home: lima as never, agency: null } }));
  const result = await loader({ params, context } as unknown as LoaderFunctionArgs);
  expect(result.data.deliveryOptions).toEqual({ home: { offered: true, places: lima }, agency: { offered: false },
    store: { enabled: true, pickupPoint: { name: "Shop", address: "Pickup address", instructions: "Door 2" } } });
  expect(result.data.deliveryOptions).not.toHaveProperty("version");
  expect(result.data.deliveryOptions).not.toHaveProperty("couriers");
});

test("checkout loader maps uncovered methods to not offered and sends only the covered places", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 7, home: { enabled: false }, agency: { enabled: true },
    couriers: [{ id: "private" }] as never, store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: arequipa as never } }));
  const result = await loader({ params, context } as unknown as LoaderFunctionArgs);
  expect(result.data.deliveryOptions).toEqual({ home: { offered: false }, agency: { offered: true, places: arequipa }, store: { enabled: false, pickupPoint: null } });
  expect(JSON.stringify(result.data.deliveryOptions)).not.toMatch(/zone|courier|agencies|price|name/i);
});

test("an invalid options projection logs checkout_delivery_options_invalid and shows the load error", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 7, home: { enabled: true }, agency: { enabled: false }, couriers: [],
    store: { enabled: false, pickupPoint: null } }, coverage: { home: { departmentCodes: ["1501"], provinceCodes: [], districtCodes: [] } as never, agency: null } }));
  const failure = await loader({ params, context } as unknown as LoaderFunctionArgs).catch(value => value);
  expect(failure).toBeInstanceOf(Response);
  expect(failure.status).toBe(503);
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "checkout_delivery_options_invalid", field: "home.places.departmentCodes.0", issueCode: "invalid_format" }), expect.any(String));
});

test("failed coverage read answers 503 without manufacturing delivery options", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(err({ code: "SERVICE_UNAVAILABLE", message: "Private detail" }));
  const failure = await loader({ params, context } as unknown as LoaderFunctionArgs).catch(error => error);
  expect(failure).toMatchObject({ status: 503 });
  expect(vi.mocked(bindRequestOperation)).toHaveBeenCalledWith({ outcome: "technical_failure" });
});

test("failed current configuration does not manufacture free shipping or enabled pickup", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
  vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(err({ code: "SERVICE_UNAVAILABLE", message: "Private detail" }));
  await expect(loader({ params, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 503 });
});

const paymentView = { orderId: params.orderId, total, deliveryCharge: { amount: 0, currency: "PEN" as const }, availability: "available" as const,
  paidAmount: { amount: 0, currency: "PEN" as const }, balanceDue: total, paymentStatus: "pending" as const, methods: [], payments: [], rejectedReport: null };
const confirmed = ok(page({ ...view, buyer: body.buyer, state: { kind: "confirmed" as const, confirmedAt: new Date("2026-10-05T00:00:00Z") } }));

test("confirmed checkout keeps its saved summary and loads the payment view without requiring current delivery settings", async () => {
  vi.spyOn(orders, "getCheckout").mockResolvedValue(confirmed);
  const payment = vi.spyOn(orders, "getBuyerPaymentView").mockResolvedValue(ok(paymentView));
  const settings = vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions");
  expect(await loader({ params, context } as unknown as LoaderFunctionArgs)).toMatchObject({
    data: { checkout: { total, state: { kind: "confirmed" } }, payment: paymentView }, init: { headers: headers() } });
  expect(payment).toHaveBeenCalledWith(params.orderId, companyId, undefined);
  expect(settings).not.toHaveBeenCalled();
});

test("confirmed checkout logs and answers 503 when the payment view cannot be loaded", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.spyOn(orders, "getCheckout").mockResolvedValue(confirmed);
  vi.spyOn(orders, "getBuyerPaymentView").mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "Database down" }));
  await expect(loader({ params, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "order_checkout_payment_unavailable", errorCode: "PERSISTENCE_UNAVAILABLE" }), expect.any(String));
});

test("confirmed checkout logs and answers 503 for an invalid payment view", async () => {
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  vi.spyOn(orders, "getCheckout").mockResolvedValue(confirmed);
  vi.spyOn(orders, "getBuyerPaymentView").mockResolvedValue(ok({ ...paymentView, orderId: "bad" }));
  await expect(loader({ params, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "order_checkout_data_invalid" }), expect.any(String));
});

describe("the private design's fixed payment method", () => {
  const rosa = { logoUrl: null, theme: "rosa" as const };
  const fixed = { firstTimeMethodId: "00000000-0000-4000-8000-0000000000a1", favoriteMethodId: "00000000-0000-4000-8000-0000000000b2" };
  const pendingSettings = () => vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  beforeEach(() => {
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "custom", appearance: rosa });
    vi.spyOn(storeAppearance, "checkoutPaymentsOf").mockImplementation((theme) => theme === "rosa" ? fixed : null);
  });

  test("a confirmed checkout of the design loads the payment view with its fixed methods", async () => {
    vi.spyOn(orders, "getCheckout").mockResolvedValue(confirmed);
    const payment = vi.spyOn(orders, "getBuyerPaymentView").mockResolvedValue(ok(paymentView));
    await loader({ params, context } as unknown as LoaderFunctionArgs);
    expect(payment).toHaveBeenCalledWith(params.orderId, companyId, fixed);
  });

  test("a pending checkout of the design carries the favorite method for the hidden field, and another theme carries none", async () => {
    pendingSettings();
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    expect(await loader({ params, context } as unknown as LoaderFunctionArgs)).toMatchObject({ data: { favoritePaymentMethodId: fixed.favoriteMethodId } });
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "default" });
    expect((await loader({ params, context } as unknown as LoaderFunctionArgs) as { data: object }).data).not.toHaveProperty("favoritePaymentMethodId");
  });

  test("the design's checkout does not ask for an invoice and its confirmation says so, and another theme asks as always", async () => {
    pendingSettings();
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    const load = async () => (await loader({ params, context } as unknown as LoaderFunctionArgs) as { data: object }).data;
    expect(await load()).toMatchObject({ invoiceNotAsked: true });
    await action(args(body));
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ invoiceNotAsked: true }), access);
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "default" });
    expect(await load()).not.toHaveProperty("invoiceNotAsked");
    await action(args(body));
    expect(confirm.mock.lastCall?.[0]).not.toHaveProperty("invoiceNotAsked");
  });

  test("the confirmation passes the hidden favorite method, with JS and without", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    expect(await action(args({ ...body, favoritePaymentMethodId: fixed.favoriteMethodId }))).toBeInstanceOf(Response);
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ favoritePaymentMethodId: fixed.favoriteMethodId }), access);
    const fields = { ...body.buyer, expectedTotal: JSON.stringify(total), delivery: JSON.stringify(body.delivery), favoritePaymentMethodId: fixed.favoriteMethodId };
    expect(await action({ params, context, request: new Request("http://localhost/checkout/order", { method: "POST", body: new URLSearchParams(fields) }) } as unknown as ActionFunctionArgs)).toBeInstanceOf(Response);
    expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({ favoritePaymentMethodId: fixed.favoriteMethodId }), access);
    expect(await action(args({ ...body, favoritePaymentMethodId: "yape" }))).toMatchObject({ init: { status: 422 } });
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});

describe("checkout appearance", () => {
  const custom = { logoUrl: "https://images.example.test/logo.png", theme: "boutique" as const };
  const pendingSettings = () => vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
  const load = () => loader({ params, context } as unknown as LoaderFunctionArgs);

  test("includes the company appearance after authorizing the order", async () => {
    pendingSettings();
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    const getPublic = vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "custom", appearance: custom });
    expect(await load()).toMatchObject({ data: { appearance: custom } });
    expect(getPublic).toHaveBeenCalledWith(companyId);
  });

  test("exposes only the logo URL and the theme", async () => {
    pendingSettings();
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "custom", appearance: { ...custom, logoImageId: "private" } as never });
    expect(await load()).toMatchObject({ data: { appearance: null } });
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "order_checkout_data_invalid", errorCode: "INVALID_APPEARANCE_RESPONSE" }), expect.any(String));
    expect(bindRequestOperation).toHaveBeenCalledWith({ storeAppearance: "fallback", storeTheme: "classic" });
  });

  test("logs and falls back when the company id cannot be parsed", async () => {
    pendingSettings();
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    vi.mocked(parseCompanyId).mockReturnValueOnce(err({ code: "INVALID_STORE_APPEARANCE", message: "Invalid company id", invalidFields: ["companyId"] }));
    expect(await load()).toMatchObject({ data: { checkout: publicView, appearance: null } });
    expect(storeAppearance.getPublic).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ event: "order_store_appearance_failed", errorCode: "INVALID_STORE_APPEARANCE" }), expect.any(String));
    expect(bindRequestOperation).toHaveBeenCalledWith({ storeAppearance: "fallback", storeTheme: "classic" });
  });

  test("does not read the appearance for an unauthorized link", async () => {
    vi.spyOn(orders, "getCheckout").mockResolvedValue(err({ code: "CHECKOUT_UNAVAILABLE", message: "not public" }));
    await expect(load()).rejects.toMatchObject({ status: 404 });
    await expect(loader({ params: { orderId: "1001" }, context } as unknown as LoaderFunctionArgs)).rejects.toMatchObject({ status: 404 });
    expect(storeAppearance.getPublic).not.toHaveBeenCalled();
  });

  test("uses the default appearance when the company has none", async () => {
    pendingSettings();
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    expect(await load()).toMatchObject({ data: { appearance: null } });
  });

  test("uses the default appearance and still loads the order when reading it fails", async () => {
    pendingSettings();
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "fallback" });
    expect(await load()).toMatchObject({ data: { checkout: publicView, appearance: null } });
    vi.mocked(storeAppearance.getPublic).mockRejectedValue(new Error("private cause"));
    expect(await load()).toMatchObject({ data: { checkout: publicView, appearance: null } });
    expect(error).toHaveBeenCalledTimes(1);
  });

  test("brands the confirmed state and loads the payment in parallel with the appearance", async () => {
    vi.spyOn(orders, "getCheckout").mockResolvedValue(confirmed);
    vi.spyOn(orders, "getBuyerPaymentView").mockResolvedValue(ok(paymentView));
    vi.mocked(storeAppearance.getPublic).mockResolvedValue({ kind: "custom", appearance: custom });
    const result = await load();
    expect(result).toMatchObject({ data: { appearance: custom, payment: paymentView } });
    expect(orders.getBuyerPaymentView).toHaveBeenCalledTimes(1);
  });

  test("tags the request with default, custom or fallback appearance", async () => {
    pendingSettings();
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    const tagged = async (result: Awaited<ReturnType<typeof storeAppearance.getPublic>>) => {
      vi.mocked(storeAppearance.getPublic).mockResolvedValue(result);
      vi.mocked(bindRequestOperation).mockClear();
      await load();
      return vi.mocked(bindRequestOperation).mock.calls.flatMap(([fields]) => fields.storeAppearance ?? []);
    };
    expect(await tagged({ kind: "default" })).toEqual(["default"]);
    expect(await tagged({ kind: "custom", appearance: custom })).toEqual(["custom"]);
    expect(await tagged({ kind: "fallback" })).toEqual(["fallback"]);
  });
});

describe("checkout theme tag and color scheme", () => {
  test("tags the request with the checkout theme", async () => {
    vi.spyOn(deliverySettings, "getCheckoutDeliveryOptions").mockResolvedValue(ok({ country: "PE", settings: { version: 0, home: { enabled: false }, agency: { enabled: false }, couriers: [], store: { enabled: false, pickupPoint: null } }, coverage: { home: null, agency: null } }));
    vi.spyOn(orders, "getCheckout").mockResolvedValue(ok(page(view)));
    const tagged = async (result: Awaited<ReturnType<typeof storeAppearance.getPublic>>) => {
      vi.mocked(storeAppearance.getPublic).mockResolvedValue(result);
      vi.mocked(bindRequestOperation).mockClear();
      await loader({ params, context } as unknown as LoaderFunctionArgs);
      return vi.mocked(bindRequestOperation).mock.calls.flatMap(([fields]) => fields.storeTheme ?? []);
    };
    expect(await tagged({ kind: "custom", appearance: { logoUrl: null, theme: "noche" } })).toEqual(["noche"]);
    expect(await tagged({ kind: "default" })).toEqual(["classic"]);
    expect(await tagged({ kind: "fallback" })).toEqual(["classic"]);
  });

  test("renders a fixed scheme only when the loader produced a checkout", () => {
    expect(handle.colorScheme({ checkout: publicView, message: null })).toBe("fixed");
    expect(handle.colorScheme(undefined)).toBe("system");
    expect(handle.colorScheme({ checkout: null, message: "x" })).toBe("system");
  });
});

describe("customer document, factura and lookup", () => {
  const dni = { type: "national_id", number: "45678912" };
  const ruc = { taxId: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Arequipa 123" };

  test("the confirmation carries the personal document and the factura to the use case", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    expect(await action(args({ ...body, buyer: { ...body.buyer, document: dni }, invoice: ruc }))).toBeInstanceOf(Response);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ buyer: { ...body.buyer, document: dni }, invoice: ruc }), access);
  });

  test("a document or RUC with a wrong format attaches the field error and confirms nothing", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
    expect(await action(args({ ...body, buyer: { ...body.buyer, document: { type: "national_id", number: "1234" } } }))).toMatchObject({ data: { fieldErrors: { documentNumber: true } }, init: { status: 422 } });
    expect(await action(args({ ...body, invoice: { ...ruc, taxId: "" } }))).toMatchObject({ data: { fieldErrors: { taxId: true } }, init: { status: 422 } });
    expect(await action(args({ ...body, invoice: { ...ruc, name: " " } }))).toMatchObject({ data: { fieldErrors: { invoiceName: true } }, init: { status: 422 } });
    expect(confirm).not.toHaveBeenCalled();
  });

  test("a field error of the use case keeps the form with that field", async () => {
    vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(err({ code: "INVALID_BUYER", message: "name", field: "invoice.name" }));
    expect(await action(args({ ...body, invoice: ruc }))).toMatchObject({ data: { checkout: null, fieldErrors: { invoiceName: true } }, init: { status: 422 } });
  });

  test("a form without JS may add the document and the factura, and rejects any other field", async () => {
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery").mockResolvedValue(ok(view));
    const fields = { ...body.buyer, expectedTotal: JSON.stringify(total), delivery: JSON.stringify(body.delivery), documentType: "national_id", documentNumber: "45678912",
      needInvoice: "on", taxId: "20601234567", invoiceName: "Comercial Kira S.A.C.", invoiceAddress: "" };
    const post = (values: Record<string, string>) => action({ params, context, request: new Request("http://localhost/checkout/order", { method: "POST", body: new URLSearchParams(values) }) } as unknown as ActionFunctionArgs);
    expect(await post(fields)).toBeInstanceOf(Response);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ buyer: { ...body.buyer, document: dni }, invoice: { taxId: "20601234567", name: "Comercial Kira S.A.C.", address: null } }), access);
    expect(await post({ ...fields, extra: "x" })).toMatchObject({ init: { status: 422 } });
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  test("the lookup intent binds lookup_checkout_customer and does not revalidate the loader", async () => {
    const lookup = vi.spyOn(orders, "lookupCheckoutCustomer").mockResolvedValue({ match: { name: "Carla Ríos", phone: "+51977909427" } });
    const confirm = vi.spyOn(orders, "confirmCheckoutDelivery");
    const result = await action(args({ intent: "lookup_customer", lookup: { kind: "document", document: dni } }));
    expect(result).toMatchObject({ data: { match: { name: "Carla Ríos", phone: "+51977909427" } }, init: { status: 200 } });
    expect(bindRequestOperation).toHaveBeenCalledWith({ operation: "lookup_checkout_customer" });
    expect(bindRequestOperation).not.toHaveBeenCalledWith({ operation: "confirm_checkout" });
    expect(lookup).toHaveBeenCalledWith({ kind: "document", document: dni }, access);
    expect(confirm).not.toHaveBeenCalled();
    expect(shouldRevalidate({ formMethod: "POST", actionResult: { match: null }, defaultShouldRevalidate: true } as never)).toBe(false);
  });

  test("a lookup answers the same no match without a brand host and for an invalid request, and never reads the customers", async () => {
    const lookup = vi.spyOn(orders, "lookupCheckoutCustomer");
    expect(await action({ ...args({ intent: "lookup_customer", lookup: { kind: "phone", phone: "+51977909427" } }), context: hostContext(null) } as unknown as ActionFunctionArgs)).toMatchObject({ data: { match: null } });
    expect(await action(args({ intent: "lookup_customer", lookup: { kind: "document", document: { type: "tax_id", number: "20601234567" } } }))).toMatchObject({ data: { match: null }, init: { status: 422 } });
    expect(lookup).not.toHaveBeenCalled();
  });

  const form: LookupForm = { documentType: "national_id", documentNumber: "", phone: "+51977909427" };

  test("a document that matched nobody triggers no phone lookup", () => {
    expect(lookupRequestFor("document", { ...form, documentNumber: "45678912" })).toEqual({ kind: "document", document: dni });
    expect(lookupRequestFor("phone", { ...form, documentNumber: "45678912" })).toBeNull();
    expect(lookupRequestFor("phone", { ...form, documentNumber: "4567" })).toBeNull();
    expect(lookupRequestFor("phone", form)).toEqual({ kind: "phone", phone: "+51977909427" });
    expect(lookupRequestFor("phone", { ...form, phone: "+51977" })).toBeNull();
    expect(lookupRequestFor("document", { ...form, documentNumber: "4567" })).toBeNull();
    expect(lookupRequestFor("document", { ...form, documentType: "passport", documentNumber: "ab 123" })).toEqual({ kind: "document", document: { type: "passport", number: "AB123" } });
  });

  test("a late lookup response does not overwrite a field the buyer typed after leaving the document", () => {
    const match = { name: "Carla Ríos", phone: "+51977909427" };
    const idle = { editedSince: noFilled, stale: false, confirming: false };
    expect(fillFromLookup(match, { ...idle, current: { name: "", phone: "" }, editedSince: { name: true, phone: false } })).toEqual({ phone: "+51977909427" });
    expect(fillFromLookup(match, { ...idle, current: { name: "Ana", phone: "" } })).toEqual({ phone: "+51977909427" });
    expect(fillFromLookup(match, { ...idle, current: { name: "", phone: "" }, stale: true })).toEqual({});
    expect(fillFromLookup(match, { ...idle, current: { name: "", phone: "" }, confirming: true })).toEqual({});
    expect(fillFromLookup(null, { ...idle, current: { name: "", phone: "" } })).toEqual({});
  });

  test("in the browser a failed lookup is no match, while the confirmation's failures still reach the page", async () => {
    const post = (body: unknown) => new Request("https://kira.yoyos.lat/checkout/order", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const run = (body: unknown, serverAction: () => Promise<unknown>) => clientAction({ request: post(body), params: {}, serverAction } as unknown as ClientActionFunctionArgs);
    const lookup = { intent: "lookup_customer", lookup: { kind: "phone", phone: "+51977909427" } };
    const offline = () => Promise.reject(new TypeError("Failed to fetch"));
    expect(await run(lookup, offline)).toEqual({ match: null });
    expect(await run(lookup, () => Promise.resolve({ checkout: null, message: "error" }))).toEqual({ match: null });
    expect(await run(lookup, () => Promise.resolve({ match: { name: "Carla Ríos", phone: "+51977909427" } }))).toEqual({ match: { name: "Carla Ríos", phone: "+51977909427" } });
    await expect(run({ buyer: { name: "Ana", phone: "+51977909427" } }, offline)).rejects.toThrow("Failed to fetch");
  });

  test("a match fills only empty Nombre and Celular and never fills razón social or Necesito factura", () => {
    const idle = { editedSince: noFilled, stale: false, confirming: false };
    const filled = fillFromLookup({ name: "Carla Ríos", phone: "+51977909427" }, { ...idle, current: { name: "", phone: "" } });
    expect(Object.keys(filled).sort()).toEqual(["name", "phone"]);
    expect(fillFromLookup({ name: "Carla Ríos" }, { ...idle, current: { name: "", phone: "+51911222333" } })).toEqual({ name: "Carla Ríos" });
    const nothing = fillFromLookup({ name: "Carla Ríos", phone: "+51977909427" }, { ...idle, current: { name: "Ana", phone: "+51911222333" } });
    expect(nothing).toEqual({});
  });
});
