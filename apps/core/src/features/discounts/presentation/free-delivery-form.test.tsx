// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { parseFreeDelivery } from "@core/src/features/discounts/domain/free-delivery";
import { freeDeliveryBodySchema, promotionBodySchema, replyAction, type FreeDeliveryBody } from "@core/src/features/discounts/presentation/discount-actions";
import { FreeDeliveryForm, type FreeDeliveryFormData } from "@core/src/features/discounts/presentation/free-delivery-form";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

const data: FreeDeliveryFormData = { freeDelivery: null, state: null, copyOf: null, zones: [{ id: "z", name: "Centro", enabled: true }], newId: "new-id", today: "2026-12-20",
  currency: "PEN", listPath: "/es-PE/discounts", formPath: "/es-PE/discounts/free-deliveries/new", deliveryPath: "/es-PE/settings/delivery" };

async function mount(action: (body: FreeDeliveryBody) => ReturnType<typeof replyAction>) {
  const Stub = createRoutesStub([
    { path: "/es-PE/discounts/free-deliveries/new", Component: () => <FreeDeliveryForm data={data} />,
      action: async ({ request }) => action(await request.json() as FreeDeliveryBody) },
    { path: "/es-PE/discounts/free-deliveries/:discountId", Component: () => <p>Envío guardado</p> },
  ]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/discounts/free-deliveries/new"]} /></I18nextProvider>));
}

const type = (id: string, value: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const save = () => act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const fill = async () => { await type("discount-name", "Envío gratis"); await type("discount-minimum", "100"); };

test("a refusal that names no field is told on the screen", async () => {
  await mount(() => replyAction({ ok: false, code: "INVALID_DISCOUNT" }, 400));
  await fill();
  await save();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("No se pudo guardar");
});

test("a date with a long year reaches the domain, which names the field", () => {
  const shared = { id: crypto.randomUUID(), version: null, name: "Envío", startsOn: "20261-12-27", endsOn: "20261-12-27" };
  const delivery = freeDeliveryBodySchema.parse({ ...shared, minimum: 100, zones: { kind: "all" } });
  expect(promotionBodySchema.safeParse({ ...shared, value: { kind: "percent", percent: 10 }, productIds: [] }).success).toBe(true);
  expect(parseFreeDelivery(delivery)).toMatchObject({ success: false, error: { field: "startsOn" } });
});

test("«Recargar» after a creation that was stored opens that discount, without asking to discard", async () => {
  const sent: FreeDeliveryBody[] = [];
  await mount((body) => {
    sent.push(body);
    return replyAction({ ok: false, code: sent.length === 1 ? "NOT_SENT" : "DISCOUNT_CHANGED" }, sent.length === 1 ? 503 : 409);
  });
  await fill();
  await save();
  await type("discount-minimum", "150");
  await save();
  expect(sent.map((body) => body.id)).toEqual(["new-id", "new-id"]);

  const reload = [...container.querySelectorAll("button")].find((button) => button.textContent === "Recargar")!;
  await act(async () => reload.click());
  expect(document.body.textContent).toContain("Envío guardado");
  expect(document.body.textContent).not.toContain("Lo que cambiaste no se guardará");
});
