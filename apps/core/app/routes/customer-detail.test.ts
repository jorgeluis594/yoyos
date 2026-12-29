import { CountryPlaces } from "@core/app/components/places";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider, type LoaderFunctionArgs } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { ok, err } from "@shared/functional";
import { customerDetailLoaderSchema } from "@shared/contracts/customer-detail";
import { handle, loader } from "@core/app/routes/customer-detail";
import { CustomerDetail } from "@core/src/features/customers/presentation/customer-detail";
import { customerListReturnPath } from "@core/src/features/customers/presentation/customer-breadcrumb";
import { orders } from "@core/src/features/orders/composition";
import * as customersComposition from "@core/src/features/customers/composition";
import type { Customer, CustomerId, CustomerName, DocumentNumber, PhoneNumber } from "@core/src/features/customers/domain/customer";
import { customerRevision } from "@core/src/features/customers/domain/customer-revision";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

afterEach(() => vi.restoreAllMocks());

const id = "00000000-0000-4000-8000-0000000000c1";
const revision = customerRevision({ name: "Carla Ríos" as CustomerName, phone: null, document: null });
const context = { get: () => ({ company: { country: "PE", id: "company" }, user: { id: "seller" }, permissions: permissionsOf("admin") }) } as unknown as LoaderFunctionArgs["context"];
const args = (url: string, customerId = id) => ({ request: new Request(url), context, params: { customerId } }) as unknown as LoaderFunctionArgs;

async function i18nFor(language = "es") {
  const i18n = createInstance();
  await i18n.init({ lng: language, resources, interpolation: { escapeValue: false } });
  return i18n;
}

const base = { name: "Carla Ríos", phone: "+51977909427", document: null, lastDelivery: null, lastBilling: null, revision };
const order = (patch: Record<string, unknown> = {}) => ({ id: "00000000-0000-4000-8000-0000000000a1", number: 1126, source: "manual", buyer: null, createdAt: "2026-12-11T20:05:00.000Z",
  scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
  checkoutEnabledAt: null, checkoutConfirmedAt: null, sellerId: null, courier: null, toReview: false,
  total: { amount: 65, currency: "PEN" }, balanceDue: { amount: 65, currency: "PEN" }, ...patch });

function html(i18n: Awaited<ReturnType<typeof i18nFor>>, customer: object, orders: object) {
  const data = { customer: { id, ...base, ...customer }, orders, base: "/es-PE/orders", today: "2026-12-12", country: "PE" };
  const router = createMemoryRouter([{ id: "detail", path: "/", element: createElement(CustomerDetail, { data: data as never }) }]);
  try { return renderToStaticMarkup(createElement(CountryPlaces, { country: "PE" } as { country: string; children: null }, createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router })))); }
  finally { router.dispose(); }
}
const text = (markup: string) => markup.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

test("breadcrumb returns to the list address it came from in this tab", () => {
  expect(customerListReturnPath({ from: "/es-PE/customers?search=4567&page=3" }, `/es-PE/customers/${id}`)).toBe("/es-PE/customers?search=4567&page=3");
  expect(customerListReturnPath({ from: "/es-PE/customers" }, `/es-PE/customers/${id}`)).toBe("/es-PE/customers");
});

test("breadcrumb opens the first page without search when the detail has no list state", () => {
  const detail = `/es-PE/customers/${id}`;
  expect(customerListReturnPath(null, detail)).toBe("/es-PE/customers");
  expect(customerListReturnPath(undefined, detail)).toBe("/es-PE/customers");
  // Only a list address of the same locale counts: nothing else the state might hold.
  for (const from of ["/pt-BR/customers?page=2", "https://evil.test/es-PE/customers", "//evil.test/es-PE/customers", "/es-PE/orders?page=2", "/es-PE/customers/other", 7])
    expect(customerListReturnPath({ from }, detail), String(from)).toBe("/es-PE/customers");
});

test("shows Sin documento, Sin dirección de entrega, Sin datos de facturación and the no-orders text for a customer with only name and phone", async () => {
  const markup = text(html(await i18nFor(), {}, { kind: "loaded", list: { items: [], page: 1, pageSize: 20, total: 0 } }));
  for (const expected of ["Sin documento", "Sin dirección de entrega", "Sin datos de facturación", "Este cliente todavía no tiene pedidos."]) expect(markup).toContain(expected);
  expect(markup).toContain("+51 977 909 427");
});

test("shows the customer's data and orders newest first with their states and links", async () => {
  const markup = html(await i18nFor(), { document: { type: "national_id", number: "45678912" },
    lastBilling: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null },
    lastDelivery: { districtCode: "150122", address: "Av. Larco 123, dpto. 402" } },
  { kind: "loaded", list: { items: [order(), order({ id: "00000000-0000-4000-8000-0000000000a2", number: 1090, status: "cancelled" })], page: 1, pageSize: 20, total: 2 } });
  const plain = text(markup);
  for (const expected of ["Datos", "DNI 45678912", "Av. Larco 123, dpto. 402", "Miraflores, Lima", "RUC 20601234567", "Comercial Kira S.A.C.", "Pedidos · 2", "Por cobrar", "Cancelado", "Los últimos usados en un pedido."])
    expect(plain, expected).toContain(expected);
  expect(markup).toContain('href="/es-PE/orders/00000000-0000-4000-8000-0000000000a1"');
  expect(plain.indexOf("#1126")).toBeLessThan(plain.indexOf("#1090"));
});

test("shows the orders failure with Reintentar while the data stays", async () => {
  const plain = text(html(await i18nFor(), {}, { kind: "failed" }));
  expect(plain).toContain("No se pudieron cargar los pedidos.");
  expect(plain).toContain("Reintentar");
  expect(plain).toContain("Carla Ríos");
});

test("ends the top bar's breadcrumb with the customer's name", () => {
  expect(handle.crumb({ customer: { name: "Carla Ríos" } }, ((key: string) => key) as never)).toBe("Carla Ríos");
  expect(handle.crumb(undefined, ((key: string) => key) as never)).toBeNull();
});

test("the loader answers 404 when the customer is not found and keeps going when its orders fail", async () => {
  vi.spyOn(orders, "listAggregates").mockResolvedValue(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  vi.spyOn(customersComposition, "readCustomer").mockResolvedValueOnce(err({ code: "CUSTOMER_NOT_FOUND", message: "x" }));
  await expect(loader(args(`http://localhost/es-PE/customers/${id}`))).rejects.toMatchObject({ status: 404 });
  const carla = { id: id as CustomerId, name: "Carla Ríos" as CustomerName, phone: "+51977909427" as PhoneNumber, document: { type: "national_id", number: "45678912" as DocumentNumber }, lastDelivery: null, lastBilling: null } as Customer & { name: CustomerName };
  vi.spyOn(customersComposition, "readCustomer").mockResolvedValueOnce(ok({ customer: carla, revision: customerRevision(carla) }));
  const data = customerDetailLoaderSchema.parse(await loader(args(`http://localhost/es-PE/customers/${id}?page=2`)));
  expect(data.orders).toEqual({ kind: "failed" });
  expect(data.base).toBe("/es-PE/orders");
});
