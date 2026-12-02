// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { ShownProductsPicker } from "@core/src/features/social-publications/presentation/shown-products-picker";
import type { ProductChoice, ProductSearch } from "@core/src/features/social-publications/presentation/use-product-search";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const product = (n: number, over: Partial<ProductChoice> = {}): ProductChoice =>
  ({ id: id(n), name: `Producto ${n}`, hidden: false, variantCount: 1, activeVariantCount: 1, minSalePrice: null, hasDifferentPrices: false, totalStock: 1, ...over });
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

describe("ShownProductsPicker", () => {
  let root: Root | undefined;
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; });

  const search = (over: Partial<ProductSearch> = {}): ProductSearch => ({
    text: "", status: "ready", products: [product(1), product(2)], total: 2, open: vi.fn(), close: vi.fn(), setText: vi.fn(), retry: vi.fn(), ...over,
  });
  type Props = Partial<Parameters<typeof ShownProductsPicker>[0]>;
  const element = (props: Props) => <I18nextProvider i18n={i18n}>
    <ShownProductsPicker search={search()} chosen={[]} onToggle={vi.fn()} onClose={vi.fn()} {...props} /></I18nextProvider>;
  async function mount(props: Props = {}) {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(element(props)));
  }
  const rerender = (props: Props) => act(async () => root!.render(element(props)));
  const bodyText = () => (document.body.textContent ?? "").replace(/\s/g, " ");
  const boxes = () => [...document.querySelectorAll<HTMLElement>("[role=checkbox]")];
  const button = (name: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);

  test("opens the search when it appears and closes it when it goes", async () => {
    const found = search();
    await mount({ search: found });
    expect(found.open).toHaveBeenCalledTimes(1);
    act(() => root!.unmount());
    root = undefined;
    expect(found.close).toHaveBeenCalledTimes(1);
  });

  test("lists every product as one toggle named by its name, with a search field labelled by name or SKU", async () => {
    await mount();
    expect(document.querySelector("[role=dialog]")?.textContent).toContain("Productos que mostraste");
    expect(document.querySelector("input")?.getAttribute("placeholder")).toBe("Busca por nombre o SKU");
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["false", "false"]);
    expect(document.querySelector("li label")?.textContent).toContain("Producto 1");
  });

  test("ticking and unticking tell the form at once", async () => {
    const onToggle = vi.fn();
    await mount({ onToggle, chosen: [{ id: id(2), name: "Producto 2" }] });
    await act(async () => boxes()[0].click());
    await act(async () => boxes()[1].click());
    expect(onToggle.mock.calls).toEqual([[{ id: id(1), name: "Producto 1" }, true], [{ id: id(2), name: "Producto 2" }, false]]);
  });

  test("reopening the picker shows the three chosen products ticked and Listo · 3 elegidos", async () => {
    const chosen = [1, 2, 3].map((n) => ({ id: id(n), name: `Producto ${n}` }));
    await mount({ search: search({ products: [1, 2, 3, 4].map((n) => product(n)) }), chosen });
    expect(boxes().map((box) => box.getAttribute("aria-checked"))).toEqual(["true", "true", "true", "false"]);
    expect(button("Listo · 3 elegidos")).toBeDefined();
  });

  test("reads Listo with none chosen and Listo · 1 elegido with one", async () => {
    await mount();
    expect(button("Listo")).toBeDefined();
    await rerender({ chosen: [{ id: id(1), name: "Producto 1" }] });
    expect(button("Listo · 1 elegido")).toBeDefined();
  });

  test("closes keeping what is ticked from Listo", async () => {
    const onClose = vi.fn();
    await mount({ onClose });
    await act(async () => button("Listo")!.click());
    expect(onClose).toHaveBeenCalled();
  });

  test("disables unticked rows and says the maximum at 100 products", async () => {
    const chosen = Array.from({ length: 100 }, (_, index) => ({ id: id(index + 1), name: `Producto ${index + 1}` }));
    await mount({ search: search({ products: [product(1), product(500)] }), chosen });
    expect(bodyText()).toContain("Llegaste al máximo de 100 productos.");
    expect(boxes().map((box) => box.hasAttribute("disabled"))).toEqual([false, true]);
  });

  test("does not say the maximum below 100 products", async () => {
    await mount({ chosen: [{ id: id(1), name: "Producto 1" }] });
    expect(bodyText()).not.toContain("Llegaste al máximo");
    expect(boxes().some((box) => box.hasAttribute("disabled"))).toBe(false);
  });

  test("marks hidden products Oculto and products without active variants Sin variantes activas", async () => {
    await mount({ search: search({ products: [product(1, { hidden: true }), product(2, { activeVariantCount: 0 }), product(3)] }) });
    const rows = [...document.querySelectorAll("li")].map((row) => (row.textContent ?? "").replace(/\s/g, " "));
    expect(rows[0]).toContain("Oculto");
    expect(rows[1]).toContain("Sin variantes activas");
    expect(rows[2]).not.toMatch(/Oculto|Sin variantes/);
  });

  test("shows the product photo when it has one", async () => {
    await mount({ search: search({ products: [product(1, { image: { id: id(9), url: "https://example.com/a.jpg" } })] }) });
    expect(document.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.jpg");
  });

  test("shows Mostrando los primeros 20 when the search has more", async () => {
    const products = Array.from({ length: 20 }, (_, index) => product(index + 1));
    await mount({ search: search({ products, total: 45 }) });
    expect(bodyText()).toContain("Mostrando los primeros 20. Escribe más para afinar la búsqueda.");
    await rerender({ search: search({ products, total: 20 }) });
    expect(bodyText()).not.toContain("Mostrando los primeros");
  });

  test("shows Buscando… while the first search loads", async () => {
    await mount({ search: search({ status: "loading", products: [] }) });
    expect(bodyText()).toContain("Buscando…");
  });

  test("shows No encontramos \"casaca\" when the search has no results", async () => {
    await mount({ search: search({ text: "casaca", products: [], total: 0 }) });
    expect(bodyText()).toContain("No encontramos \"casaca\"");
    await rerender({ search: search({ text: "", products: [], total: 0 }) });
    expect(bodyText()).toContain("Todavía no hay productos");
  });

  test("shows No se pudo cargar el catálogo with Reintentar when the search fails, and Reintentar searches again", async () => {
    const failed = search({ status: "error" });
    await mount({ search: failed });
    expect(bodyText()).toContain("No se pudo cargar el catálogo.");
    expect(boxes()).toHaveLength(0);
    await act(async () => button("Reintentar")!.click());
    expect(failed.retry).toHaveBeenCalled();
  });

  test("sends the typed text to the search", async () => {
    const found = search();
    await mount({ search: found });
    const input = document.querySelector<HTMLInputElement>("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "casaca");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(found.setText).toHaveBeenCalledWith("casaca");
  });
});
