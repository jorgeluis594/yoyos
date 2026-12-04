// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, data, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { shouldRevalidate } from "@core/app/routes/product-categories";
import { CategoriesScreen } from "@core/src/features/products/presentation/categories-screen";
import type { CategoryActionBody, CategoryActionResult } from "@core/src/features/products/presentation/category-schemas";
import type { CategoryWithCount } from "@core/src/features/products/domain/category";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const row = (id: string, name: string, productCount: number) => ({ id, name, productCount }) as unknown as CategoryWithCount;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function open(categories: CategoryWithCount[], answer: (body: CategoryActionBody) => CategoryActionResult, language = "es") {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: language, resources });
  const bodies: CategoryActionBody[] = [];
  const router = createMemoryRouter([{ path: "/es-PE/products/categories", element: <CategoriesScreen categories={categories} />, loader: () => null,
    action: async ({ request }) => { const body = await request.json() as CategoryActionBody; bodies.push(body); return answer(body); } }], { initialEntries: ["/es-PE/products/categories"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  return bodies;
}
const text = () => document.body.textContent ?? "";
const button = (name: string | RegExp) => [...document.querySelectorAll("button")].find((candidate) => name instanceof RegExp ? name.test(candidate.textContent ?? "") || name.test(candidate.getAttribute("aria-label") ?? "") : candidate.textContent === name || candidate.getAttribute("aria-label") === name)!;
const click = async (name: string | RegExp) => { await act(async () => { button(name).click(); }); };
async function type(value: string) {
  const input = document.querySelector<HTMLInputElement>("#category-name")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

test("lists categories with their product counts and an empty state", async () => {
  await open([row("1", "Polos", 12), row("2", "Gorras", 1), row("3", "Casacas", 0)], () => ({ ok: true, intent: "delete" }));
  expect(text()).toContain("12 productos");
  expect(text()).toContain("1 producto");
  expect(text()).toContain("Sin productos");
  act(() => root.unmount()); root = createRoot(container);
  await open([], () => ({ ok: true, intent: "delete" }));
  expect(text()).toContain("Todavía no tienes categorías. Créalas aquí o desde un producto.");
});

test("a create with an existing name closes the dialog, highlights the row and says «Ya tenías la categoría «Polos».»", async () => {
  const bodies = await open([row("1", "Polos", 2)], () => ({ ok: true, intent: "create", kind: "existing", category: { id: "1", name: "Polos" } }));
  await click("Nueva categoría");
  await type("pólos ");
  await click("Guardar");
  expect(bodies).toEqual([{ intent: "create", name: "pólos " }]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Ya tenías la categoría «Polos».");
  expect(document.querySelector("[data-highlighted]")?.textContent).toContain("Polos");
});

test("a rename rejected because the name is taken shows the reason under the field and keeps the text", async () => {
  await open([row("2", "Casacas", 0)], () => ({ ok: false, code: "CATEGORY_NAME_TAKEN", name: "Polos" }));
  await click("Renombrar Casacas");
  await type("polos");
  await click("Guardar");
  expect(document.querySelector("#category-name-error")?.textContent).toBe("Ya tienes otra categoría llamada «Polos».");
  expect(document.querySelector<HTMLInputElement>("#category-name")!.value).toBe("polos");
});

test("the 101st create shows the company limit under the field", async () => {
  await open([], () => ({ ok: false, code: "CATEGORY_LIMIT_REACHED", maximum: 100 }));
  await click("Nueva categoría");
  await type("Una más");
  await click("Guardar");
  expect(document.querySelector("#category-name-error")?.textContent).toBe("Llegaste al máximo de 100 categorías.");
});

test("deleting asks with the product count, then confirms", async () => {
  const bodies = await open([row("9", "Liquidación", 8)], () => ({ ok: true, intent: "delete" }));
  await click("Eliminar Liquidación");
  expect(text()).toContain("¿Eliminar la categoría «Liquidación»?");
  expect(text()).toContain("Se quitará de 8 productos. Los productos no se eliminan.");
  await click("Eliminar categoría");
  expect(bodies).toEqual([{ intent: "delete", categoryId: "9" }]);
  expect(document.querySelector('[role="status"]')?.textContent).toBe("Categoría eliminada.");
});

test("a delete of a category without products says it has none", async () => {
  await open([row("9", "Vacía", 0)], () => ({ ok: true, intent: "delete" }));
  await click("Eliminar Vacía");
  expect(text()).toContain("No tiene productos.");
});

test("an in-doubt answer closes the dialog and asks to check the list; a not-sent one keeps the dialog with Reintentar", async () => {
  await open([], () => ({ ok: false, code: "IN_DOUBT" }));
  await click("Nueva categoría"); await type("Polos"); await click("Guardar");
  expect(document.querySelector('[role="status"]')?.textContent).toBe("No sabemos si se guardó. Revisa la lista.");
  act(() => root.unmount()); root = createRoot(container);
  await open([], () => ({ ok: false, code: "NOT_SENT" }));
  await click("Nueva categoría"); await type("Polos"); await click("Guardar");
  expect(document.querySelector("#category-name-error")?.textContent).toBe("No pudimos guardar el cambio. Revisa tu conexión.");
  expect(button("Reintentar")).toBeDefined();
  expect(document.querySelector<HTMLInputElement>("#category-name")!.value).toBe("Polos");
});

test("the pt-BR screen shows the Portuguese texts", async () => {
  await open([row("1", "Polos", 2)], () => ({ ok: true, intent: "delete" }), "pt");
  expect(text()).toContain("Nova categoria");
  expect(text()).toContain("2 produtos");
  await click("Excluir Polos");
  expect(text()).toContain("Será removida de 2 produtos. Os produtos não são excluídos.");
});

async function openRouted(answer: CategoryActionResult, status: number, loaderCalls: { count: number }, failReload = false) {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources });
  const router = createMemoryRouter([{ path: "/es-PE/products/categories", element: <CategoriesScreen categories={[row("2", "Casacas", 0)]} />, shouldRevalidate,
    errorElement: <p>Pantalla de error</p>,
    loader: () => { loaderCalls.count += 1; if (failReload && loaderCalls.count > 1) throw new Response("down", { status: 503 }); return null; },
    action: () => data(answer, { status }) }], { initialEntries: ["/es-PE/products/categories"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
}

test("a not-sent answer keeps the dialog and its text without reloading the list, so offline the load error never replaces it", async () => {
  const loaderCalls = { count: 0 };
  await openRouted({ ok: false, code: "NOT_SENT" }, 503, loaderCalls, true);
  await click("Nueva categoría"); await type("Polos"); await click("Guardar");
  expect(loaderCalls.count).toBe(1);
  expect(text()).not.toContain("Pantalla de error");
  expect(document.querySelector("#category-name-error")?.textContent).toBe("No pudimos guardar el cambio. Revisa tu conexión.");
  expect(document.querySelector<HTMLInputElement>("#category-name")!.value).toBe("Polos");
});

test("a missing category and an in-doubt answer reload the list even with an error status", async () => {
  for (const [answer, status] of [[{ ok: false, code: "CATEGORY_NOT_FOUND" }, 404], [{ ok: false, code: "IN_DOUBT" }, 503], [{ ok: false, code: "PERSISTENCE_UNAVAILABLE" }, 503]] as const) {
    act(() => root.unmount()); root = createRoot(container);
    const loaderCalls = { count: 0 };
    await openRouted(answer, status, loaderCalls);
    await click("Renombrar Casacas"); await type("Otra"); await click("Guardar");
    expect(loaderCalls.count, answer.code).toBe(2);
  }
});
