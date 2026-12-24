// @vitest-environment jsdom
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import ProductDetail, { loader as detailLoader } from "@core/app/routes/product-detail";
import ProductNew, { action as createAction } from "@core/app/routes/product-new";
import * as presenter from "@core/src/features/products/presentation/product-presenter";
import { productEditing } from "@core/src/features/products/product-editing";
import type { ProductId } from "@core/src/features/products/domain/product";
import { withQueries } from "@core/tests/render-with-queries";

const uploaded = vi.hoisted(() => ({ count: 0 }));
// The person's places are not what these tests are about: the feature is off, so stock is the main warehouse's.
vi.mock("@core/src/features/branches/composition", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/src/features/branches/composition")>();
  const main = { id: "b", warehouse: { id: "w", name: "Principal" } };
  const loadWorkplaces = async () => ({ success: true, data: { enabled: false, everyBranch: true, main, branches: [main], sellsIn: [main], warehouses: [main.warehouse] } });
  return { ...actual, branches: { ...actual.branches, loadWorkplaces } };
});
vi.mock("@core/src/shared/images/presentation/client", () => ({
  imageUpload: { mutationFn: vi.fn(async () => { uploaded.count += 1; return { id: `00000000-0000-4000-8000-0000000002${String(uploaded.count).padStart(2, "0")}`, url: `https://img.test/${uploaded.count}.png` }; }) },
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const createdId = "00000000-0000-4000-8000-000000000002" as ProductId;
const context = { get: () => ({ company: { id: "00000000-0000-4000-8000-000000000001", country: "PE" }, user: { id: "user-1" }, permissions: permissionsOf("admin") }) } as unknown as ActionFunctionArgs["context"];

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const click = (element: Element) => act(() => (element as HTMLElement).click());

test("creating a hidden product opens its page with the switch on and no last-visible notice", async () => {
  const create = vi.spyOn(productEditing, "create").mockResolvedValue({ success: true, data: createdId });
  vi.spyOn(productEditing, "get").mockResolvedValue({ success: true, data: { categories: [] } } as never);
  vi.spyOn(presenter, "toProductDetailResponse").mockReturnValue({ product: {
    id: createdId, name: "Muestra polo", description: null, hidden: true, photos: [], currency: "PEN", structureVersion: 1, updatedAt: "2026-10-31T00:00:00.000Z",
    options: [], variants: [{ id: "00000000-0000-4000-8000-000000000003", combination: [], sku: null, salePrice: { amount: 10, currency: "PEN" }, purchasePrice: null, volumePrices: [], qrCode: "q", status: "active", stock: 0, hasOrders: false }],
  } } as never);
  const router = createMemoryRouter([
    { path: "/es-PE/products/new", element: <ProductNew />, loader: () => ({ currency: "PEN", catalog: "/es-PE/products" }), action: (args: ActionFunctionArgs) => createAction({ ...args, context }) },
    { path: "/es-PE/products/:productId", element: <ProductDetail />, loader: (args: LoaderFunctionArgs) => detailLoader({ ...args, context }) },
  ], { initialEntries: ["/es-PE/products/new"] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });

  type(container.querySelector<HTMLInputElement>("#name")!, "Muestra polo");
  type(container.querySelector<HTMLInputElement>("#salePrice")!, "10");
  click(container.querySelector('button[role="switch"]')!);
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/es-PE/products/${createdId}`));

  expect(create).toHaveBeenCalledWith(expect.objectContaining({ hidden: true }), "user-1");
  expect(router.state.location.search).toBe("?saved=1&created=1");
  expect(document.querySelector('[data-slot="toast-message"]')?.textContent).toBe("Producto guardado correctamente.");
  expect(document.querySelector('[data-slot="toast"] a')?.textContent).toBe("Crear otro producto");
  expect(container.textContent).not.toContain("sin productos visibles");
  expect(container.querySelector('button[role="switch"]')!.getAttribute("aria-checked")).toBe("true");
});

test("a photo chosen for the Rojo variants before the first save is created with the product", async () => {
  uploaded.count = 0;
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  const create = vi.spyOn(productEditing, "create").mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "x" } } as never);
  const router = createMemoryRouter([
    { path: "/es-PE/products/new", element: <ProductNew />, loader: () => ({ currency: "PEN", catalog: "/es-PE/products" }), action: (args: ActionFunctionArgs) => createAction({ ...args, context }) },
  ], { initialEntries: ["/es-PE/products/new"] });
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
  const text = (selector: string) => container.querySelector<HTMLInputElement>(selector)!;
  const byLabel = (label: string) => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ?? [...container.querySelectorAll<HTMLInputElement>("input")].find((candidate) => container.querySelector(`label[for="${candidate.id}"]`)?.textContent?.startsWith(label))!;
  const named = (name: string, scope: ParentNode = container) => [...scope.querySelectorAll("button, [role=radio]")].find((candidate) => candidate.textContent?.trim() === name || candidate.getAttribute("aria-label") === name)!;
  type(text("#name"), "Blusa");
  click(named("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Color");
  type(byLabel("Agregar otro valor"), "Rojo");
  type(byLabel("Agregar otro valor"), "Azul");
  click(named("Listo"));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const files = ["a", "b", "c"].map((name) => new File(["x"], `${name}.png`, { type: "image/png" }));
  await act(async () => { Object.defineProperty(input, "files", { value: files, configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  click(named("Seleccionar Rojo"));
  click(named("Elegir foto"));
  click(named("Foto 3 de 3", document.querySelector("[role=dialog]")!));
  click(named("Aplicar", document.querySelector("[role=dialog]")!));
  click(named("Seleccionar Rojo"));
  type(text("#panel-salePrice"), "10");
  await act(async () => { container.querySelector("form")!.requestSubmit(); });
  await vi.waitFor(() => expect(create).toHaveBeenCalled());
  const request = create.mock.calls[0][0] as { photoIds: string[]; variants: { values: string[]; photoId?: string }[] };
  expect(request.photoIds).toHaveLength(3);
  expect(request.variants.map(({ photoId }) => photoId)).toEqual([request.photoIds[2], undefined]);
});
