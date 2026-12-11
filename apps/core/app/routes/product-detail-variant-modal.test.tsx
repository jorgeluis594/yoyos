// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Link, Outlet, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import ProductDetail, { shouldRevalidate } from "@core/app/routes/product-detail";
import type { ProductDetailResponse } from "@shared/contracts/products";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const color = id(1), rojo = id(2), azul = id(3), talla = id(5), s = id(6), m = id(7);
const variantIds = [id(60), id(61), id(62), id(63)];

/** Color (Rojo, Azul) and Talla (S, M). `onlyAzulS` keeps Azul in a single variant, whose value goes when it is deleted. */
function sample(onlyAzulS = false): ProductDetailResponse["product"] {
  const combos = [[rojo, s], [rojo, m], [azul, s], [azul, m]].filter((_, index) => !onlyAzulS || index !== 3);
  return {
    id: id(50), name: "Blusa", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
    options: [
      { id: color, name: "Color", values: [{ id: rojo, name: "Rojo" }, { id: azul, name: "Azul" }] },
      { id: talla, name: "Talla", values: [{ id: s, name: "S" }, { id: m, name: "M" }] },
    ],
    variants: combos.map(([c, size], index) => ({
      id: variantIds[index], combination: [{ optionId: color, valueId: c }, { optionId: talla, valueId: size }], sku: null, salePrice: money(10), purchasePrice: null, volumePrices: [],
      qrCode: id(70 + index), status: "active" as const, stock: 0, hasOrders: false, photoId: null,
    })),
  };
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

type Run = Readonly<{ router: ReturnType<typeof createMemoryRouter>; loads: () => number; posts: () => readonly Record<string, unknown>[] }>;

/** The product page with the real form, wiring and revalidation rule, and a variant action that answers what each test needs. */
async function mount(initial: ProductDetailResponse["product"], answer: (body: Record<string, unknown>, state: { product: ProductDetailResponse["product"] }) => unknown, mutate?: (product: ProductDetailResponse["product"]) => ProductDetailResponse["product"]): Promise<Run> {
  const state = { product: initial };
  let loads = 0;
  const posts: Record<string, unknown>[] = [];
  const router = createMemoryRouter([{
    path: "/es-PE/products", element: <><Link to="/es-PE/other">Salir</Link><Outlet /></>,
    children: [
      {
        path: ":productId", element: <ProductDetail />, shouldRevalidate,
        loader: () => { loads += 1; return { product: state.product, categories: [], catalog: "/es-PE/products", saved: false, created: false, catalogEmptied: false }; },
        action: () => null,
      },
      {
        path: ":productId/variants/:variantId",
        action: async ({ request }) => {
          const body = await request.json() as Record<string, unknown>;
          posts.push(body);
          if (body.intent === "delete" && mutate) state.product = mutate(state.product);
          return answer(body, state);
        },
      },
    ],
  }, { path: "/es-PE/other", element: <p>Otra página</p> }], { initialEntries: [`/es-PE/products/${initial.id}`] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  return { router, loads: () => loads, posts: () => posts };
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = (element: Element | undefined) => act(() => (element as HTMLElement).click());
const button = (name: string | RegExp, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find((candidate) => name instanceof RegExp ? name.test(candidate.textContent ?? "") : candidate.textContent?.trim() === name);
const modal = () => document.querySelector<HTMLElement>('[role="dialog"]');
const typeInto = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const rowButton = (label: string) => [...container.querySelectorAll("table button")].find((candidate) => candidate.textContent === label) as HTMLButtonElement | undefined;
const rowInput = (label: string, kind: "Precio de venta de" | "Stock de") => container.querySelector<HTMLInputElement>(`input[aria-label="${kind} ${label}"]`)!;
const asksToDiscard = () => document.body.textContent?.includes("¿Descartar cambios?") ?? false;
const answered = (product: ProductDetailResponse["product"], variantId: string, patch: Partial<ProductDetailResponse["product"]["variants"][number]>) =>
  ({ ...product, variants: product.variants.map((variant) => variant.id === variantId ? { ...variant, ...patch } : variant) });

test("clicking a saved row opens the variant modal without asking to discard", async () => {
  const { router } = await mount(sample(), () => null);
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  expect(modal()?.querySelector("h2")?.textContent).toBe("Rojo / S");
  expect(modal()?.textContent).toContain("Variante de Blusa");
  expect(asksToDiscard()).toBe(false);
  expect(router.state.location.pathname).toBe(`/es-PE/products/${id(50)}`);
  expect(field("#name").value).toBe("Blusa nueva");
  expect(button("Cambiar combinación")).toBeUndefined();
});

test("the modal shows a pending bulk price and stops it being pending after saving", async () => {
  const product = sample();
  const { router, posts } = await mount(product, (body) => ({ intent: "update", saved: "Variante guardada.", product: answered(product, variantIds[0], { salePrice: money(39) }), body }));
  typeInto(rowInput("Rojo / S", "Precio de venta de"), "39");
  click(rowButton("Rojo / S"));
  expect(field("#variant-salePrice").value).toBe("39.00");
  click(button("Guardar variante", modal()!));
  await flush();
  expect(posts()).toEqual([{ intent: "update", salePrice: 39 }]);
  expect(modal()?.textContent).toContain("Variante guardada.");
  click(button("Cerrar", modal()!));
  expect(modal()).toBeNull();
  expect(rowInput("Rojo / S", "Precio de venta de").value).toBe("39.00");
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(router.state.location.pathname).toBe("/es-PE/other");
});

test("the modal keeps the table's pending stock after saving a price", async () => {
  const product = sample();
  const { router } = await mount(product, () => ({ intent: "update", saved: "Variante guardada.", product: answered(product, variantIds[0], { salePrice: money(42) }) }));
  typeInto(rowInput("Rojo / S", "Stock de"), "12");
  click(rowButton("Rojo / S"));
  expect(field("#variant-stock").value).toBe("0");
  typeInto(field("#variant-salePrice"), "42");
  click(button("Guardar variante", modal()!));
  await flush();
  click(button("Cerrar", modal()!));
  expect(modal()).toBeNull();
  expect(rowInput("Rojo / S", "Precio de venta de").value).toBe("42.00");
  expect(rowInput("Rojo / S", "Stock de").value).toBe("12");
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(asksToDiscard()).toBe(true);
});

test("the modal offers Eliminar variante only without pending product edits", async () => {
  await mount(sample(), () => null);
  click(rowButton("Rojo / S"));
  expect(button("Eliminar variante", modal()!)).toBeDefined();
  click(button("Cerrar", modal()!));
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  expect(button("Eliminar variante", modal()!)).toBeUndefined();
  expect(modal()?.textContent).toContain("Guarda o descarta los cambios del producto para eliminar esta variante.");
});

test("Escape with a typed SKU asks to discard only the modal's values", async () => {
  await mount(sample(), () => null);
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  typeInto(field("#variant-sku"), "BL-1");
  act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  expect(asksToDiscard()).toBe(true);
  click(button("Descartar"));
  expect(modal()).toBeNull();
  expect(field("#name").value).toBe("Blusa nueva");
});

test("rows of a marked value do not open the modal", async () => {
  await mount(sample(), () => null);
  click(button(/Editar Color/, container));
  const azulRow = [...container.querySelectorAll<HTMLInputElement>("fieldset input")].find((input) => input.value === "Azul")!;
  click(azulRow.closest("li")!.querySelector("button[aria-label*='Quitar'], button[aria-label*='Eliminar']") ?? undefined);
  click(button("Listo", container));
  expect(rowButton("Azul / S")).toBeUndefined();
  expect(container.textContent).toContain("Azul / S");
  expect(rowButton("Rojo / S")).toBeDefined();
});

test("combinations do not open the modal while an option editor is open", async () => {
  await mount(sample(), () => null);
  click(button(/Editar Color/, container));
  expect(rowButton("Rojo / S")).toBeUndefined();
  expect(container.textContent).toContain("Rojo / S");
  click(button("Listo", container));
  expect(rowButton("Rojo / S")).toBeDefined();
});

test("saving in the modal without connection shows the connection message and keeps the typed values", async () => {
  await mount(sample(), () => ({ intent: "update", failed: true, errors: { form: "No se pudo guardar. Revisa tu conexión e inténtalo otra vez." } }));
  click(rowButton("Rojo / S"));
  typeInto(field("#variant-sku"), "BL-1");
  click(button("Guardar variante", modal()!));
  await flush();
  expect(modal()?.textContent).toContain("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.");
  expect(modal()?.textContent).not.toContain("Variante guardada.");
  expect(field("#variant-sku").value).toBe("BL-1");
});

test("deleting the last variant of Azul says its value goes, closes the modal and shows the form without Azul", async () => {
  const withoutAzul = (product: ProductDetailResponse["product"]) => ({
    ...product, structureVersion: 2, updatedAt: "2026-10-27T00:00:00.000Z",
    options: product.options.map((option) => option.id === color ? { ...option, values: option.values.filter((value) => value.id !== azul) } : option),
    variants: product.variants.filter((variant) => variant.combination.every((entry) => entry.valueId !== azul)),
  });
  const { loads, posts } = await mount(sample(true), () => ({ intent: "delete", deleted: true }), withoutAzul);
  expect(loads()).toBe(1);
  click(rowButton("Azul / S"));
  click(button("Eliminar variante", modal()!));
  expect(document.body.textContent).toContain("«Azul» se quitará de Color porque no le quedan variantes.");
  const confirm = [...document.querySelectorAll("[role=dialog]")].at(-1)!;
  click(button("Eliminar variante", confirm));
  await flush();
  expect(posts()).toEqual([{ intent: "delete" }]);
  expect(loads()).toBe(2);
  expect(modal()).toBeNull();
  expect(container.textContent).toContain("Variante eliminada.");
  expect(container.textContent).not.toContain("Azul");
  expect(rowButton("Rojo / S")).toBeDefined();
});

test("the product page does not revalidate after a variant update from the modal and reloads once after a delete", async () => {
  const product = sample();
  const { loads } = await mount(product, (body) => body.intent === "delete" ? { intent: "delete", deleted: true } : { intent: "status", saved: "Variante desactivada.", product: answered(product, variantIds[0], { status: "inactive" }) });
  click(rowButton("Rojo / S"));
  click(button("Desactivar variante", modal()!));
  click(button("Desactivar", [...document.querySelectorAll("[role=dialog]")].at(-1)!));
  await flush();
  expect(modal()?.textContent).toContain("Variante desactivada.");
  expect(loads()).toBe(1);
});

test("an in-doubt status answer offers Recargar producto, which asks to discard when the form has edits", async () => {
  await mount(sample(), () => ({ intent: "status", failed: true, errors: { inDoubt: "No se pudo confirmar el cambio. Recarga el producto para ver su estado." } }));
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  click(button("Desactivar variante", modal()!));
  click(button("Desactivar", [...document.querySelectorAll("[role=dialog]")].at(-1)!));
  await flush();
  expect(modal()?.textContent).toContain("Recarga el producto para ver su estado.");
  click(button("Recargar producto", modal()!));
  expect(asksToDiscard()).toBe(true);
});

test("a newly opened modal does not show or adopt the previous variant's answer", async () => {
  const product = sample();
  const { router } = await mount(product, () => ({ intent: "update", saved: "Variante guardada.", product: answered(product, variantIds[0], { sku: "A-1" }) }));
  click(rowButton("Rojo / S"));
  typeInto(field("#variant-sku"), "A-1");
  click(button("Guardar variante", modal()!));
  await flush();
  click(button("Cerrar", modal()!));
  typeInto(rowInput("Rojo / M", "Precio de venta de"), "60");
  click(rowButton("Rojo / M"));
  expect(modal()?.textContent).not.toContain("Variante guardada.");
  expect(field("#variant-salePrice").value).toBe("60.00");
  click(button("Cerrar", modal()!));
  expect(rowInput("Rojo / M", "Precio de venta de").value).toBe("60");
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(asksToDiscard()).toBe(true);
});

test("deactivating from the modal keeps the price typed in the table pending", async () => {
  const product = sample();
  const { router } = await mount(product, () => ({ intent: "status", saved: "Variante desactivada.", product: answered(product, variantIds[0], { status: "inactive" }) }));
  typeInto(rowInput("Rojo / S", "Precio de venta de"), "60");
  click(rowButton("Rojo / S"));
  click(button("Desactivar variante", modal()!));
  click(button("Desactivar", [...document.querySelectorAll("[role=dialog]")].at(-1)!));
  await flush();
  expect(modal()?.textContent).toContain("Variante desactivada.");
  expect(field("#variant-salePrice").value).toBe("60.00");
  click(button("Cerrar", modal()!));
  expect(modal()).toBeNull();
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(asksToDiscard()).toBe(true);
});

const rowImage = (label: string) => container.querySelector(`[aria-label="Seleccionar ${label}"]`)?.closest("tr")?.querySelector("img")?.getAttribute("src");

test("Guardar variante leaves a pending chosen photo pending", async () => {
  const product = { ...sample(), photos: [{ id: id(200), url: "https://img.test/0.png" }, { id: id(201), url: "https://img.test/1.png" }] };
  const { router, posts } = await mount(product, (body) => ({ intent: "update", saved: "Variante guardada.", product: answered(product, variantIds[0], { salePrice: money(12) }), body }));
  click(container.querySelector('[aria-label="Seleccionar Rojo / S"]')!);
  click(button("Elegir foto"));
  click(modal()!.querySelector('[role=radio][aria-label="Foto 2 de 2"]')!);
  click(button("Aplicar", modal()!));
  expect(rowImage("Rojo / S")).toBe("https://img.test/1.png");
  click(rowButton("Rojo / S"));
  expect(modal()?.textContent).toContain("Guarda o descarta los cambios del producto para eliminar esta variante.");
  typeInto(field("#variant-salePrice"), "12");
  click(button("Guardar variante", modal()!));
  await flush();
  expect(posts()).toEqual([{ intent: "update", salePrice: 12 }]);
  click(button("Cerrar", modal()!));
  expect(rowImage("Rojo / S")).toBe("https://img.test/1.png");
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(asksToDiscard()).toBe(true);
});
