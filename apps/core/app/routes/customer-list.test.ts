// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createMemoryRouter, RouterProvider, useLocation, useRouteError, type LoaderFunctionArgs } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import { log } from "@core/src/shared/infrastructure/logger";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const listCustomers = vi.fn();
vi.mock("@core/src/features/customers/composition", () => ({ listCustomers: (...args: unknown[]) => listCustomers(...args) }));
vi.mock("@core/app/private-user-context", () => ({ privateUserContext: Symbol("private-user") }));
const { default: CustomerListRoute, ErrorBoundary, loader } = await import("@core/app/routes/customer-list");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const context = { get: () => ({ company: { country: "PE", id: "company" }, user: { id: "seller" }, permissions: permissionsOf("admin") }) } as unknown as LoaderFunctionArgs["context"];
const args = (url: string) => ({ request: new Request(url), context }) as LoaderFunctionArgs;
const access = { companyId: "company", userId: "seller" };
const base = "/es-PE/customers";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const row = (index: number, patch: Record<string, unknown> = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${index}`, name: `Cliente ${index}`, phone: "+51977909427", document: { type: "national_id", number: "45678912" },
  lastOrderAt: "2026-12-11T20:05:00.000Z", ...patch,
});
const page = (items: object[], extra: Record<string, unknown> = {}) => ({ items, page: 1, pageSize: 20, total: items.length, hasCustomers: true, ...extra });
const data = (items: object[], search = "", extra: Record<string, unknown> = {}) => ({ list: page(items, extra), search, base, today: "2026-12-13" });

let root: Root | undefined;
let container: HTMLDivElement;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => { listCustomers.mockReset(); vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); act(() => root?.unmount()); root = undefined; container?.remove(); vi.restoreAllMocks(); });

function RouteError() { return createElement(ErrorBoundary, { error: useRouteError() }); }
function Where() { const location = useLocation(); return createElement("output", { "data-testid": "where" }, `${location.pathname}${location.search}`); }

async function mount(entry: string, handler: (args: LoaderFunctionArgs) => unknown) {
  router = createMemoryRouter([{ path: base, element: createElement("div", null, createElement(CustomerListRoute), createElement(Where)), errorElement: createElement(RouteError), loader: handler as never },
    { path: `${base}/:id`, element: createElement("p", null, "detalle") }], { initialEntries: [entry] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(createElement(I18nextProvider, { i18n }, createElement(RouterProvider, { router }))));
}
const where = () => container.querySelector("output")!.textContent;
const field = () => container.querySelector<HTMLInputElement>('input[name="search"]')!;
const names = () => [...container.querySelectorAll("ul li a")].map((link) => link.textContent);
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const pageLoader = (items: object[]) => async ({ request }: LoaderFunctionArgs) => data(items, new URL(request.url).searchParams.get("search") ?? "");

test("keeps search and page in the address and returns to page 1 when the search changes", async () => {
  listCustomers.mockResolvedValue(ok({ items: [], page: 3, pageSize: 20, total: 45, hasCustomers: true }));
  const loaded = await loader(args("http://localhost/es-PE/customers?search=%20Carla%20R%C3%ADos&page=3"));
  expect(listCustomers).toHaveBeenCalledWith({ filter: { kind: "search", search: "Carla Ríos" }, page: 3 }, access);
  expect(loaded).toMatchObject({ base, search: " Carla Ríos", list: { page: 3, total: 45 } });
  await expect(loader(args("http://localhost/es-PE/customers?page=0"))).rejects.toMatchObject({ status: 400 });
  expect((await loader(args("http://localhost/pt-BR/customers"))).base).toBe("/pt-BR/customers");

  await mount(`${base}?search=ana&page=3`, async ({ request }) => {
    const params = new URL(request.url).searchParams;
    return data([row(1)], params.get("search") ?? "", { page: Number(params.get("page") ?? 1), total: 45 });
  });
  expect(field().value).toBe("ana");
  const next = [...container.querySelectorAll("a")].find((link) => link.textContent === "Siguiente");
  expect(next).toBeUndefined();
  expect([...container.querySelectorAll("a")].find((link) => link.textContent === "Anterior")?.getAttribute("href")).toBe(`${base}?search=ana&page=2`);
  await type("carla");
  await wait(249);
  expect(where()).toBe(`${base}?search=ana&page=3`);
  await wait(1);
  expect(where()).toBe(`${base}?search=carla`);
  await type("");
  await wait(250);
  expect(where()).toBe(base);
  await router.navigate(`${base}?search=rosa&page=2`);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(field().value).toBe("rosa");
});

test("keeps the previous rows while a new search loads", async () => {
  let release: (value: unknown) => void = () => undefined;
  await mount(base, ({ request }) => new URL(request.url).searchParams.has("search")
    ? new Promise((resolve) => { release = resolve; }) : data([row(1), row(2)]));
  expect(names()).toEqual(["Cliente 1", "Cliente 2"]);
  await type("rosa");
  await wait(250);
  expect(names()).toEqual(["Cliente 1", "Cliente 2"]);
  expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
  await act(async () => release(data([row(3)], "rosa")));
  expect(names()).toEqual(["Cliente 3"]);
  expect(container.querySelector('[aria-busy="true"]')).toBeNull();
});

test("caps the search field at 120 characters", async () => {
  await mount(base, pageLoader([row(1)]));
  expect(field().maxLength).toBe(120);
  expect(field().getAttribute("aria-label")).toBe("Buscar por nombre, documento o celular");
  // A hand-typed address longer than the cap matches nothing and is not a load error.
  listCustomers.mockResolvedValue(ok({ items: [], page: 1, pageSize: 20, total: 0, hasCustomers: true }));
  await loader(args(`http://localhost/es-PE/customers?search=${"x".repeat(130)}`));
  expect(listCustomers).toHaveBeenCalledWith({ filter: { kind: "no_match" }, page: 1 }, access);
});

test("shows the list states of the product: rows, short search hint, no matches, no customers", async () => {
  await mount(base, pageLoader([row(1, { phone: null, document: null, lastOrderAt: null }), row(2)]));
  const text = container.textContent!.replace(new RegExp(String.fromCharCode(91, 160, 8239, 93), "g"), " ");
  expect(text).toContain("Clientes2");
  expect(text).toContain("Sin documento");
  expect(text).toContain("Sin celular");
  expect(text).toContain("Sin pedidos");
  expect(text).toContain("DNI 45678912");
  expect(text).toContain("+51 977 909 427");
  expect(text).toMatch(/11 dic · 3:05\s+p\.\s*m\./);
  await type("ca");
  expect(container.textContent).toContain("Escribe al menos 3 caracteres.");
  act(() => root?.unmount()); container.remove();

  await mount(`${base}?search=99999`, async () => data([], "99999"));
  expect(container.textContent).toContain("No hay clientes con «99999».");
  expect([...container.querySelectorAll("a")].find((link) => link.textContent === "Ver todos los clientes")?.getAttribute("href")).toBe(base);
  act(() => root?.unmount()); container.remove();

  await mount(base, async () => data([], "", { hasCustomers: false }));
  expect(container.textContent).toContain("Todavía no tienes clientes. Se crean solos con cada venta.");
  expect([...container.querySelectorAll("a")].find((link) => link.textContent === "Ir a ventas")?.getAttribute("href")).toBe("/es-PE/orders");
});

test("links each customer to its detail passing the list address", async () => {
  await mount(`${base}?search=cliente&page=2`, pageLoader([row(1)]));
  const link = container.querySelector<HTMLAnchorElement>("ul li a")!;
  expect(link.getAttribute("href")).toBe(`${base}/00000000-0000-4000-8000-000000000001`);
  await act(async () => link.click());
  expect(router.state.location.state).toEqual({ from: `${base}?search=cliente&page=2` });
});

test("logs the list read without the search text and the failure with its code", async () => {
  const debug = vi.spyOn(log, "debug").mockImplementation(() => undefined);
  const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  listCustomers.mockResolvedValueOnce(ok({ items: [{ id: "x" }, { id: "y" }].map((_, index) => row(index + 1)).map((item) => ({ ...item, lastOrderAt: null, id: item.id })) as never,
    page: 2, pageSize: 20, total: 22, hasCustomers: true }));
  await loader(args("http://localhost/es-PE/customers?search=carla&page=2"));
  expect(debug).toHaveBeenCalledWith({ event: "customer_list_loaded", companyId: "company", page: 2, resultCount: 2, total: 22, searched: true, durationMs: expect.any(Number) }, "customer_list_loaded");
  listCustomers.mockResolvedValueOnce(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  await expect(loader(args("http://localhost/es-PE/customers"))).rejects.toMatchObject({ status: 503 });
  expect(error).toHaveBeenCalledWith({ event: "customer_list_failed", companyId: "company", errorCode: "PERSISTENCE_UNAVAILABLE" }, expect.any(String));
});

test("keeps the title and the typed search on a load error and retries", async () => {
  const load = vi.fn()
    .mockRejectedValueOnce(new Response("down", { status: 503 }))
    .mockResolvedValueOnce(data([row(1)], "carla"));
  await mount(`${base}?search=carla`, load);
  expect(container.textContent).toContain("No se pudieron cargar los clientes.");
  expect(field().value).toBe("carla");
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Reintentar")!.click());
  expect(names()).toEqual(["Cliente 1"]);
});

test("searches at once on Enter with the trimmed text and does not navigate again when the pause ends", async () => {
  await mount(base, pageLoader([row(1)]));
  const navigate = vi.spyOn(router, "navigate");
  await type("  rosa ");
  await act(async () => field().form!.requestSubmit());
  expect(navigate).toHaveBeenCalledTimes(1);
  expect(where()).toBe(`${base}?search=rosa`);
  await wait(300);
  expect(navigate).toHaveBeenCalledTimes(1);
});

test("ties the three-character hint to the field", async () => {
  await mount(base, pageLoader([row(1)]));
  expect(field().getAttribute("aria-describedby")).toBeNull();
  await type("ro");
  const hint = container.querySelector(`#${field().getAttribute("aria-describedby")}`);
  expect(hint?.textContent).toBe("Escribe al menos 3 caracteres.");
});

test("searches again from the load-error state with the field the seller sees", async () => {
  const load = vi.fn(async ({ request }: LoaderFunctionArgs) => {
    if (!new URL(request.url).searchParams.has("search")) throw new Response("invalid", { status: 400 });
    return data([row(1)], "rosa");
  });
  await mount(`${base}?page=0`, load);
  expect(container.textContent).toContain("La búsqueda o la página de la dirección no son válidas.");
  await type("rosa");
  await act(async () => field().form!.requestSubmit());
  expect(where()).toBe(`${base}?search=rosa`);
  expect(names()).toEqual(["Cliente 1"]);
});
