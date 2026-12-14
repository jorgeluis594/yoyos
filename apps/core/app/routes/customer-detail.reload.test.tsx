// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import CustomerDetailRoute, { clientLoader, ErrorBoundary } from "@core/app/routes/customer-detail";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const carlaId = "00000000-0000-4000-8000-0000000000c1";
const rosaId = "00000000-0000-4000-8000-0000000000c2";
const names: Record<string, string> = { [carlaId]: "Carla Ríos", [rosaId]: "Rosa Díaz" };
const order = (number: number) => ({ id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`, number, source: "manual", buyer: null, createdAt: "2026-12-11T20:05:00.000Z",
  scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
  checkoutEnabledAt: null, checkoutConfirmedAt: null, sellerId: null, courier: null, toReview: false, total: { amount: 10, currency: "PEN" }, balanceDue: { amount: 10, currency: "PEN" } });

let failing = false;
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; failing = false; });

async function mount(path: string) {
  const router = createMemoryRouter([{ path: "/es-PE/customers/:customerId", Component: CustomerDetailRoute, ErrorBoundary: () => createElement(ErrorBoundary, { error: null }),
    loader: (args) => clientLoader({ ...args, serverLoader: async () => {
      if (failing) throw new Response("", { status: 503 });
      const url = new URL(args.request.url);
      const page = Number(url.searchParams.get("page") ?? 1);
      return { customer: { id: args.params.customerId, name: names[args.params.customerId ?? ""], phone: "+51977909427", document: null, lastDelivery: null, lastBilling: null, revision: "x".repeat(43) },
        orders: { kind: "loaded", list: { items: [order(page)], page, pageSize: 20, total: 25 } }, base: "/es-PE/orders", today: "2026-12-12" };
    } } as never) as never }], { initialEntries: [path] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router }))));
  return router;
}
const text = () => document.body.textContent ?? "";

test("shows No se pudo cargar el cliente. with Reintentar and Volver a clientes when the opened customer's read gets no answer", async () => {
  const router = await mount(`/es-PE/customers/${carlaId}`);
  failing = true;
  await act(async () => { await router.navigate(`/es-PE/customers/${rosaId}`); });
  expect(text()).toContain("No se pudo cargar el cliente.");
  expect(text()).toContain("Reintentar");
  expect(text()).toContain("Volver a clientes");
});

test("shows the load error instead of the previous customer when another customer's read gets no answer", async () => {
  const router = await mount(`/es-PE/customers/${carlaId}`);
  expect(text()).toContain("Carla Ríos");
  failing = true;
  await act(async () => { await router.navigate(`/es-PE/customers/${rosaId}`); });
  expect(text()).not.toContain("Carla Ríos");
  expect(text()).toContain("No se pudo cargar el cliente.");
});

test("shows the load error instead of the previous orders page when the next page's read gets no answer", async () => {
  const router = await mount(`/es-PE/customers/${carlaId}`);
  expect(text()).toContain("#1");
  failing = true;
  await act(async () => { await router.navigate(`/es-PE/customers/${carlaId}?page=2`); });
  expect(text()).not.toContain("#1 ");
  expect(text()).toContain("No se pudo cargar el cliente.");
});

test("keeps the customer on the page when its re-read gets no answer", async () => {
  const router = await mount(`/es-PE/customers/${carlaId}`);
  failing = true;
  await act(async () => { await router.revalidate(); });
  expect(text()).toContain("Carla Ríos");
  expect(text()).not.toContain("No se pudo cargar el cliente.");
});
