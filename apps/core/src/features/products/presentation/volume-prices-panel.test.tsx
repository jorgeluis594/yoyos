// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { EditorTier } from "@shared/product-variants";
import { VolumePricesField } from "@core/src/features/products/presentation/volume-prices-panel";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let container: HTMLDivElement;
let root: Root;
let changes: (readonly EditorTier[])[];

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  changes = [];
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

function Harness({ initial, salePrice }: Readonly<{ initial: readonly EditorTier[]; salePrice: number | null }>) {
  const [tiers, setTiers] = useState(initial);
  return <VolumePricesField tiers={tiers} salePrice={salePrice} currency="PEN" subtitle="S / Azul" onChange={(next) => { changes.push(next); setTiers(next); }} />;
}
function mount(initial: readonly EditorTier[] = [], salePrice: number | null = 10) {
  act(() => root.render(<I18nextProvider i18n={i18n}><Harness initial={initial} salePrice={salePrice} /></I18nextProvider>));
}
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const link = () => container.querySelector<HTMLButtonElement>("button[data-volume-prices-link]")!;
const panel = () => document.querySelector<HTMLElement>("[role=dialog]");
const input = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const button = (name: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name || candidate.getAttribute("aria-label") === name)!;
const click = (element: Element) => act(() => (element as HTMLElement).click());
function type(element: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const fillRow = (n: number, min: string, price: string) => { type(input(`Desde, tramo ${n}`), min); type(input(`Precio por unidad, tramo ${n}`), price); };

test("shows one empty row and the sale price reference on open", async () => {
  mount();
  expect(link().textContent).toBe("+ Precios por volumen");
  expect(link().getAttribute("aria-label")).toBe("Agregar precios por volumen");
  click(link());
  await settle();
  expect(panel()?.textContent).toContain("Precios por volumen");
  expect(panel()?.textContent).toContain("S / Azul");
  expect(plain(panel()?.textContent)).toContain("Precio de venta: S/ 10.00 por unidad");
  expect(document.querySelectorAll("input")).toHaveLength(2);
  expect(document.activeElement).toBe(input("Desde, tramo 1"));
});

test("with no sale price the reference asks for it and Listo skips only the check against it", async () => {
  mount([], null);
  click(link());
  expect(panel()?.textContent).toContain("Escribe el precio de venta para compararlos.");
  fillRow(1, "10", "8");
  click(button("Listo"));
  expect(changes).toEqual([[{ minQuantity: 10, unitPrice: 8 }]]);
});

test("Listo with a duplicate minimum keeps the panel open, marks the second row and focuses it", async () => {
  mount();
  click(link());
  fillRow(1, "10", "8");
  click(button("Agregar tramo"));
  fillRow(2, "10", "7");
  click(button("Listo"));
  await settle();
  expect(panel()).not.toBeNull();
  expect(panel()?.textContent).toContain("Ya hay un tramo desde 10 unidades.");
  expect(input("Desde, tramo 2").getAttribute("aria-invalid")).toBe("true");
  expect(input("Desde, tramo 1").getAttribute("aria-invalid")).toBeNull();
  expect(document.activeElement).toBe(input("Desde, tramo 2"));
  expect(input("Precio por unidad, tramo 2").value).toBe("7");
  expect(changes).toEqual([]);
});

test("refuses prices at or above the sale price, equal tiers and «Desde 1» with their texts", async () => {
  mount();
  click(link());
  fillRow(1, "1", "10");
  click(button("Listo"));
  expect(panel()?.textContent).toContain("Desde 2 unidades. Para 1 unidad se cobra el precio de venta.");
  expect(plain(panel()?.textContent)).toContain("Debe ser menor que el precio de venta (S/ 10.00).");
  fillRow(1, "10", "8");
  click(button("Agregar tramo"));
  fillRow(2, "50", "8");
  click(button("Listo"));
  expect(plain(panel()?.textContent)).toContain("Debe ser menor que el precio desde 10 unidades (S/ 8.00).");
  expect(document.activeElement).toBe(input("Precio por unidad, tramo 2"));
});

test("Listo applies the rows sorted and the link reads «Precios por volumen · 2 tramos»", async () => {
  mount();
  click(link());
  fillRow(1, "50", "6");
  click(button("Agregar tramo"));
  fillRow(2, "10", "8");
  click(button("Listo"));
  await settle();
  expect(panel()).toBeNull();
  expect(changes).toEqual([[{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]]);
  expect(link().textContent).toBe("Precios por volumen · 2 tramos");
  expect(link().getAttribute("aria-label")).toBe("Precios por volumen, 2 tramos");
  expect(document.activeElement).toBe(link());
});

test("a panel opened with saved tiers lists them sorted, and removing every row leaves none", async () => {
  mount([{ minQuantity: 50, unitPrice: 6 }, { minQuantity: 10, unitPrice: 8 }]);
  expect(link().textContent).toBe("Precios por volumen · 2 tramos");
  click(link());
  expect(input("Desde, tramo 1").value).toBe("10");
  expect(input("Desde, tramo 2").value).toBe("50");
  click(button("Quitar tramo 2"));
  expect(document.querySelector("[aria-live=polite]")?.textContent).toBe("Tramo 2 quitado");
  click(button("Quitar tramo 1"));
  expect(panel()?.textContent).toContain("Sin precios por volumen. Todas las unidades se cobran al precio de venta.");
  click(button("Listo"));
  expect(changes).toEqual([[]]);
  expect(link().textContent).toBe("+ Precios por volumen");
});

test("removing a row moves focus to the next row's Desde and, after the last, to Agregar tramo", async () => {
  mount([{ minQuantity: 10, unitPrice: 8 }, { minQuantity: 50, unitPrice: 6 }]);
  click(link());
  click(button("Quitar tramo 1"));
  await settle();
  expect(document.activeElement).toBe(input("Desde, tramo 1"));
  expect(input("Desde, tramo 1").value).toBe("50");
  click(button("Quitar tramo 1"));
  await settle();
  expect(panel()?.textContent).toContain("Sin precios por volumen");
  expect(document.activeElement).toBe(button("Agregar tramo"));
});

test("closing with typed rows asks «¿Descartar cambios?»; Seguir editando keeps them and Descartar leaves the link as it was", async () => {
  mount();
  click(link());
  fillRow(1, "10", "8");
  click(button("Cancelar"));
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  click(button("Seguir editando"));
  expect(input("Desde, tramo 1").value).toBe("10");
  click(button("Cancelar"));
  click(button("Descartar"));
  await settle();
  expect(panel()).toBeNull();
  expect(changes).toEqual([]);
  expect(link().textContent).toBe("+ Precios por volumen");
  expect(document.activeElement).toBe(link());
});

test("closing without changes does not ask", async () => {
  mount();
  click(link());
  click(button("Cancelar"));
  await settle();
  expect(panel()).toBeNull();
});

test("a minimum above 99 shows the non-blocking hint", () => {
  mount();
  click(link());
  fillRow(1, "100", "5");
  expect(panel()?.textContent).toContain("En el catálogo y en los pedidos por chat se piden hasta 99 unidades");
  click(button("Listo"));
  expect(changes).toEqual([[{ minQuantity: 100, unitPrice: 5 }]]);
});

test("the sixth row is replaced by the maximum notice", () => {
  mount();
  click(link());
  for (let row = 1; row < 5; row += 1) click(button("Agregar tramo"));
  expect(document.querySelectorAll("input[aria-label^='Desde, tramo']")).toHaveLength(5);
  expect(button("Agregar tramo")).toBeUndefined();
  expect(panel()?.textContent).toContain("Llegaste al máximo de 5 tramos.");
});

test("the link turns into the error text and reads «revisa 1 tramo» when the form asks for a review", () => {
  act(() => root.render(<I18nextProvider i18n={i18n}><VolumePricesField tiers={[{ minQuantity: 10, unitPrice: 8 }]} salePrice={7} currency="PEN" review={1} onChange={() => undefined} /></I18nextProvider>));
  expect(link().textContent).toBe("Precios por volumen · revisa 1 tramo");
  expect(link().getAttribute("aria-label")).toBe("Precios por volumen, revisa 1 tramo");
  expect(link().className).toContain("text-destructive");
});
