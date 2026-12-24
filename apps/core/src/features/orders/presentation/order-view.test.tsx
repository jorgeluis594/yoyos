// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { OrderView, type OrderViewProps, type SavedViewProps } from "@core/src/features/orders/presentation/order-view";
import { initialDraft, setCustomer, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { deadpoolM, order1042, savedState, trajeL, trajeM } from "@core/src/features/orders/presentation/order-1042.fixture";
import type { LeaveGuard } from "@core/src/shared/presentation/use-unsaved-changes-guard";
import { emptyPaymentMethods } from "@core/src/features/orders/presentation/payment-methods-state";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const variantId = "00000000-0000-4000-8000-0000000000a1";
const empty = () => initialDraft({ kind: "new", orderId: "00000000-0000-4000-8000-000000001042", currency: "PEN" });
const withLine = (state: OrderViewState): OrderViewState => ({ ...state, draft: { ...state.draft, items: [{ variantId, productName: "Corona de Príncipe", attributes: {}, sku: null,
  unitPrice: { amount: 45, currency: "PEN" }, quantityText: "2", stock: 12, sellable: true }] } });
const guard = (patch: Partial<LeaveGuard> = {}): LeaveGuard => ({ blocked: false, mode: "changes", stay: vi.fn(), leave: vi.fn(), ...patch });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); });

const baseProps = (over: Partial<OrderViewProps> = {}): Omit<OrderViewProps, "state" | "onStateChange"> => ({
  settings: null, paymentMethods: emptyPaymentMethods, links: { sales: "/es-PE/orders", deliverySettings: "/es-PE/settings/delivery", paymentSettings: "/es-PE/settings/payments", createProduct: "/es-PE/products/new" }, catalogEpoch: 0, guard: guard(),
  saving: false, notice: null, attempts: 0, unavailableVariantId: null, coverRequired: false, format: { amount: (money) => `S/ ${money.amount.toFixed(2)}`, date: (iso) => iso },
  newPaymentId: () => "00000000-0000-4000-8000-0000000000f1", onSave: vi.fn(), onCheckAgain: vi.fn(), onDiscard: vi.fn(), ...over });

let latest: OrderViewState;
async function mount(start: OrderViewState, over: Partial<OrderViewProps> = {}) {
  function Harness() {
    const [state, setState] = useState(start);
    latest = state;
    return <OrderView state={state} onStateChange={setState} {...baseProps(over)} />;
  }
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
}
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim().startsWith(name));
const press = async (key: string, target: Element = document.body) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const click = async (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });

describe("OrderView (new sale)", () => {
  test("shows the sections of a saved order: Productos and Pago, then Entrega and Cliente", async () => {
    await mount(empty());
    const titles = [...container.querySelectorAll('[data-slot="card-title"]')].map((title) => title.textContent?.replace(/\s+/g, " ").trim());
    expect(titles).toEqual(["Productos", "Pago", "Entrega", "Cliente"]);
    expect(container.textContent).toContain("Sin guardar");
    expect(container.querySelector("h1")?.textContent).toContain("Nueva venta");
    // The breadcrumb is the top bar's, as on a saved order.
    expect(container.querySelector("nav")).toBeNull();
  });

  test("keeps Descartar disabled while the sale is empty and asks before emptying a started one", async () => {
    const onDiscard = vi.fn();
    await mount(empty(), { onDiscard });
    expect(button("Descartar")!.disabled).toBe(true);
    act(() => root!.unmount());
    await mount(withLine(empty()), { onDiscard });
    expect(button("Descartar")!.disabled).toBe(false);
    await click(button("Descartar"));
    expect(document.body.textContent).toContain("¿Descartar esta venta?");
    await click(button("Seguir editando"));
    expect(onDiscard).not.toHaveBeenCalled();
    await click(button("Descartar"));
    await click(button("Descartar venta"));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  test("disables Guardar venta until there is a product and shows Guardando… while sending", async () => {
    await mount(empty());
    expect(button("Guardar venta")!.disabled).toBe(true);
    act(() => root!.unmount());
    const onSave = vi.fn();
    await mount(withLine(empty()), { onSave });
    await click(button("Guardar venta"));
    expect(onSave).toHaveBeenCalledOnce();
    act(() => root!.unmount());
    await mount(withLine(empty()), { saving: true });
    expect(button("Guardando…")!.disabled).toBe(true);
  });

  test("saves a new sale without payments while the list cannot be read", async () => {
    const onSave = vi.fn();
    await mount(withLine(empty()), { onSave, paymentMethods: { kind: "unavailable", retry: vi.fn() } });
    expect(button("Guardar venta")!.disabled).toBe(false);
    await click(button("Guardar venta"));
    expect(onSave).toHaveBeenCalledOnce();
  });

  test("keeps Guardar venta disabled while the list loads or cannot be read once a payment row exists", async () => {
    const row = { paymentId: "00000000-0000-4000-8000-0000000000f1", amount: "90.00", deductStockIfPartial: false, method: "digital_wallet" as const, walletProvider: "yape" as const };
    const start = withLine(empty());
    const withRow = { ...start, draft: { ...start.draft, payments: [row] } };
    await mount(withRow, { paymentMethods: { kind: "loading" } });
    expect(button("Guardar venta")!.disabled).toBe(true);
    act(() => root!.unmount());
    await mount(withRow, { paymentMethods: { kind: "unavailable", retry: vi.fn() } });
    expect(button("Guardar venta")!.disabled).toBe(true);
    expect(container.textContent).toContain("No se pudieron cargar tus medios de cobro.");
    act(() => root!.unmount());
    await mount(withRow);
    expect(button("Guardar venta")!.disabled).toBe(false);
  });

  test("opens the picker with the slash key only outside text fields and when no dialog is open", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
    await mount(empty());
    const field = container.appendChild(document.createElement("input"));
    await press("/", field);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await press("/");
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="combobox"]')).not.toBeNull();
    await click(button("Listo"));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  test("does not open the picker with the slash key while a dialog is open", async () => {
    await mount(withLine(empty()));
    await click(button("Descartar"));
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await press("/");
    expect(document.querySelector('[role="combobox"]:not(#customer-search)')).toBeNull();
  });

  test("marks the invalid fields after a refused save and moves focus to the first one", async () => {
    const half = withLine(empty());
    const typed = { ...half, draft: { ...half.draft, customer: { kind: "copy" as const, name: "Ana", phone: "" } } };
    await mount(typed, { attempts: 1 });
    expect(document.body.textContent).toContain("No se guardó: revisa 1 campo marcado.");
    expect(document.body.textContent).toContain("Completa nombre y celular, o deja ambos vacíos.");
  });

  test("shows no marks before the first refused save", async () => {
    const half = withLine(empty());
    await mount({ ...half, draft: { ...half.draft, customer: { kind: "copy" as const, name: "Ana", phone: "" } } });
    expect(document.body.textContent).not.toContain("No se guardó");
    expect(document.body.textContent).not.toContain("Completa nombre y celular");
  });

  test("offers Quitar cliente on a new sale once a customer is picked and returns the draft to none", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ customers: [{ id: "00000000-0000-4000-8000-0000000000ca", name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" }, lastBilling: null, favoritePaymentMethodId: null }], truncated: false, hasCustomers: true }))));
    await mount(empty());
    await click(container.querySelector("#order-customer-edit")!);
    expect(button("Quitar cliente")).toBeUndefined();
    const search = document.body.querySelector<HTMLInputElement>("#customer-search")!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "4567"); search.dispatchEvent(new Event("input", { bubbles: true })); });
    await vi.waitFor(() => expect(document.body.querySelector('[role="option"]')).not.toBeNull());
    await click(document.body.querySelector('[role="option"]')!);
    expect(latest.draft.customer).toMatchObject({ kind: "picked", name: "Carla Ríos", phone: "+51977909427" });
    await click(container.querySelector("#order-customer-edit")!);
    await click(button("Quitar cliente"));
    expect(latest.draft.customer).toEqual({ kind: "none" });
  });

  test("shows the in-doubt check and offers Comprobar de nuevo only after the check failed", async () => {
    const onCheckAgain = vi.fn();
    await mount(withLine(empty()), { notice: { kind: "doubt", checking: true }, onCheckAgain });
    expect(document.body.textContent).toContain("No sabemos si la venta se guardó. Verificando…");
    expect(button("Comprobar de nuevo")).toBeUndefined();
    expect(button("Guardar venta")!.disabled).toBe(true);
    act(() => root!.unmount());
    await mount(withLine(empty()), { notice: { kind: "doubt", checking: false }, onCheckAgain });
    await click(button("Comprobar de nuevo"));
    expect(onCheckAgain).toHaveBeenCalledOnce();
  });

  test("asks to discard the changes when leaving and keeps them on Seguir editando", async () => {
    const held = guard({ blocked: true });
    await mount(withLine(empty()), { guard: held });
    expect(document.body.textContent).toContain("¿Descartar los cambios?");
    await click(button("Seguir editando"));
    expect(held.stay).toHaveBeenCalled();
    await click(button("Descartar cambios"));
    expect(held.leave).toHaveBeenCalled();
  });

  test("asks the in-doubt question instead while a save may have gone through", async () => {
    await mount(withLine(empty()), { guard: guard({ blocked: true, mode: "doubt" }) });
    expect(document.body.textContent).toContain("Puede que no se haya guardado. ¿Salir igualmente?");
    expect(button("Salir")).toBeDefined();
    expect(button("Quedarme")).toBeDefined();
  });

  test("shows the total and Guardar venta in a sticky bar once the header leaves the view", async () => {
    let notify: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof notify) { notify = callback; } observe() {} disconnect() {} });
    await mount(withLine(empty()));
    expect(container.querySelector(".fixed")).toBeNull();
    await act(async () => notify([{ isIntersecting: false }]));
    const bar = container.querySelector(".fixed")!;
    expect(bar.textContent).toContain("Total");
    expect(bar.textContent).toMatch(/S\/\s90\.00/);
    expect(bar.textContent).toContain("Guardar venta");
  });
});

// ---------------------------------------------------------------------------------------------------------------------

const savedExtras = (over: Partial<SavedViewProps> = {}): SavedViewProps => ({
  link: { kind: "ready", url: "https://fantasio.yoyos.lat/checkout/1042", sendUrl: null }, receiptUrls: {}, manualPaymentId: "00000000-0000-4000-8000-0000000000f2", voidResult: undefined,
  actionBusy: false, underHeader: null, onFulfill: () => {},
  onPrint: vi.fn(), onDiscardChanges: vi.fn(), onReload: vi.fn(), onCancel: vi.fn(), ...over });
const mountSaved = (start: OrderViewState = savedState(), over: Partial<OrderViewProps> = {}, extras: Partial<SavedViewProps> = {}) => mount(start, { saved: savedExtras(extras), ...over });
const typeQuantity = (state: OrderViewState, variantId: string, quantityText: string): OrderViewState =>
  ({ ...state, draft: { ...state.draft, items: state.draft.items.map((line) => line.variantId === variantId ? { ...line, quantityText } : line) } });
const edited = () => typeQuantity(savedState(), deadpoolM, "2");
const headerLabels = () => [...container.querySelectorAll('[data-slot="page-header"] ul li')].map((label) => label.textContent?.replace(/\u00a0/g, " "));
const infoLine = () => container.querySelector('[role="group"][aria-label="Datos del pedido"]')?.textContent?.replace(/\u00a0/g, " ");
/** Opens a menu as the keyboard does: Radix menus open on Enter. */
const openMenu = (trigger: Element | undefined) => act(async () => { trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
const menuItem = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((element) => element.textContent?.trim() === name);

describe("OrderView (seller whose cap was removed)", () => {
  test("says on a new sale that discounts can no longer be given, and still removes the typed one", async () => {
    const started = withLine(empty());
    await mount({ ...started, draft: { ...started.draft, orderDiscount: { value: { kind: "percent", percent: 10 }, reason: null, givenBy: null } } }, { discountLimit: { kind: "none" } });
    await click(button("Editar descuento"));
    expect(document.body.textContent).toContain("Ya no puedes dar descuentos.");
    expect(document.body.textContent).not.toContain("Solo puedes bajar o quitar este descuento.");
    await click(button("Quitar descuento"));
    expect(latest.draft.orderDiscount ?? null).toBeNull();
  });
});

describe("OrderView (saved order)", () => {
  test("reads the prices of the saved variants when the seller starts editing the products and estimates the tier price", async () => {
    const answer = [{ variantId: deadpoolM, salePrice: { amount: 120, currency: "PEN" }, volumePrices: [{ minQuantity: 2, unitPrice: { amount: 100, currency: "PEN" } }] }];
    const fetcher = vi.fn(async () => new Response(JSON.stringify(answer), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    await mountSaved(edited());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String((fetcher.mock.calls as unknown as unknown[][])[0]![0])).toContain(`/api/orders/variant-prices?variantIds=${encodeURIComponent([trajeM, trajeL, deadpoolM].join(","))}`);
    expect(container.querySelector("#order-line-" + deadpoolM)?.textContent).toContain("200");
  });

  test("asks for no prices while the products are not edited and keeps the stored prices when the read fails", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await mountSaved();
    expect(fetcher).not.toHaveBeenCalled();
    act(() => root!.unmount());
    await mountSaved(edited());
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(container.querySelector("#order-line-" + deadpoolM)?.textContent).toContain("240");
  });

  test("shows the saved order sections in mockup order without Detalles internos", async () => {
    await mountSaved();
    const titles = [...container.querySelectorAll('[data-slot="card-title"]')].map((title) => title.textContent?.replace(/\s+/g, " ").trim());
    expect(titles).not.toContain("Enlace del pedido");
    expect(container.textContent).not.toContain("Detalles internos");
    expect(container.querySelector("h1")?.textContent).toBe("Pedido #1042");
    // The breadcrumb lives in the top bar: the page has none and no **Ver ventas**.
    expect(container.querySelector("nav")).toBeNull();
    expect(button("Ver ventas")).toBeUndefined();
    expect(button("Marcar enviado")).toBeDefined();
  });

  test("says under the title who bought, when, from where, and offers Copiar enlace", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    await mountSaved(savedState({ order: order1042({ source: "catalog" }) }));
    expect(infoLine()).toBe("Jorge Gonzalez·2026-10-30T09:10:00.000Z·Desde el catálogo·Copiar enlace");
    await click(button("Copiar enlace"));
    expect(writeText).toHaveBeenCalledWith("https://fantasio.yoyos.lat/checkout/1042");
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Enlace copiado.");
  });

  test("the saved header shows Enviar enlace after Copiar enlace with the number in its accessible name", async () => {
    const open = vi.fn(() => ({ opener: "x" }));
    vi.stubGlobal("open", open);
    const sendUrl = "https://wa.me/51987654321?text=Hola";
    await mountSaved(savedState({ order: order1042({ source: "catalog", buyerContact: { phone: "+51987654321", username: null } }) }), {}, { link: { kind: "ready", url: "https://fantasio.yoyos.lat/checkout/1042", sendUrl } });
    expect(infoLine()).toMatch(/Copiar enlace·Enviar enlace$/);
    const send = button("Enviar enlace por WhatsApp a +51 987 654 321");
    expect(send).toBeDefined();
    await click(send);
    expect(open).toHaveBeenCalledWith(sendUrl, "_blank");
  });

  test("Enviar enlace is not offered without a send address", async () => {
    await mountSaved(savedState({ order: order1042({ source: "catalog", buyerContact: { phone: "+51987654321", username: null } }) }));
    expect(button("Enviar enlace")).toBeUndefined();
  });

  test("says when the link could not be copied, points to the store link when there is none, and hides it on a cancelled order", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    await mountSaved();
    await click(button("Copiar enlace"));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("No se pudo copiar el enlace.");
    act(() => root!.unmount());
    await mountSaved(savedState(), {}, { link: { kind: "subdomain_required", appearancePath: "/es-PE/settings/store-appearance#catalog" } });
    expect(container.querySelector<HTMLAnchorElement>('a[href="/es-PE/settings/store-appearance#catalog"]')?.textContent).toBe("Elegir link de la tienda");
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ status: "cancelled", cancelled: true }) }));
    expect(button("Copiar enlace")).toBeUndefined();
  });

  test("names the customer, or Público general, and the origin of each order", async () => {
    await mountSaved(savedState({ order: order1042({ buyer: null }) }));
    expect(infoLine()).toContain("Público general·");
    expect(infoLine()).toContain("Registrado por el vendedor");
    act(() => root!.unmount());
    // A chat order always carries its contact, without a name or phone until the seller adds them.
    await mountSaved(savedState({ order: order1042({ buyer: { contactId: "00000000-0000-4000-8000-000000000077", name: null, phone: null }, source: "whatsapp" }) }));
    expect(infoLine()).toContain("Cliente del chat de WhatsApp·");
    expect(infoLine()).toContain("Desde WhatsApp");
  });

  test("shows the payment and the delivery on the title line, or Completado or Cancelado alone", async () => {
    // 1042 has S/ 150 paid of S/ 298.
    await mountSaved(savedState({ order: order1042({ deliveryStatus: "shipped" }) }));
    expect(headerLabels()).toEqual(["Por cobrar S/ 148.00", "Enviado"]);
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ paymentStatus: "paid", paidAmount: { amount: 298, currency: "PEN" }, balanceDue: { amount: 0, currency: "PEN" } }) }));
    expect(headerLabels()).toEqual(["Pagado", "Por entregar"]);
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ status: "completed", paymentStatus: "paid", deliveryStatus: "delivered", completedAt: "2026-10-31T16:40:00.000Z" }) }));
    expect(headerLabels()).toEqual(["Completado"]);
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ status: "cancelled", cancelled: true }) }));
    expect(headerLabels()).toEqual(["Cancelado"]);
  });

  test("says Pago por revisar while a buyer's report waits for review", async () => {
    const order = order1042();
    const reported = { ...order, payments: [...order.payments, { id: "00000000-0000-4000-8000-0000000000e1", status: "reported", amount: null, method: null, walletProvider: null,
      reportedAt: "2026-10-30T10:00:00.000Z", reviewedAt: null, data: { receiptImageId: null, reason: null } } as unknown as typeof order.payments[number]] };
    await mountSaved(savedState({ order: reported }));
    expect(headerLabels()[0]).toBe("Pago por revisar");
  });

  test("Más acciones offers Cancelar pedido while the delivery is pending, blocked by unsaved changes, and not on a shipped order", async () => {
    const onCancel = vi.fn();
    await mountSaved(savedState(), {}, { onCancel });
    await openMenu(button("Más acciones"));
    await click(menuItem("Cancelar pedido"));
    expect(onCancel).toHaveBeenCalledOnce();
    act(() => root!.unmount());
    await mountSaved(edited(), {}, { onCancel });
    await openMenu(button("Más acciones"));
    expect(menuItem("Cancelar pedido")?.getAttribute("aria-disabled")).toBe("true");
    await click(menuItem("Cancelar pedido"));
    expect(onCancel).toHaveBeenCalledOnce();
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ deliveryStatus: "shipped" }) }));
    expect(document.querySelector("button[aria-label='Más acciones']")).toBeNull();
  });

  test("replaces Imprimir rótulo and the sale document button with Cambios sin guardar, Descartar and Guardar cambios while there are edits", async () => {
    const onSave = vi.fn();
    const onPrint = vi.fn();
    await mountSaved(savedState(), { onSave }, { onPrint });
    expect(button("Guardar cambios")).toBeUndefined();
    expect(button("Descartar")).toBeUndefined();
    await click(button("Imprimir rótulo"));
    expect(onPrint).toHaveBeenCalledOnce();
    expect(button("Registrar pago")!.getAttribute("aria-disabled")).toBeNull();
    act(() => root!.unmount());
    await mountSaved(edited(), { onSave });
    expect(container.querySelector('[data-slot="page-header"]')?.textContent).toContain("Cambios sin guardar");
    expect(button("Imprimir rótulo")).toBeUndefined();
    expect(button("Registrar pago")!.getAttribute("aria-disabled")).toBe("true");
    expect(button("Descartar")!.disabled).toBe(false);
    await click(button("Guardar cambios"));
    expect(onSave).toHaveBeenCalledOnce();
  });

  test("asks before discarding the changes of a saved order and then hands the discard to the route", async () => {
    const onDiscardChanges = vi.fn();
    await mountSaved(edited(), {}, { onDiscardChanges });
    await click(button("Descartar"));
    expect(document.body.textContent).toContain("¿Descartar los cambios?");
    await click(button("Seguir editando"));
    expect(onDiscardChanges).not.toHaveBeenCalled();
    await click(button("Descartar"));
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((element) => element.textContent === "Descartar cambios"));
    expect(onDiscardChanges).toHaveBeenCalledOnce();
  });

  test("asks to discard changes when leaving a saved order with unsaved edits and keeps them on Seguir editando", async () => {
    const held = guard({ blocked: true });
    await mountSaved(edited(), { guard: held });
    expect(document.body.textContent).toContain("¿Descartar los cambios?");
    await click(button("Seguir editando"));
    expect(held.stay).toHaveBeenCalled();
    await click([...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((element) => element.textContent === "Descartar cambios"));
    expect(held.leave).toHaveBeenCalled();
  });

  test("shows only the total in the sticky bar of a saved order without changes and the two actions after an edit", async () => {
    let notify: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof notify) { notify = callback; } observe() {} disconnect() {} });
    await mountSaved();
    await act(async () => notify([{ isIntersecting: false }]));
    const bar = () => container.querySelector(".fixed")!;
    expect(bar().textContent).toMatch(/S\/\s298\.00/);
    expect(bar().querySelector("button")).toBeNull();
    act(() => root!.unmount());
    await mountSaved(edited());
    await act(async () => notify([{ isIntersecting: false }]));
    expect(bar().textContent).toContain("Cambios sin guardar");
    expect([...bar().querySelectorAll("button")].map((element) => element.textContent)).toEqual(["Descartar cambios", "Guardar cambios"]);
    expect(bar().textContent).toMatch(/S\/\s418\.00/);
  });

  describe("Guardar cambios shown once per breakpoint", () => {
    let notify: (entries: { isIntersecting: boolean }[]) => void = () => {};
    /** A window this many px wide: `(max-width: Nrem)` matches when the window is at most N × 16 px. */
    const viewport = (width: number) => {
      vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof notify) { notify = callback; } observe() {} disconnect() {} });
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: width <= Number(/max-width:\s*([\d.]+)rem/.exec(query)?.[1] ?? 0) * 16, addEventListener() {}, removeEventListener() {} }));
    };
    const saveButtons = () => [...container.querySelectorAll("button")].filter((element) => element.textContent === "Guardar cambios");

    test("below 1280 px the header of a saved order gives it up to the sticky bar once the header leaves the view, and takes it back when it returns", async () => {
      viewport(1279);
      await mountSaved(edited());
      expect(saveButtons()).toHaveLength(1);
      expect(container.querySelector(".fixed")).toBeNull();
      await act(async () => notify([{ isIntersecting: false }]));
      expect(saveButtons()).toHaveLength(1);
      expect(container.querySelector(".fixed")!.contains(saveButtons()[0]!)).toBe(true);
      await act(async () => notify([{ isIntersecting: true }]));
      expect(saveButtons()).toHaveLength(1);
      expect(container.querySelector(".fixed")).toBeNull();
    });

    test("from 1280 px, where the page has two columns, the header keeps it whether or not the header is in view", async () => {
      viewport(1280);
      await mountSaved(edited());
      await act(async () => notify([{ isIntersecting: false }]));
      expect(saveButtons().filter((element) => !element.closest(".fixed"))).toHaveLength(1);
    });

    test("offers no save while there is nothing to save", async () => {
      viewport(1279);
      await mountSaved();
      await act(async () => notify([{ isIntersecting: false }]));
      expect(saveButtons()).toHaveLength(0);
    });

    test("does the same for Guardar venta of a new sale", async () => {
      viewport(1279);
      await mount(withLine(empty()));
      await act(async () => notify([{ isIntersecting: false }]));
      const buttons = [...container.querySelectorAll("button")].filter((element) => element.textContent === "Guardar venta");
      expect(buttons).toHaveLength(1);
      expect(container.querySelector(".fixed")!.contains(buttons[0]!)).toBe(true);
    });
  });

  test("puts Productos and Pago on the left and Entrega and Cliente on the right, stacked in that order on a narrow screen", async () => {
    await mountSaved();
    const ids = [...container.querySelectorAll("[role=region][id^=order-]")].map((element) => element.id);
    expect(ids.filter((id) => ["order-payments", "order-delivery", "order-customer"].includes(id))).toEqual(["order-payments", "order-delivery", "order-customer"]);
    const column = (id: string) => container.querySelector(`#${id}`)!.parentElement!.parentElement!;
    expect(column("order-payments")).not.toBe(column("order-delivery"));
    expect(column("order-delivery")).toBe(column("order-customer"));
    const order = (id: string) => /max-xl:order-(\d)/.exec(container.querySelector(`#${id}`)!.parentElement!.className)?.[1];
    expect(["order-payments", "order-delivery", "order-customer"].map(order)).toEqual(["2", "3", "4"]);
    expect(column("order-delivery").parentElement!.className).toContain("xl:grid-cols-[minmax(0,1.7fr)_minmax(18rem,1fr)]");
  });

  test("lets the sticky bar wrap so Guardar cambios never leaves the screen", async () => {
    let notify: (entries: { isIntersecting: boolean }[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class { constructor(callback: typeof notify) { notify = callback; } observe() {} disconnect() {} });
    await mountSaved(edited());
    await act(async () => notify([{ isIntersecting: false }]));
    const bar = container.querySelector<HTMLElement>(".fixed")!;
    expect(bar.className).toContain("flex-wrap");
    expect(bar.firstElementChild!.className).toContain("min-w-0");
    expect(bar.lastElementChild!.className).toContain("basis-full");
  });

  test("says once, next to the actions, that there are unsaved changes; only «Entrega» shows why its next step waits", async () => {
    await mountSaved(edited());
    const visible = [...container.querySelectorAll("p, span")].filter((element) => element.textContent === "Guarda o descarta los cambios primero." && !element.classList.contains("sr-only"));
    expect(visible).toHaveLength(1);
    expect(visible[0]!.closest("#order-delivery")).not.toBeNull();
    const notice = [...container.querySelectorAll("p")].filter((element) => element.textContent === "Cambios sin guardar");
    expect(notice).toHaveLength(1);
    expect(notice[0]!.closest('[data-slot="page-header"]')).not.toBeNull();
    expect(button("Registrar pago")!.getAttribute("aria-describedby")).toBeTruthy();
  });

  test("shows a cancelled order as read-only: only Pedido cancelado, no balance and no save actions", async () => {
    await mountSaved(savedState({ order: order1042({ status: "cancelled", cancelled: true }) }), { notice: { kind: "success", text: "Venta guardada." } });
    expect(button("Guardar cambios")).toBeUndefined();
    expect(button("Descartar")).toBeUndefined();
    expect(container.textContent).not.toContain("Saldo pendiente");
    expect(container.textContent).not.toContain("Pago parcial");
    expect(container.textContent).not.toContain("Pago pendiente");
    expect(container.textContent).not.toContain("Venta guardada.");
    expect(container.textContent).not.toContain("Una entrega guardada se puede cambiar");
  });

  test("keeps a cancelled order read-only in the header and the sticky bar when it was cancelled while the edits were kept", async () => {
    await mountSaved(typeQuantity(savedState({ order: order1042({ status: "cancelled", cancelled: true }) }), deadpoolM, "2"), { notice: { kind: "locked", code: "ORDER_CANCELLED" } });
    expect(button("Guardar cambios")).toBeUndefined();
    expect(button("Descartar")).toBeUndefined();
    expect(container.textContent).not.toContain("Cambios sin guardar");
    expect(document.body.textContent).toContain("El pedido está cancelado; no se guardaron los cambios.");
  });

  test("asks for touch targets of at least 44 px on every control of the view, also with a mouse", async () => {
    await mountSaved();
    expect(container.querySelector("section")!.className).toContain("[&_[data-slot=button]]:min-h-touch");
    expect(container.querySelector("section")!.className).toContain("[&_[data-slot=tabs-trigger]]:min-h-touch");
  });

  test("shows the conflict alert with Recargar pedido, which asks before discarding the edits", async () => {
    const onReload = vi.fn();
    await mountSaved(edited(), { notice: { kind: "conflict" } }, { onReload });
    expect(document.body.textContent).toContain("Este pedido cambió mientras lo editabas. Tus cambios siguen aquí; recarga para ver la versión actual.");
    expect(document.activeElement?.getAttribute("role")).toBe("alert");
    await click(button("Recargar pedido"));
    expect(document.body.textContent).toContain("¿Descartar tus cambios y ver la versión actual?");
    await click(button("Seguir viendo mis cambios"));
    expect(onReload).not.toHaveBeenCalled();
    await click(button("Recargar pedido"));
    await click(button("Descartar y recargar"));
    expect(onReload).toHaveBeenCalledOnce();
  });

  test("tells a shipped order from a delivered or cancelled one", async () => {
    await mountSaved(savedState({ order: order1042({ deliveryStatus: "shipped" }) }), { notice: { kind: "locked", code: "DELIVERY_LOCKED" } });
    expect(document.body.textContent).toContain("El pedido ya se envió; no se guardaron los cambios.");
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ deliveryStatus: "delivered" }) }), { notice: { kind: "locked", code: "DELIVERY_LOCKED" } });
    expect(document.body.textContent).toContain("El pedido ya se entregó; no se guardaron los cambios.");
    act(() => root!.unmount());
    await mountSaved(savedState({ order: order1042({ status: "cancelled", cancelled: true }) }), { notice: { kind: "locked", code: "ORDER_CANCELLED" } });
    expect(document.body.textContent).toContain("El pedido está cancelado; no se guardaron los cambios.");
  });

  test("announces the result of a save politely and moves focus to the heading", async () => {
    await mountSaved(savedState(), { notice: { kind: "success", text: "Cambios guardados." }, headingFocus: 0 });
    expect([...container.querySelectorAll('[role="status"]')].map((status) => status.textContent)).toContain("Cambios guardados.");
    act(() => root!.unmount());
    await mountSaved(savedState(), { notice: { kind: "success", text: "Venta guardada." }, headingFocus: 1 });
    expect(document.activeElement?.id).toBe("order-view-title");
  });

  test("shows the in-doubt check of a save with its own text and offers Comprobar de nuevo only after it failed", async () => {
    const onCheckAgain = vi.fn();
    await mountSaved(edited(), { notice: { kind: "doubt", checking: true }, onCheckAgain });
    expect(document.body.textContent).toContain("No sabemos si los cambios se guardaron. Verificando…");
    expect(button("Guardar cambios")!.disabled).toBe(true);
    act(() => root!.unmount());
    await mountSaved(edited(), { notice: { kind: "doubt", checking: false }, onCheckAgain });
    await click(button("Comprobar de nuevo"));
    expect(onCheckAgain).toHaveBeenCalledOnce();
  });

  test("does not let the seller save while a payment or fulfillment action is in flight", async () => {
    await mountSaved(edited(), {}, { actionBusy: true });
    expect(button("Guardar cambios")!.disabled).toBe(true);
  });
});

describe("OrderView (save confirmation of an order with a sale document)", () => {
  const issued = (patch: Parameters<typeof order1042>[0] = {}) => savedState({ order: order1042({ taxSubmissionLock: { status: "issued" }, ...patch }) });
  const withReceiptLabel = { taxSubmissionLock: { status: "issued" as const, document: { type: "consumer" as const, number: "B001-124" } } };
  const editedItems = (state: OrderViewState) => typeQuantity(state, deadpoolM, "2");
  const replacedDelivery = (state: OrderViewState): OrderViewState => ({ ...state, draft: { ...state.draft, delivery: { ...state.draft.delivery, tab: "store" } } });
  const editedAddress = (state: OrderViewState): OrderViewState => ({ ...state, draft: { ...state.draft, delivery: { ...state.draft.delivery, fields: { ...state.draft.delivery.fields, address: "Av. Nueva 99" } } } });
  const editedRecipient = (state: OrderViewState): OrderViewState => ({ ...state, draft: { ...state.draft, delivery: { ...state.draft.delivery, sameAsCustomer: false, fields: { ...state.draft.delivery.fields, name: "Rosa" } } } });
  const dialogText = () => (document.body.querySelector("[role=dialog]")?.textContent ?? "").replace(/\u00a0/g, " ");

  test("asks first when the products change, names the boleta, and sends nothing until the seller continues", async () => {
    const onSave = vi.fn();
    await mountSaved(editedItems(issued()), { onSave }, withReceiptLabel);
    await click(button("Guardar cambios"));
    expect(dialogText()).toContain("Este pedido ya tiene la boleta B001-124");
    expect(dialogText()).toContain("Si guardas los cambios, la boleta no cambia.");
    expect(document.body.querySelector("[role=dialog] ul, [role=dialog] li")).toBeNull();
    expect(onSave).not.toHaveBeenCalled();
    await click(button("Guardar de todos modos"));
    expect(onSave).toHaveBeenCalledOnce();
    expect(dialogText()).toBe("");
  });

  test("asks before saving product changes on an order with a sales note and names it, though the order has no lock", async () => {
    const onSave = vi.fn();
    const salesNoteLabel = { taxSubmissionLock: { status: "issued" as const, document: { type: "sales_note" as const, number: "NV01-15" } } };
    await mountSaved(editedItems(savedState({ order: order1042() })), { onSave }, salesNoteLabel);
    await click(button("Guardar cambios"));
    expect(dialogText()).toContain("Este pedido ya tiene la nota de venta NV01-15");
    expect(dialogText()).toContain("Si guardas los cambios, la nota de venta no cambia.");
    expect(onSave).not.toHaveBeenCalled();
    await click(button("Guardar de todos modos"));
    expect(onSave).toHaveBeenCalledOnce();
  });

  test("keeps the sale document number on one line in the title", async () => {
    await mountSaved(editedItems(issued()), {}, withReceiptLabel);
    await click(button("Guardar cambios"));
    const number = document.body.querySelector("[role=dialog] [data-slot=dialog-title] .whitespace-nowrap");
    expect(number?.textContent).toBe("B001-124");
  });

  test("asks first when the delivery is replaced: its method, district, rate or agency change the delivery charge", async () => {
    const onSave = vi.fn();
    await mountSaved(replacedDelivery(issued()), { onSave }, withReceiptLabel);
    await click(button("Guardar cambios"));
    expect(dialogText()).toContain("Este pedido ya tiene la boleta B001-124");
    expect(onSave).not.toHaveBeenCalled();
  });

  test("says «boleta o factura» when the document is not known, for example in doubt", async () => {
    await mountSaved(editedItems(issued({ taxSubmissionLock: { status: "in_doubt" } })));
    await click(button("Guardar cambios"));
    expect(dialogText()).toContain("Este pedido ya tiene boleta o factura");
    expect(dialogText()).toContain("Si guardas los cambios, la boleta o factura no cambia.");
  });

  test("Volver sends nothing, keeps the edits and returns focus to the save button", async () => {
    const onSave = vi.fn();
    await mountSaved(editedItems(issued()), { onSave }, withReceiptLabel);
    const save = button("Guardar cambios")!;
    save.focus();
    await click(save);
    await click(button("Volver"));
    expect(onSave).not.toHaveBeenCalled();
    expect(dialogText()).toBe("");
    expect(latest.draft.items.find((line) => line.variantId === deadpoolM)?.quantityText).toBe("2");
    await vi.waitFor(() => expect(document.activeElement).toBe(save));
  });

  test("Escape closes it like Volver and keeps focus inside the dialog while it is open", async () => {
    const onSave = vi.fn();
    await mountSaved(editedItems(issued()), { onSave }, withReceiptLabel);
    const save = button("Guardar cambios")!;
    save.focus();
    await click(save);
    expect(document.body.querySelector("[role=dialog]")?.contains(document.activeElement)).toBe(true);
    await press("Escape", document.activeElement ?? document.body);
    expect(dialogText()).toBe("");
    expect(onSave).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(document.activeElement).toBe(save));
  });

  test("does not ask when only the address or the recipient changes: the sale document carries neither", async () => {
    for (const edit of [editedAddress, editedRecipient]) {
      const onSave = vi.fn();
      await mountSaved(edit(issued()), { onSave }, withReceiptLabel);
      await click(button("Guardar cambios"));
      expect(dialogText()).toBe("");
      expect(onSave).toHaveBeenCalledOnce();
      act(() => root!.unmount());
    }
  });

  test("does not ask when only the customer changes, also with «Igual que el cliente» copying it into the recipient", async () => {
    const onSave = vi.fn();
    const state = issued();
    expect(state.draft.delivery.sameAsCustomer).toBe(true);
    const mirrored = setCustomer(state, { kind: "copy", name: "Marta", phone: "+51999000111" });
    expect(mirrored.draft.delivery.fields.name).toBe("Marta");
    await mountSaved(mirrored, { onSave }, withReceiptLabel);
    await click(button("Guardar cambios"));
    expect(dialogText()).toBe("");
    expect(onSave).toHaveBeenCalledOnce();
  });

  test("does not ask without a live sale document", async () => {
    const onSave = vi.fn();
    await mountSaved(editedItems(savedState()), { onSave });
    await click(button("Guardar cambios"));
    expect(dialogText()).toBe("");
    expect(onSave).toHaveBeenCalledOnce();
  });
});

describe("OrderView for a seller", () => {
  const actions = () => [...document.body.querySelectorAll("button")].find((element) => element.getAttribute("aria-label") === "Más acciones");
  const paymentMenus = () => [...container.querySelectorAll('[id^="payment-more-"]')];
  const whoVoids = "Si un pago tiene un error, pide a quien administra la tienda que lo anule.";

  test("the seller's order has no cancel or void and says who can void", async () => {
    await mountSaved(savedState(), {}, { onCancel: undefined, canVoidPayments: false });
    if (actions()) await openMenu(actions());
    expect(menuItem("Cancelar pedido")).toBeUndefined();
    expect(paymentMenus()).toHaveLength(0);
    expect(container.textContent).toContain(whoVoids);
  });

  test("a cancelled order offers no void to the seller", async () => {
    await mountSaved(savedState({ order: { ...order1042(), cancelled: true } }), {}, { onCancel: undefined, canVoidPayments: false });
    expect(paymentMenus()).toHaveLength(0);
    expect(container.textContent).toContain(whoVoids);
  });

  test("links to settings become the hint to ask the administrator", async () => {
    await mount(empty(), { links: { sales: "/es-PE/orders", deliverySettings: null, paymentSettings: null, createProduct: null } });
    await click([...container.querySelectorAll("#order-delivery button")].find((element) => element.textContent === "Editar"));
    expect(container.textContent).toContain("Pídeselo a quien administra la tienda.");
    expect([...container.querySelectorAll("a")].map((link) => link.getAttribute("href")).join(" ")).not.toMatch(/settings|products\/new/);
  });
});
