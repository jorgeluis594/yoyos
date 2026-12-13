// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { ProductCategoriesCard, type CategorySource } from "@core/src/features/products/presentation/product-categories-card";
import type { CategoryChip } from "@core/src/features/products/presentation/product-editor-model";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

const listed = [{ id: "c1", name: "Polos" }, { id: "c2", name: "Casacas" }];
const changes: (readonly CategoryChip[])[] = [];

function mount(initial: readonly CategoryChip[] = [], source: Partial<CategorySource> = {}) {
  const load = vi.fn();
  const full: CategorySource = { status: "ready", categories: listed, load, ...source };
  function Harness() {
    const [chips, setChips] = useState(initial);
    return <I18nextProvider i18n={i18n}><ProductCategoriesCard chips={chips} source={full} onChange={(next) => { changes.push(next); setChips(next); }} /></I18nextProvider>;
  }
  act(() => root.render(<Harness />));
  return { load };
}
const addLink = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Agregar categoría")!;
const search = () => container.querySelector<HTMLInputElement>("input[role=combobox]")!;
const options = () => [...container.querySelectorAll("[role=option]")].map((option) => option.textContent);
const chipNames = () => [...container.querySelectorAll("[data-testid=category-chip]")].map((chip) => chip.textContent);
function type(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search(), value);
    search().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const key = (name: string) => act(() => { search().dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true })); });
const open = () => act(() => addLink().click());

test("shows the chips, the caption and the add link, and loads the list only when the search opens", () => {
  const { load } = mount([{ id: "c1", name: "Polos" }], { status: "idle", categories: [] });
  expect(container.textContent).toContain("Agrupan tus productos en el catálogo.");
  expect(chipNames()).toEqual(["Polos"]);
  expect(load).not.toHaveBeenCalled();
  open();
  expect(load).toHaveBeenCalledTimes(1);
});

test("typing «pol» with «Polos» highlights «Polos» first and Enter assigns it without creating «pol»", () => {
  mount();
  open();
  type("pol");
  expect(options()).toEqual(["Polos", "Crear «pol»"]);
  expect(container.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("Polos");
  key("Enter");
  expect(chipNames()).toEqual(["Polos"]);
  expect(changes.at(-1)).toEqual([{ id: "c1", name: "Polos" }]);
});

test("typing «polos» with «Polos» shows only «Polos» and no create option", () => {
  mount();
  open();
  type("polos");
  expect(options()).toEqual(["Polos"]);
});

test("with no match the create option is first and highlighted, and Enter adds a chip to create", () => {
  mount();
  open();
  type("Liquidación");
  expect(options()).toEqual(["Crear «Liquidación»"]);
  expect(container.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("Crear «Liquidación»");
  key("Enter");
  expect(changes.at(-1)).toEqual([{ id: null, name: "Liquidación" }]);
});

test("a name already on the product shows «Ya está en este producto.» and no options", () => {
  mount([{ id: "c1", name: "Polos" }]);
  open();
  type("polos");
  expect(options()).toEqual([]);
  expect(container.textContent).toContain("Ya está en este producto.");
});

test("the form's company-limit text names Productos › Gestionar categorías", () => {
  const full = Array.from({ length: 100 }, (_, n) => ({ id: `k${n}`, name: `Categoría ${n}` }));
  mount([], { categories: full });
  open();
  type("Medias");
  expect(container.textContent).toContain("Llegaste al máximo de 100 categorías. Para crear otra, elimina alguna en Productos › Gestionar categorías.");
});

test("at ten chips the add link is replaced by the limit text", () => {
  mount(Array.from({ length: 10 }, (_, n) => ({ id: `k${n}`, name: `C${n}` })));
  expect(container.querySelector("button[aria-label='Quitar C0']")).not.toBeNull();
  expect(addLink()).toBeUndefined();
  expect(container.textContent).toContain("Llegaste al máximo de 10 categorías.");
});

test("removing a chip changes the list and Escape closes the search", () => {
  mount([{ id: "c1", name: "Polos" }, { id: "c2", name: "Casacas" }]);
  act(() => (container.querySelector("button[aria-label='Quitar Polos']") as HTMLButtonElement).click());
  expect(changes.at(-1)).toEqual([{ id: "c2", name: "Casacas" }]);
  open();
  key("Escape");
  expect(search()).toBeNull();
});

test("shows the loading text, the retry on a failed load and the first-category hint", () => {
  const { load } = mount([], { status: "loading", categories: [] });
  open();
  expect(container.textContent).toContain("Cargando categorías…");
  act(() => root.unmount());
  root = createRoot(container);
  const failing = mount([], { status: "error", categories: [] });
  open();
  expect(container.textContent).toContain("No pudimos cargar tus categorías.");
  act(() => ([...container.querySelectorAll("button")].find((button) => button.textContent === "Reintentar") as HTMLButtonElement).click());
  expect(failing.load).toHaveBeenCalledTimes(1);
  expect(load).not.toHaveBeenCalled();
  act(() => root.unmount());
  root = createRoot(container);
  mount([], { status: "ready", categories: [] });
  open();
  expect(container.textContent).toContain("Escribe el nombre de tu primera categoría.");
});

test("the search says every category is already on the product when nothing is left to offer, and typing offers Crear", () => {
  mount([{ id: "c1", name: "Polos" }, { id: "c2", name: "Casacas" }]);
  open();
  expect(options()).toEqual([]);
  expect(container.textContent).toContain("Ya agregaste todas tus categorías. Escribe un nombre para crear otra.");
  expect(container.textContent).not.toContain("Escribe el nombre de tu primera categoría.");
  type("Medias");
  expect(options()).toEqual(["Crear «Medias»"]);
  expect(container.textContent).not.toContain("Ya agregaste todas tus categorías.");
});

test("an exact match is first and highlighted even when another name sorts before it, and Enter assigns it", () => {
  mount([], { categories: [{ id: "c9", name: "Mini polos" }, ...listed] });
  open();
  type("polos");
  expect(options()).toEqual(["Polos", "Mini polos"]);
  expect(container.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("Polos");
  key("Enter");
  expect(changes.at(-1)).toEqual([{ id: "c1", name: "Polos" }]);
});

test("opening the search with nothing typed lists the categories A–Z, none highlighted, and Enter does nothing", () => {
  changes.length = 0;
  mount();
  open();
  expect(options()).toEqual(["Casacas", "Polos"]);
  expect(container.querySelector("[role=option][aria-selected=true]")).toBeNull();
  key("Enter");
  expect(changes).toEqual([]);
  key("ArrowDown");
  expect(container.querySelector("[role=option][aria-selected=true]")?.textContent).toBe("Casacas");
});

test("after a failed load a typed name can still be created, and the error text and Reintentar stay", () => {
  changes.length = 0;
  mount([], { status: "error", categories: [] });
  open();
  type("Liquidación");
  expect(options()).toEqual(["Crear «Liquidación»"]);
  expect(container.textContent).toContain("No pudimos cargar tus categorías.");
  key("Enter");
  expect(changes.at(-1)).toEqual([{ id: null, name: "Liquidación" }]);
});

test("focus returns to «Agregar categoría» after Esc and after picking an option", () => {
  mount();
  open();
  key("Escape");
  expect(document.activeElement).toBe(addLink());
  open();
  type("polos");
  key("Enter");
  expect(document.activeElement).toBe(addLink());
});
