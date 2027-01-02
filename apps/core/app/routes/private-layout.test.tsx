// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, Link, RouterContextProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import resources from "@core/app/locales";
import { permissionsOf, type Role } from "@core/src/features/users/domain/role-permissions";

vi.mock("@core/src/shared/infrastructure/auth-client", () => ({ authClient: { signOut: async () => ({ error: null }) } }));
vi.mock("@core/app/private-access", () => ({ middleware: [] }));
vi.mock("@core/src/features/whatsapp-link/link-qr-dialog", () => ({ LinkQrDialog: () => null }));
const { default: PrivateLayout, loader: layoutLoader } = await import("./private-layout");
const { TeamScreen } = await import("@core/src/features/team/presentation/team-screen");
const { privateUserContext } = await import("@core/app/private-user-context");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
globalThis.matchMedia ??= (() => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof matchMedia;

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.unstubAllGlobals(); });

async function mount(path: string, lng = "es", role: Role = "admin", features: string[] = []) {
  const context = new RouterContextProvider();
  context.set(privateUserContext, { company: { name: "Tienda Lucía", country: "PE" }, user: { name: "Lucía Ramos" }, permissions: permissionsOf(role), features } as never);
  const { sellsInStore, connectsMessaging } = layoutLoader({ context, request: new Request(`http://localhost${path}`) } as never);
  await i18n.changeLanguage(lng);
  const Stub = createRoutesStub([{
    path: "/",
    Component: PrivateLayout,
    loader: () => ({ company: "Tienda Lucía", home: "/es-PE/dashboard", name: "Lucía Ramos", permissions: permissionsOf(role), sellsInStore, connectsMessaging }),
    children: [
      // A page that names itself in the breadcrumb, as the order detail does.
      { path: "es-PE/orders/:orderId", Component: () => <p>Pedido</p>, loader: () => ({ order: { number: 1126 } }),
        handle: { crumb: (data: { order: { number: number } }) => `Pedido #${data.order.number}` } },
      { path: "es-PE/discounts/promotions/new", Component: () => <p>Promoción</p>, loader: () => ({}), handle: { crumb: () => "Nueva promoción" } },
      { path: "es-PE/*", Component: () => <p>Contenido</p> },
    ],
  }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[path]} /></I18nextProvider>));
}
const links = () => [...container.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Navegación principal"] a')];
const breadcrumb = () => container.querySelector('nav[aria-label="Ruta de navegación"]')?.textContent;

test("shows Publicaciones en redes right after Ventas with its breadcrumb when on the route", async () => {
  await mount("/es-PE/social-publications");
  expect(links().map((link) => link.textContent)).toEqual(["Inicio", "Productos", "Ventas", "Descuentos", "Clientes", "Publicaciones en redes", "Modalidades de entrega", "Medios de cobro", "Apariencia de la tienda", "Catálogo", "Cierre de pedidos", "Equipo", "Asistentes de IA"].map((name) => expect.stringContaining(name)));
  const publications = links()[5]!;
  expect(publications.getAttribute("href")).toBe("/es-PE/social-publications");
  expect(publications.getAttribute("aria-current")).toBe("page");
  expect(publications.querySelector("svg")).not.toBeNull();
  expect(links().filter((link) => link.getAttribute("aria-current") === "page")).toHaveLength(1);
  expect(breadcrumb()).toBe("Tienda LucíaPublicaciones en redes");
});

test("does not mark Publicaciones en redes elsewhere and does not take over Ventas", async () => {
  await mount("/es-PE/orders");
  expect(links()[5]!.getAttribute("aria-current")).toBeNull();
  expect(links()[2]!.getAttribute("aria-current")).toBe("page");
  expect(breadcrumb()).toBe("Tienda LucíaVentas");
  expect(document.title).toBe("Ventas · Yoyos");
});

test("ends the breadcrumb with the page a route names, with Ventas as a link back to the list", async () => {
  await mount("/es-PE/orders/00000000-0000-4000-8000-000000001126");
  await vi.waitFor(() => expect(breadcrumb()).toBe("Tienda LucíaVentasPedido #1126"));
  const nav = container.querySelector('nav[aria-label="Ruta de navegación"]')!;
  expect(nav.querySelector("a")?.getAttribute("href")).toBe("/es-PE/orders");
  expect(nav.querySelector('[aria-current="page"]')?.textContent).toBe("Pedido #1126");
  expect(document.title).toBe("Pedido #1126 · Yoyos");
});

test("shows Clientes after Descuentos, marked current on the list and the detail", async () => {
  for (const path of ["/es-PE/customers", "/es-PE/customers/00000000-0000-4000-8000-000000000001"]) {
    await mount(path);
    const entries = links();
    expect(entries[2]!.textContent).toContain("Ventas");
    expect(entries[3]!.textContent).toContain("Descuentos");
    expect(entries[4]!.textContent).toContain("Clientes");
    expect(entries[4]!.getAttribute("href")).toBe("/es-PE/customers");
    expect(entries[4]!.querySelector("svg")).not.toBeNull();
    expect(entries.filter((link) => link.getAttribute("aria-current") === "page")).toEqual([entries[4]]);
    expect(breadcrumb()).toBe("Tienda LucíaClientes");
    expect(document.title).toBe("Clientes · Yoyos");
    act(() => root?.unmount()); root = undefined; container.remove();
  }
  await mount("/es-PE/orders");
  expect(links()[4]!.getAttribute("aria-current")).toBeNull();
});

test("the seller's menu shows only Inicio, Productos, Ventas and Clientes", async () => {
  await mount("/es-PE/orders", "es", "seller");
  expect(links().map((link) => link.textContent)).toEqual(["Inicio", "Productos", "Ventas", "Clientes"].map((name) => expect.stringContaining(name)));
});

test("a refused action shows the role notice and reloads the page", async () => {
  await mount("/es-PE/orders?page=2&denied=role", "es", "seller");
  await vi.waitFor(() => expect(document.body.querySelector('[data-slot="toast-message"]')?.textContent).toBe("Tu rol ya no permite esta acción."));
});

test("the menu shows Venta en tienda and Caja only with the feature on", async () => {
  const offered = () => links().map((link) => link.getAttribute("href")).filter((href) => href === "/es-PE/in-store-sale" || href === "/es-PE/cash-register");
  await mount("/es-PE/dashboard", "es", "seller");
  expect(offered()).toEqual([]);
  act(() => root!.unmount());
  container.remove();
  await mount("/es-PE/cash-register", "es", "seller", ["in_store_sales"]);
  expect(offered()).toEqual(["/es-PE/in-store-sale", "/es-PE/cash-register"]);
  expect(links().find((link) => link.getAttribute("aria-current") === "page")?.textContent).toContain("Caja");
});

test("signing out empties the cache and another account starts with an empty one", async () => {
  await i18n.changeLanguage("es");
  const teamOf = (name: string) => Response.json({ members: [{ id: name, name, email: `${name}@example.test`, role: "admin", active: true, isSelf: true, hasAssistants: false, branchIds: [], warehouseIds: [] }], invitations: [], paymentReaderOffered: false, places: null });
  let answer: (response: Response) => void = () => undefined;
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(teamOf("Rosa")).mockImplementation(() => new Promise<Response>((resolve) => { answer = resolve; })));
  let account = "kira:rosa";
  const Stub = createRoutesStub([
    { path: "/", Component: PrivateLayout, loader: () => ({ account, company: "Tienda", home: "/es-PE/dashboard", name: "Rosa", permissions: permissionsOf("admin"), sellsInStore: false }),
      children: [{ path: "es-PE/team", Component: () => <TeamScreen store="Tienda" /> }] },
    { path: "/es-PE/login", Component: () => <Link to="/es-PE/team">Entrar</Link> },
  ]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/team"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(container.textContent).toContain("Rosa@example.test"));
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Cerrar sesión")!.click());
  account = "moda:ana";
  await act(async () => container.querySelector("a")!.click());
  await vi.waitFor(() => expect(container.querySelector('[aria-label="Cargando equipo"]') ?? container.querySelector('[role="status"][aria-label]')).not.toBeNull());
  expect(container.textContent).not.toContain("Rosa@example.test");
  await act(async () => answer(teamOf("Ana")));
  await vi.waitFor(() => expect(container.textContent).toContain("Ana@example.test"));
  expect(container.textContent).not.toContain("Rosa@example.test");
});

test("signing out keeps the list on screen, without asking again, until sign in appears", async () => {
  await i18n.changeLanguage("es");
  const fetched = vi.fn(async () => new Response("{}", { status: 401 })).mockImplementationOnce(async () => Response.json({ members: [{ id: "r", name: "Rosa", email: "rosa@example.test", role: "admin", active: true, isSelf: true, hasAssistants: false, branchIds: [], warehouseIds: [] }], invitations: [], paymentReaderOffered: false, places: null }));
  vi.stubGlobal("fetch", fetched);
  const cleared = vi.spyOn(QueryClient.prototype, "clear");
  let openLogin: (value: null) => void = () => undefined;
  const Stub = createRoutesStub([
    { path: "/", Component: PrivateLayout, loader: () => ({ account: "kira:rosa", company: "Tienda", home: "/es-PE/dashboard", name: "Rosa", permissions: permissionsOf("admin"), sellsInStore: false }),
      children: [{ path: "es-PE/team", Component: () => <TeamScreen store="Tienda" /> }] },
    { path: "/es-PE/login", Component: () => <p>Ingresa</p>, loader: () => new Promise((resolve) => { openLogin = resolve; }) },
  ]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/team"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(container.textContent).toContain("rosa@example.test"));
  await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Cerrar sesión")!.click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(container.textContent).toContain("rosa@example.test");
  expect(container.querySelector('[role="status"][aria-label]')).toBeNull();
  expect(container.textContent).not.toContain("No pudimos cargar tu equipo.");
  expect(cleared).not.toHaveBeenCalled();
  await act(async () => openLogin(null));
  await vi.waitFor(() => expect(container.textContent).toContain("Ingresa"));
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(cleared).toHaveBeenCalled();
  cleared.mockRestore();
});

test("the menu shows WhatsApp only to an administrator of a business with the feature on", async () => {
  const whatsApp = () => links().find((link) => link.getAttribute("href") === "/es-PE/settings/messaging");
  for (const [role, features] of [["admin", []], ["seller", ["official_whatsapp"]]] as const) {
    await mount("/es-PE/dashboard", "es", role, [...features]);
    expect(whatsApp()).toBeUndefined();
    act(() => root?.unmount()); root = undefined; container.remove();
  }
  await mount("/es-PE/settings/messaging", "es", "admin", ["official_whatsapp"]);
  const names = links().map((link) => link.textContent);
  expect(names.slice(names.indexOf("Publicaciones en redes"), names.indexOf("Publicaciones en redes") + 3)).toEqual(["Publicaciones en redes", "WhatsApp", "Modalidades de entrega"]);
  expect(whatsApp()!.getAttribute("aria-current")).toBe("page");
  expect(breadcrumb()).toBe("Tienda LucíaWhatsApp");
});

test("names the discount form in the breadcrumb, with Descuentos as a link back to the list", async () => {
  await mount("/es-PE/discounts/promotions/new");
  await vi.waitFor(() => expect(breadcrumb()).toBe("Tienda LucíaDescuentosNueva promoción"));
  const nav = container.querySelector('nav[aria-label="Ruta de navegación"]')!;
  expect(nav.querySelector("a")?.getAttribute("href")).toBe("/es-PE/discounts");
});
