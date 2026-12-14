// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useSearchParams } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { CustomerDetail } from "@core/src/features/customers/presentation/customer-detail";
import { customerListReturnPath } from "@core/src/features/customers/presentation/customer-breadcrumb";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const id = "00000000-0000-4000-8000-0000000000c1";
const order = (number: number) => ({ id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`, number, source: "manual", buyer: null, createdAt: "2026-12-11T20:05:00.000Z",
  scheduledDispatchDate: null, shippedAt: null, deliveredAt: null, completedAt: null, status: "active", paymentStatus: "pending", deliveryStatus: "pending", stockDeducted: false,
  checkoutEnabledAt: null, checkoutConfirmedAt: null, sellerId: null, courier: null, toReview: false, total: { amount: 10, currency: "PEN" }, balanceDue: { amount: 10, currency: "PEN" } });

function Page() {
  const [params] = useSearchParams();
  const page = Number(params.get("page") ?? 1);
  const data = { customer: { id, name: "Carla Ríos", phone: null, document: null, lastDelivery: null, lastBilling: null, revision: "x".repeat(43) },
    orders: { kind: "loaded" as const, list: { items: [order(page)], page, pageSize: 20 as const, total: 25 } }, base: "/es-PE/orders", today: "2026-12-12" };
  return createElement(CustomerDetail, { data: data as never });
}

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; });

test("keeps the list return while paging through the customer's orders", async () => {
  const from = "/es-PE/customers?search=4567&page=3";
  const router = createMemoryRouter([{ path: "/es-PE/customers/:customerId", element: createElement(Page) }],
    { initialEntries: [{ pathname: `/es-PE/customers/${id}`, state: { from } }] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router }))));
  const next = [...document.querySelectorAll("a")].find((link) => link.textContent === "Siguiente")!;
  await act(async () => { next.click(); });
  expect(router.state.location.search).toBe("?page=2");
  expect(customerListReturnPath(router.state.location.state, router.state.location.pathname)).toBe(from);
});
