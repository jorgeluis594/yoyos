// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, useLocation } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import type { ProductId } from "@core/src/features/products/domain/product";
import { replyAction, type PromotionBody } from "@core/src/features/discounts/presentation/discount-actions";
import type { StoredPromotion } from "@core/src/features/discounts/domain/promotion";
import { initialDraft, PromotionForm, type PromotionFormData } from "@core/src/features/discounts/presentation/promotion-form";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; });

const original: StoredPromotion = { id: "original", version: 3, name: "Campaña navideña", value: { kind: "percent", percent: 15 },
  productIds: ["polo", "gone"], startsOn: "2026-12-10", endsOn: "2026-12-25", switchedOff: true, createdAt: new Date("2026-12-01T00:00:00Z") };
const polo = { id: "polo" as ProductId, name: "Polo básico", hidden: false, sellable: true,
  variants: [{ salePrice: { amount: 50, currency: "PEN" as const }, volumePrices: [], label: "" }] };
const blank: PromotionFormData = { promotion: null, state: null, copyOf: null, products: [], newId: "new-id", today: "2027-01-01", currency: "PEN",
  listPath: "/es-PE/discounts", formPath: "/es-PE/discounts/promotions/new" };
const duplicate: PromotionFormData = { ...blank, copyOf: original, products: [polo] };

function List() {
  const { search } = useLocation();
  return <p>La lista{search}</p>;
}

async function mount(data: PromotionFormData, action: (body: PromotionBody) => ReturnType<typeof replyAction> = () => replyAction({ ok: true, created: true }), from?: string) {
  const Stub = createRoutesStub([
    { path: "/es-PE/discounts/promotions/new", Component: () => <PromotionForm data={data} />,
      action: async ({ request }) => action(await request.json() as PromotionBody) },
    { path: "/es-PE/discounts", Component: List },
  ]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[{ pathname: "/es-PE/discounts/promotions/new", state: from ? { from } : null }]} /></I18nextProvider>));
}

const type = (id: string, value: string) => act(async () => {
  const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const save = () => act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
const click = (text: string) => act(async () => {
  [...document.querySelectorAll<HTMLElement>("a,button")].find((element) => element.textContent === text || element.getAttribute("aria-label") === text)!.click();
});

test("a duplicate starts today without an end, with the same name, value and products", () => {
  expect(initialDraft(duplicate)).toEqual({ name: "Campaña navideña", kind: "percent", value: "15", products: [polo], missingIds: ["gone"], startsOn: "2027-01-01", endsOn: "" });
});

test("an untouched duplicate leaves without asking and a changed one asks", async () => {
  await mount(duplicate);
  await click("Cancelar");
  expect(document.body.textContent).toBe("La lista");

  act(() => root!.unmount());
  document.body.innerHTML = "";
  await mount(duplicate);
  await type("discount-name", "Live de Año Nuevo");
  await click("Cancelar");
  expect(document.body.textContent).toContain("Lo que cambiaste no se guardará");
});

test("an unavailable product of a duplicate is marked and stops the creation until it is removed", async () => {
  const sent: PromotionBody[] = [];
  await mount(duplicate, (body) => {
    sent.push(body);
    return body.productIds.includes("gone") ? replyAction({ ok: false, code: "PRODUCTS_UNAVAILABLE", productIds: ["gone"] }, 409) : replyAction({ ok: true, created: true });
  });
  expect(container.textContent).toContain("Ya no está disponible.");
  await type("discount-ends", "2027-01-05");
  await save();
  expect(container.textContent).toContain("Ya no está disponible.");
  expect(container.querySelector("form")).not.toBeNull();

  await click("Quitar Producto");
  await save();
  expect(sent.at(-1)).toMatchObject({ id: "new-id", version: null, productIds: ["polo"], startsOn: "2027-01-01", endsOn: "2027-01-05" });
  expect(document.body.textContent).toBe("La lista");
});

test("an ended discount shows its summary, no Cancelar and no save", async () => {
  await mount({ ...blank, promotion: { ...original, switchedOff: false, productIds: ["polo"] }, state: "ended", products: [polo] });
  expect(container.querySelector('[role="region"]')?.textContent).toContain("15 % de descuento");
  expect(container.querySelector('[role="region"]')?.textContent).toContain("Del 10 al 25 de diciembre");
  expect(container.textContent).toContain("Este descuento terminó y ya no se puede cambiar.");
  expect([...container.querySelectorAll("a,button")].map((element) => element.textContent)).not.toContain("Cancelar");
  expect(container.querySelector('button[type="submit"]')).toBeNull();
});

const filtered = "/es-PE/discounts?state=ended&page=2";

test("Cancelar and a saved edit return to the filtered page, and a creation to the whole list", async () => {
  const edit: PromotionFormData = { ...blank, promotion: { ...original, switchedOff: false, productIds: ["polo"], endsOn: "2027-12-25" }, state: "active", products: [polo] };
  await mount(edit, undefined, filtered);
  await click("Cancelar");
  expect(document.body.textContent).toBe("La lista?state=ended&page=2");

  act(() => root!.unmount());
  document.body.innerHTML = "";
  await mount(edit, () => replyAction({ ok: true, created: false }), filtered);
  await save();
  expect(document.body.textContent).toBe("La lista?state=ended&page=2");

  act(() => root!.unmount());
  document.body.innerHTML = "";
  await mount({ ...duplicate, copyOf: { ...original, productIds: ["polo"] } }, undefined, filtered);
  await type("discount-ends", "2027-01-05");
  await save();
  expect(document.body.textContent).toBe("La lista");
});
