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
import { withQueries } from "@core/tests/render-with-queries";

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
async function mount(initial: ProductDetailResponse["product"], answer: (body: Record<string, unknown>, state: { product: ProductDetailResponse["product"] }) => unknown, mutate?: (product: ProductDetailResponse["product"]) => ProductDetailResponse["product"], places: object = {}): Promise<Run> {
  const state = { product: initial };
  let loads = 0;
  const posts: Record<string, unknown>[] = [];
  const router = createMemoryRouter([{
    path: "/es-PE/products", element: <><Link to="/es-PE/other">Salir</Link><Outlet /></>,
    children: [
      {
        path: ":productId", element: <ProductDetail />, shouldRevalidate,
        loader: () => { loads += 1; return { canManage: true, product: state.product, categories: [], catalog: "/es-PE/products", saved: false, created: false, catalogEmptied: false, ...places }; },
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
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
  return { router, loads: () => loads, posts: () => posts };
}

const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = (element: Element | undefined) => act(() => (element as HTMLElement).click());
const button = (name: string | RegExp, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find((candidate) => name instanceof RegExp ? name.test(candidate.textContent ?? "") : candidate.textContent?.trim() === name);
const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1);
const typeInto = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const rowButton = (label: string) => [...container.querySelectorAll<HTMLButtonElement>("li button[aria-label]")].find((candidate) => candidate.getAttribute("aria-label")!.startsWith(`Editar ${label},`));
const panelTitle = () => container.querySelector<HTMLElement>("h3[tabindex]");
const asksToDiscard = () => document.body.textContent?.includes("¿Descartar cambios?") ?? false;
const answered = (product: ProductDetailResponse["product"], variantId: string, patch: Partial<ProductDetailResponse["product"]["variants"][number]>) =>
  ({ ...product, variants: product.variants.map((variant) => variant.id === variantId ? { ...variant, ...patch } : variant) });
const deactivate = () => {
  click(button("Desactivar variante", container));
  click(button("Desactivar", dialog()!));
};

test("clicking a saved row opens it in the panel with its actions, without asking to discard or showing its QR", async () => {
  const { router } = await mount(sample(), () => null);
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  expect(panelTitle()?.textContent).toBe("Rojo / S");
  expect(document.activeElement).toBe(panelTitle());
  expect(button("Imprimir etiqueta", container)).toBeDefined();
  expect(button("Desactivar variante", container)).toBeDefined();
  expect(container.querySelector("svg[aria-label^='QR']")).toBeNull();
  expect(asksToDiscard()).toBe(false);
  expect(router.state.location.pathname).toBe(`/es-PE/products/${id(50)}`);
  expect(field("#name").value).toBe("Blusa nueva");
});

test("the panel offers Eliminar variante only without pending product edits", async () => {
  await mount(sample(), () => null);
  click(rowButton("Rojo / S"));
  expect(button("Eliminar variante", container)).toBeDefined();
  typeInto(field("#panel-sku"), "BL-1");
  expect(button("Eliminar variante", container)).toBeUndefined();
  expect(container.textContent).toContain("Guarda o descarta los cambios del producto para eliminar esta variante.");
  expect(container.textContent).toContain("La etiqueta usa los datos guardados.");
});

test("rows of a marked value cannot be opened, and no row opens while an option editor is open", async () => {
  await mount(sample(), () => null);
  click(button(/Editar Color/, container));
  expect(rowButton("Rojo / S")?.disabled).toBe(true);
  const azulRow = [...container.querySelectorAll<HTMLInputElement>("fieldset input")].find((input) => input.value === "Azul")!;
  click(azulRow.closest("li")!.querySelector("button[aria-label*='Quitar'], button[aria-label*='Eliminar']") ?? undefined);
  click(button("Listo", container));
  expect(rowButton("Azul / S")).toBeUndefined();
  expect(container.textContent).toContain("Azul / S");
  expect(rowButton("Rojo / S")?.disabled).toBe(false);
});

test("deleting the last variant of Azul says its value goes and shows the form without Azul", async () => {
  const withoutAzul = (product: ProductDetailResponse["product"]) => ({
    ...product, structureVersion: 2, updatedAt: "2026-10-27T00:00:00.000Z",
    options: product.options.map((option) => option.id === color ? { ...option, values: option.values.filter((value) => value.id !== azul) } : option),
    variants: product.variants.filter((variant) => variant.combination.every((entry) => entry.valueId !== azul)),
  });
  const { loads, posts } = await mount(sample(true), () => ({ intent: "delete", deleted: true }), withoutAzul);
  expect(loads()).toBe(1);
  click(rowButton("Azul / S"));
  click(button("Eliminar variante", container));
  expect(document.body.textContent).toContain("«Azul» se quitará de Color porque no le quedan variantes.");
  click(button("Eliminar variante", dialog()!));
  await flush();
  expect(posts()).toEqual([{ intent: "delete" }]);
  expect(loads()).toBe(2);
  expect(container.textContent).toContain("Variante eliminada.");
  expect(container.textContent).not.toContain("Azul");
  expect(rowButton("Rojo / S")).toBeDefined();
});

test("deactivating from the panel does not reload the page and keeps a typed price pending", async () => {
  const product = sample();
  const { router, loads } = await mount(product, () => ({ intent: "status", saved: "Variante desactivada.", product: answered(product, variantIds[0], { status: "inactive" }) }));
  click(rowButton("Rojo / S"));
  typeInto(field("#panel-salePrice"), "60");
  deactivate();
  await flush();
  expect(container.textContent).toContain("Variante desactivada.");
  expect(container.textContent).toContain("Desactivada: no se vende ni aparece en tu tienda.");
  expect(field("#panel-salePrice").value).toBe("60");
  expect(button("Activar variante", container)).toBeDefined();
  expect(loads()).toBe(1);
  await act(async () => { await router.navigate("/es-PE/other"); });
  expect(asksToDiscard()).toBe(true);
});

test("an in-doubt status answer offers Recargar producto, which asks to discard when the form has edits", async () => {
  await mount(sample(), () => ({ intent: "status", failed: true, errors: { inDoubt: "No se pudo confirmar el cambio. Recarga el producto para ver su estado." } }));
  typeInto(field("#name"), "Blusa nueva");
  click(rowButton("Rojo / S"));
  deactivate();
  await flush();
  expect(container.textContent).toContain("Recarga el producto para ver su estado.");
  click([...container.querySelectorAll("[role=alert] button, [data-slot=alert] button")].find((candidate) => candidate.textContent === "Recargar producto"));
  expect(asksToDiscard()).toBe(true);
});

test("opening another variant does not show the previous variant's answer", async () => {
  const product = sample();
  await mount(product, () => ({ intent: "status", saved: "Variante desactivada.", product: answered(product, variantIds[0], { status: "inactive" }) }));
  click(rowButton("Rojo / S"));
  deactivate();
  await flush();
  expect(container.textContent).toContain("Variante desactivada.");
  click(rowButton("Rojo / M"));
  expect(panelTitle()?.textContent).toBe("Rojo / M");
  expect(container.textContent).not.toContain("Variante desactivada.");
});

test("an inactive variant with orders says it cannot be deleted without offering to deactivate it", async () => {
  const product = sample();
  const inactive = answered(product, variantIds[0], { status: "inactive", hasOrders: true });
  await mount(inactive, () => null);
  click(rowButton("Rojo / S"));
  expect(container.textContent).toContain("Tiene pedidos, por eso no se puede eliminar.");
  expect(container.textContent).not.toContain("Puedes desactivarla");
  expect(button("Activar variante", container)).toBeDefined();
});

test("while a status answer is pending the rows and the head checkbox are locked, so the answer lands on the variant that sent it", async () => {
  const product = sample();
  let release: (value: unknown) => void = () => undefined;
  await mount(product, () => new Promise((resolve) => { release = resolve; }));
  click(rowButton("Rojo / S"));
  deactivate();
  await flush();
  expect(rowButton("Rojo / M")?.disabled).toBe(true);
expect(container.querySelector<HTMLButtonElement>('button[role="checkbox"][aria-label="Todas las variantes"]')?.disabled).toBe(true);
  expect(panelTitle()?.textContent).toBe("Rojo / S");
  release({ intent: "status", saved: "Variante desactivada.", product: answered(product, variantIds[0], { status: "inactive" }) });
  await flush();
  expect(rowButton("Rojo / M")?.disabled).toBe(false);
  expect(panelTitle()?.textContent).toContain("Rojo / S");
  expect(container.textContent).toContain("Variante desactivada.");
  expect(rowButton("Rojo / S")?.getAttribute("aria-label")).toContain("desactivada");
  expect(button("Activar variante", container)).toBeDefined();
});

const warehouses = [{ id: id(1001), name: "Principal" }, { id: id(1002), name: "Surco" }];
/** The page with two warehouses, «Principal» chosen. `surco` is what Surco holds when it is read; each read is counted. */
async function mountWarehouses(answer: Parameters<typeof mount>[1] = () => null, mutate?: Parameters<typeof mount>[2], surco = 5) {
  const held = { surco, reads: 0 };
  vi.stubGlobal("fetch", vi.fn(async () => {
    held.reads += 1;
    return Response.json({ warehouses, variants: variantIds.map((variantId) => ({ variantId, units: [{ warehouseId: id(1001), quantity: 0 }, { warehouseId: id(1002), quantity: held.surco }] })) });
  }));
  const run = await mount(sample(), answer, mutate, { warehouses, selected: id(1001), noWarehouse: false });
  await flush();
  return { ...run, held };
}
async function save() {
  typeInto(field("#name"), "Blusa nueva");
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
}
async function chooseSurco() {
  await act(async () => field("#product-warehouse").click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent!.startsWith("Surco"))!.click());
}

test("a save that leaves the loaded counts equal reads the stock per warehouse again", async () => {
  const { held, loads } = await mountWarehouses();
  expect(held.reads).toBe(1);
  await save();
  expect(loads()).toBe(2);
  expect(held.reads).toBe(2);
});

test("choosing the warehouse again after a save starts from its new count", async () => {
  const { held } = await mountWarehouses();
  click(rowButton("Rojo / S"));
  held.surco = 3;
  await save();
  await chooseSurco();
  click(rowButton("Rojo / S"));
  expect(field("#panel-stock").value).toBe("3");
});

test("reloading the product reads the stock per warehouse again", async () => {
  const { held } = await mountWarehouses(() => ({ intent: "status", failed: true, errors: { inDoubt: "No se pudo confirmar el cambio." } }));
  click(rowButton("Rojo / S"));
  deactivate();
  await flush();
  click([...container.querySelectorAll("[role=alert] button, [data-slot=alert] button")].find((candidate) => candidate.textContent === "Recargar producto"));
  await flush();
  expect(held.reads).toBe(2);
});

test("deleting a variant reads the stock per warehouse again", async () => {
  // No units anywhere, so the variant can be deleted.
  const { held } = await mountWarehouses(() => ({ intent: "delete", deleted: true }), (product) => product, 0);
  click(rowButton("Rojo / S"));
  click(button("Eliminar variante", container));
  click(button("Eliminar variante", dialog()!));
  await flush();
  expect(held.reads).toBe(2);
});

test("a status change does not read the stock per warehouse again and keeps a typed price", async () => {
  const { held } = await mountWarehouses((_, state) => ({ intent: "status", saved: "Variante desactivada.", product: answered(state.product, variantIds[0]!, { status: "inactive" }) }));
  click(rowButton("Rojo / S"));
  typeInto(field("#panel-salePrice"), "60");
  deactivate();
  await flush();
  expect(held.reads).toBe(1);
  expect(field("#panel-salePrice").value).toBe("60");
});
