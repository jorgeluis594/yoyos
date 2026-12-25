// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import ProductList from "@core/app/routes/product-list";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const item = (n: number, name: string, hidden: boolean) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, name, hidden, variantCount: 1, activeVariantCount: 1, sku: `SKU${n}`,
  minSalePrice: { amount: 10, currency: "PEN" as const }, hasDifferentPrices: false, totalStock: 4, categories: [] as string[],
});
const categories = [{ id: "00000000-0000-4000-8000-0000000000c1", name: "Casacas" }, { id: "00000000-0000-4000-8000-0000000000c2", name: "Liquidación" }];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

test("the list shows the Oculto badge with an eye-off icon for a hidden product", async () => {
  const list = { items: [item(1, "Casaca jean", true), item(2, "Polo básico", false)], page: 1, pageSize: 20, total: 2 };
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: () => ({ canManage: true, list, search: "", base: "/es-PE/products", categories, categoryId: "" }) }], { initialEntries: ["/es-PE/products"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const rows = [...container.querySelectorAll("tbody tr")];
  const jacket = rows.find((row) => row.textContent?.includes("Casaca jean"))!;
  const polo = rows.find((row) => row.textContent?.includes("Polo básico"))!;
  expect(jacket.textContent).toContain("Oculto");
  expect(jacket.querySelector("svg.lucide-eye-off")).not.toBeNull();
  const link = jacket.querySelector("a")!;
  expect(container.querySelector(`#${link.getAttribute("aria-describedby")}`)?.textContent).toBe("Oculto");
  expect(polo.querySelector("a")!.hasAttribute("aria-describedby")).toBe(false);
  expect(polo.textContent).not.toContain("Oculto");
});

test("the Categorías column joins names in assignment order and shows «—» without categories", async () => {
  const list = { items: [{ ...item(1, "Casaca jean", false), categories: ["Casacas", "Liquidación"] }, item(2, "Polo básico", false)], page: 1, pageSize: 20, total: 2 };
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: () => ({ canManage: true, list, search: "", base: "/es-PE/products", categories, categoryId: "" }) }], { initialEntries: ["/es-PE/products"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const cells = (name: string) => [...[...container.querySelectorAll("tbody tr")].find((row) => row.textContent?.includes(name))!.querySelectorAll("td")].map((cell) => cell.textContent);
  expect(cells("Casaca jean")).toContain("Casacas, Liquidación");
  expect(cells("Polo básico")).toContain("—");
  expect(container.querySelector("thead")?.textContent).toContain("Categorías");
});

test("the product list header links «Gestionar categorías» to the categories screen", async () => {
  const list = { items: [item(1, "Casaca jean", false)], page: 1, pageSize: 20, total: 1 };
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: () => ({ canManage: true, list, search: "", base: "/es-PE/products", categories, categoryId: "" }) }], { initialEntries: ["/es-PE/products"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const link = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Gestionar categorías")!;
  expect(link.getAttribute("href")).toBe("/es-PE/products/categories");
});

test("the product list header reads «Gerenciar categorias» in pt-BR", async () => {
  const list = { items: [item(1, "Casaca jean", false)], page: 1, pageSize: 20, total: 1 };
  const router = createMemoryRouter([{ path: "/pt-BR/products", element: <ProductList />, loader: () => ({ canManage: true, list, search: "", base: "/pt-BR/products", categories, categoryId: "" }) }], { initialEntries: ["/pt-BR/products"] });
  await i18n.changeLanguage("pt");
  try {
    await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
    expect([...container.querySelectorAll("a")].some((anchor) => anchor.textContent === "Gerenciar categorias")).toBe(true);
  } finally { await i18n.changeLanguage("es"); }
});

test("changing the select submits the text in the search field and goes to page 1", async () => {
  const list = { items: [item(1, "Casaca jean", false)], page: 3, pageSize: 20, total: 70 };
  const seen: string[] = [];
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: ({ request }) => { seen.push(new URL(request.url).search); return { list, search: "", base: "/es-PE/products", categories, categoryId: "" }; } }], { initialEntries: ["/es-PE/products?page=3"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "jean"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => container.querySelector<HTMLElement>('[data-slot="select"]')!.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent === "Casacas")!;
  await act(async () => option.click());
  expect(new URLSearchParams(seen.at(-1))).toEqual(new URLSearchParams({ search: "jean", category: categories[0].id }));
});

const variant = (n: number, over: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, productId: "00000000-0000-4000-8000-0000000000a1", productName: "Polo básico", hidden: false,
  values: ["M", "Azul"], categories: ["Casacas"], sku: `SKU-${n}`, salePrice: { amount: 25, currency: "PEN" as const }, stock: 2, ...over,
});

async function renderVariants(items: object[], over: Record<string, unknown> = {}) {
  const data = { canManage: true, search: "", base: "/es-PE/products", categories, categoryId: "", stock: "low", list: { items, page: 1, pageSize: 20, total: items.length }, ...over };
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: () => data }], { initialEntries: ["/es-PE/products"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
}

test("a variant row shows product and combination, its own SKU, price and stock, and links to the product", async () => {
  await renderVariants([variant(1), variant(2, { values: [], sku: null, productName: "Gorra" })]);
  const rows = [...container.querySelectorAll("tbody tr")];
  const cells = (row: Element) => [...row.querySelectorAll("td")].map((cell) => cell.textContent!.replace(/\u00a0/g, " "));
  expect(cells(rows[0])).toEqual(["Polo básico · M / Azul", "Casacas", "SKU-1", "S/ 25.00", "2"]);
  expect(cells(rows[1]).slice(0, 3)).toEqual(["Gorra", "Casacas", "Sin SKU"]);
  expect(rows[0].querySelector("a")!.getAttribute("href")).toBe("/es-PE/products/00000000-0000-4000-8000-0000000000a1");
});

test("a variant of a hidden product keeps the Oculto mark", async () => {
  await renderVariants([variant(1, { hidden: true })]);
  const link = container.querySelector("tbody a")!;
  expect(container.querySelector(`#${link.getAttribute("aria-describedby")}`)?.textContent).toBe("Oculto");
});

test.each([
  [{ stock: "sold_out" }, "No hay variantes agotadas."],
  [{ stock: "low" }, "No hay variantes con stock bajo."],
  [{ stock: "low", search: "polo" }, "No hay variantes con estos filtros."],
  [{ stock: "sold_out", categoryId: categories[0].id }, "No hay variantes con estos filtros."],
])("without results the text names the level, or the filters when there is a search or a category: %o", async (over, text) => {
  await renderVariants([], over);
  expect(container.querySelector("tbody")!.textContent).toBe(text);
});

test("changing the category keeps the stock level and the typed search, and paging keeps the three", async () => {
  const data = { canManage: true, search: "polo", base: "/es-PE/products", categories, categoryId: categories[0].id, stock: "low", list: { items: [variant(1)], page: 1, pageSize: 20, total: 30 } };
  const seen: string[] = [];
  const router = createMemoryRouter([{ path: "/es-PE/products", element: <ProductList />, loader: ({ request }) => { seen.push(new URL(request.url).search); return data; } }], { initialEntries: ["/es-PE/products"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const next = [...container.querySelectorAll("a")].find((anchor) => anchor.getAttribute("aria-label") === "Página 2")!;
  expect(new URLSearchParams(next.getAttribute("href")!.split("?")[1])).toEqual(new URLSearchParams({ search: "polo", category: categories[0].id, stock: "low", page: "2" }));
  const choose = async (trigger: number, label: string) => {
    await act(async () => container.querySelectorAll<HTMLElement>('[data-slot="select"]')[trigger].click());
    const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((node) => node.textContent === label)!;
    await act(async () => option.click());
  };
  await choose(0, "Liquidación");
  expect(new URLSearchParams(seen.at(-1))).toEqual(new URLSearchParams({ search: "polo", category: categories[1].id, stock: "low" }));
  await choose(1, "Todos");
  expect(new URLSearchParams(seen.at(-1))).toEqual(new URLSearchParams({ search: "polo", category: categories[0].id }));
});
