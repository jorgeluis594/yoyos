// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, data, redirect, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import OrderNew from "@core/app/routes/order-new";
import { order1042 } from "@core/src/features/orders/presentation/order-1042.fixture";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const orderId = "00000000-0000-4000-8000-000000001042";
const variantId = "00000000-0000-4000-8000-000000000003";
const crown = { id: "00000000-0000-4000-8000-000000000002", name: "Corona de Príncipe", currency: "PEN", variants: [{ id: variantId, sku: null, attributes: {}, price: 25, stock: 12, volumePrices: [] }] };
let root: Root | undefined;
let container: HTMLDivElement;

afterEach(() => { sessionStorage.clear(); act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); });

type Answer = (body: { id: string }) => unknown;
/** «Nueva venta» in a data router with a sales list behind it, so the history entry that Guardar venta leaves can be checked. */
async function mount(action: Answer, fetchOrder: () => Promise<Response> = async () => new Response("{}", { status: 404 }),
  saleBranch: () => object = () => ({ kind: "off" }), chat?: { chatId: string; seenOrderNumber: null; customer: null; path: string }) {
  const submitted: { id: string }[] = [];
  const fetchStub = vi.fn(async (input: RequestInfo | URL) => String(input).startsWith("/api/orders/catalog") ? new Response(JSON.stringify([crown]))
    : String(input) === "/api/company/payment-methods?include=card" ? new Response(JSON.stringify({ methods: [], limit: 20 }))
    : String(input) === "/api/customers/search?include=favorite" ? new Response(JSON.stringify({ customers: [], truncated: false, hasCustomers: true }))
      : String(input) === "/api/customers/conflicts" ? new Response(JSON.stringify({ byPhone: null, byDocument: null })) : fetchOrder());
  vi.stubGlobal("fetch", fetchStub);
  const router = createMemoryRouter([
    { path: "/orders", element: <p>Lista de ventas</p> },
    { path: "/orders/new", Component: OrderNew, loader: () => ({ base: "/orders", orderId, currency: "PEN", settings: null, saleBranch: saleBranch(), ...chat ? { chat } : {} }),
      action: async ({ request }) => { const body = JSON.parse(String((await request.formData()).get("order"))); submitted.push(body); return action(body); } },
    { path: "/orders/:id", element: <p>Pedido guardado</p> },
    { path: "/messages/:id", element: <p>El chat</p> },
  ], { initialEntries: [chat?.path ?? "/orders", "/orders/new"], initialIndex: 1 });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  await vi.waitFor(() => expect(container.textContent).toContain("Nueva venta"));
  return { router, submitted, fetchStub };
}

const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim().startsWith(name));
const click = async (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
async function addCrown() {
  await click(button("Agregar producto"));
  await vi.waitFor(() => expect(document.querySelector('[role="listbox"]')?.textContent).toContain("Corona de Príncipe"));
  await click([...document.querySelectorAll<HTMLButtonElement>('[role="listbox"] button')].find((element) => element.textContent === "Agregar"));
  await click(button("Listo"));
}
async function type(selector: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(selector)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}

test("replaces the history entry after Guardar venta so back opens Ventas", async () => {
  const { router, submitted } = await mount((body) => redirect(`/orders/${body.id}`));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${orderId}`));
  expect(submitted).toEqual([expect.objectContaining({ id: orderId, items: [{ variantId, quantity: 1 }] })]);
  // The saved view compares this total with the stored one.
  expect(JSON.parse(sessionStorage.getItem("order-view-saved")!)).toEqual({ orderId, shownTotal: { amount: 25, currency: "PEN" } });
  await act(async () => { await router.navigate(-1); });
  expect(router.state.location.pathname).toBe("/orders");
});

test("resolves an in-doubt Guardar venta by reading the order with the same id", async () => {
  const fetchOrder = vi.fn(async () => new Response(JSON.stringify(order1042()), { status: 200 }));
  const { router, fetchStub } = await mount(() => data({ lost: "in-doubt" }, { status: 503 }), fetchOrder);
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(`/orders/${orderId}`));
  expect(fetchStub.mock.calls.map(([input]) => String(input))).toContain(`/api/orders/${orderId}/aggregate`);
  expect(JSON.parse(sessionStorage.getItem("order-view-saved")!)).toEqual({ orderId, shownTotal: { amount: 25, currency: "PEN" } });
  await act(async () => { await router.navigate(-1); });
  expect(router.state.location.pathname).toBe("/orders");
});

test("keeps the form and the same order id when the check finds no order, so saving again never makes a second order", async () => {
  const { submitted } = await mount(() => data({ lost: "in-doubt" }, { status: 503 }));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(button("Guardar venta")!.disabled).toBe(false));
  expect(container.textContent).not.toContain("Verificando");
  expect(container.textContent).toContain("Corona de Príncipe");
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(submitted).toHaveLength(2));
  expect(submitted.map((body) => body.id)).toEqual([orderId, orderId]);
});

test("blocks saving and leaving while the in-doubt check is running and offers Comprobar de nuevo when it fails", async () => {
  let answer: (response: Response) => void = () => {};
  const pending = new Promise<Response>((resolve) => { answer = resolve; });
  let calls = 0;
  const { router } = await mount(() => data({ lost: "in-doubt" }, { status: 503 }), () => ++calls === 1 ? pending : Promise.reject(new TypeError("offline")));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(container.textContent).toContain("No sabemos si la venta se guardó. Verificando…"));
  expect(button("Guardar venta")!.disabled).toBe(true);
  await act(async () => { void router.navigate("/orders"); });
  expect(document.body.textContent).toContain("Puede que no se haya guardado. ¿Salir igualmente?");
  expect(router.state.location.pathname).toBe("/orders/new");
  await click(button("Quedarme"));
  await act(async () => answer(new Response("boom", { status: 500 })));
  await vi.waitFor(() => expect(container.textContent).toContain("No pudimos comprobar si se guardó."));
  expect(button("Guardar venta")!.disabled).toBe(true);
  await click(button("Comprobar de nuevo"));
  await vi.waitFor(() => expect(container.textContent).toContain("No pudimos comprobar si se guardó."));
});

test("saves a sale with the customer typed in Nuevo cliente and keeps it when the save is refused", async () => {
  const { submitted } = await mount(() => ({ code: "PERSISTENCE_UNAVAILABLE", error: "private" }));
  await addCrown();
  await click(button("Editar cliente"));
  await type("#customer-search", "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con «999888777»."));
  await click(button("Nuevo cliente"));
  expect(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!.value).toBe("999888777");
  const name = [...document.body.querySelectorAll<HTMLInputElement>("form input")].find((input) => input.id.endsWith("-name"))!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Rosa Díaz"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Usar cliente"));
  await vi.waitFor(() => expect(container.querySelector('[data-testid="order-customer"]')?.textContent).toContain("Rosa Díaz+51 999 888 777"));
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(submitted).toHaveLength(1));
  expect(submitted[0]).toMatchObject({ customer: { name: "Rosa Díaz", phone: "+51999888777" } });
  // The refused save leaves the sale with its customer, not an error screen.
  await vi.waitFor(() => expect(button("Guardar venta")!.disabled).toBe(false));
  expect(container.querySelector('[data-testid="order-customer"]')?.textContent).toContain("Rosa Díaz");
});

test("marks the line of a variant that is no longer available and keeps everything else", async () => {
  await mount(() => ({ code: "VARIANT_NOT_FOUND", error: "private", variantId }));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(container.textContent).toContain("Corona de Príncipe ya no está disponible."));
  expect(container.querySelector(`#order-line-${variantId}`)).not.toBeNull();
  expect(document.activeElement?.closest(`#order-line-${variantId}`)).not.toBeNull();
  expect(button("Guardar venta")!.disabled).toBe(false);
});

test("clears an earlier refusal when the next save is refused for an invalid field", async () => {
  await mount(() => ({ code: "PERSISTENCE_UNAVAILABLE", error: "private" }));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(container.textContent).toContain("No se pudo completar la venta"));
  await type("input[data-quantity]", "");
  await click(button("Guardar venta"));
  expect(container.textContent).not.toContain("No se pudo completar la venta");
  expect(container.textContent).toContain("No se guardó: revisa");
});

test("asks to confirm before leaving a started sale and keeps it on Seguir editando", async () => {
  const { router } = await mount((body) => redirect(`/orders/${body.id}`));
  await addCrown();
  await act(async () => { void router.navigate("/orders"); });
  expect(document.body.textContent).toContain("¿Descartar los cambios?");
  await click(button("Seguir editando"));
  expect(router.state.location.pathname).toBe("/orders/new");
  expect(container.textContent).toContain("Corona de Príncipe");
});

test("empties the view when the seller discards the sale", async () => {
  await mount((body) => redirect(`/orders/${body.id}`));
  await addCrown();
  await click(button("Descartar"));
  await click(button("Descartar venta"));
  expect(container.textContent).toContain("Aún no hay productos");
  expect(button("Descartar")!.disabled).toBe(true);
});

test("each opening of Editar cliente starts with no search text nor half-typed Nuevo cliente", async () => {
  await mount((body) => redirect(`/orders/${body.id}`));
  await addCrown();
  await click(button("Editar cliente"));
  await type("#customer-search", "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con «999888777»."));
  await click(button("Nuevo cliente"));
  expect(document.body.querySelector("form")).not.toBeNull();
  await click(button("Cerrar"));
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  await click(button("Descartar"));
  await click(button("Descartar venta"));
  expect(container.textContent).toContain("Aún no hay productos");
  await click(button("Editar cliente"));
  expect(document.body.querySelector("form")).toBeNull();
  expect(document.body.querySelector<HTMLInputElement>("#customer-search")!.value).toBe("");
  expect(document.body.textContent).toContain("Busca por documento o celular.");
});

test("a save refused for the branch keeps the products and the notice, and another branch reads the stock again", async () => {
  const miraflores = { id: "00000000-0000-4000-8000-000000000040", name: "Miraflores" };
  const surco = { id: "00000000-0000-4000-8000-000000000041", name: "Surco" };
  const saleBranch = vi.fn().mockReturnValueOnce({ kind: "branches", userId: "seller", options: [miraflores, surco], chosenId: miraflores.id })
    .mockReturnValue({ kind: "branches", userId: "seller", options: [surco], chosenId: surco.id });
  const { router, fetchStub } = await mount(() => ({ code: "BRANCH_NOT_ALLOWED", error: "Elige la sucursal de la venta." }), undefined, saleBranch);
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(container.textContent).toContain("Ya no vendes en Miraflores. Elige otra sucursal."));
  await vi.waitFor(() => expect(saleBranch).toHaveBeenCalledTimes(2));
  expect(container.textContent).toContain("Sucursal: Miraflores");
  expect(container.textContent).toContain("Corona de Príncipe");
  await act(async () => { void router.navigate("/orders"); });
  await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull());
  expect(router.state.location.pathname).toBe("/orders/new");
  await click(button("Seguir editando"));
  await click(button("Cambiar"));
  await click(button("Surco"));
  await vi.waitFor(() => expect(container.textContent).toContain("Sucursal: Surco"));
  expect(container.textContent).not.toContain("Ya no vendes en Miraflores");
  await vi.waitFor(() => expect(fetchStub.mock.calls.some(([input]) => String(input).includes(`branchId=${surco.id}`) && String(input).includes("variantIds="))).toBe(true));
});

const chat = { chatId: "00000000-0000-4000-8000-000000000009", seenOrderNumber: null, customer: null, path: "/messages/00000000-0000-4000-8000-000000000009" };
const mountFromChat = (action: Answer, fetchOrder?: () => Promise<Response>) => mount(action, fetchOrder, undefined, chat);

test.each([{ way: "Back", to: -1 }, { way: "a link to the chat", to: chat.path }])("a typed sale of a chat asks before $way and keeps it on Seguir editando", async ({ to }) => {
  const { router } = await mountFromChat(() => redirect(chat.path));
  await addCrown();
  await act(async () => { void router.navigate(to as string); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("¿Descartar los cambios?"));
  await click(button("Seguir editando"));
  expect(router.state.location.pathname).toBe("/orders/new");
  expect(container.textContent).toContain("Corona de Príncipe");
});

test("a sale of a chat with its save in doubt asks before going to the chat", async () => {
  const { router } = await mountFromChat(() => data({ lost: "in-doubt" }, { status: 503 }), () => new Promise<Response>(() => {}));
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(container.textContent).toContain("Verificando…"));
  await act(async () => { void router.navigate(chat.path); });
  expect(document.body.textContent).toContain("Puede que no se haya guardado. ¿Salir igualmente?");
  expect(router.state.location.pathname).toBe("/orders/new");
});

test.each([
  { way: "the redirect after saving", answer: () => redirect(chat.path), fetchOrder: undefined },
  { way: "a doubtful save that is found", answer: () => data({ lost: "in-doubt" }, { status: 503 }), fetchOrder: async () => new Response(JSON.stringify(order1042()), { status: 200 }) },
])("a sale of a chat reaches the chat without a question after $way", async ({ answer, fetchOrder }) => {
  const { router } = await mountFromChat(answer, fetchOrder);
  await addCrown();
  await click(button("Guardar venta"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(chat.path));
  expect(container.textContent).toContain("El chat");
});

test("a discarded sale of a chat reaches the chat without a second question", async () => {
  const { router } = await mountFromChat(() => redirect(chat.path));
  await addCrown();
  await click(button("Descartar"));
  await click(button("Descartar venta"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe(chat.path));
  expect(document.body.textContent).not.toContain("¿Descartar los cambios?");
});
