// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, data, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import OrderDetail, { shouldRevalidate } from "@core/app/routes/order-detail";
import { homeDelivery, order1042, orderId, pen, revisions, yape } from "@core/src/features/orders/presentation/order-1042.fixture";
import { deadpoolM, lineCatalog } from "@core/src/features/orders/presentation/order-1042.fixture";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock("@core/src/features/dispatch-labels/presentation/dispatch-label-print-dialog", () => ({ DispatchLabelPrintDialog: () => null }));

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

type Order = ReturnType<typeof order1042>;
type LoaderData = { order: Order; revisions: typeof revisions; lineCatalog: typeof lineCatalog | null; saleDocumentCard: SaleDocumentCardJson | null; taxDocument?: OrderTaxDocumentJson | null };
const loaderData = (patch: Partial<LoaderData> = {}) => ({ order: order1042(), revisions, lineCatalog, base: "/es-PE/orders", manualPaymentId: "00000000-0000-4000-8000-0000000000f2",
  receiptUrls: {}, settings: null, settingsPath: "/es-PE/settings/delivery", paymentNames: {}, paymentSettingsPath: "/es-PE/settings/payments", link: { kind: "unavailable" as const },
  saleDocumentCard: { kind: "unavailable" } as SaleDocumentCardJson | null, saleDocumentsPath: `/es-PE/orders/${orderId}/sale-documents`, invoicingSettingsPath: "/es-PE/settings/invoicing", canCancel: true, canVoidPayments: true, canCreateProducts: true, canChangeSender: true, ...patch });
const raisedDeadpool = (order: Order, quantity = 2): Order => ({ ...order, total: pen(298 + 120 * (quantity - 1)), itemsTotal: pen(298 + 120 * (quantity - 1)), balanceDue: pen(148 + 120 * (quantity - 1)),
  items: order.items.map((item) => item.variantId === deadpoolM ? { ...item, quantity, subtotal: pen(120 * quantity) } : item) });

let root: Root | undefined;
let container: HTMLDivElement;
let current: ReturnType<typeof loaderData>;
let loads: number;
/** Every load of the order after the first one fails. */
let laterLoadsFail: boolean;
let bodies: Record<string, unknown>[];
let answer: (body: Record<string, unknown>) => unknown;
let router: ReturnType<typeof createMemoryRouter>;

beforeEach(() => { sessionStorage.clear(); current = loaderData(); loads = 0; laterLoadsFail = false; bodies = []; answer = () => ({ operation: "save_changes", code: "INVALID_INPUT" }); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function mount() {
  router = createMemoryRouter([
    { path: "/es-PE/orders", element: <p>Ventas</p> },
    { id: "detail", path: "/es-PE/orders/:orderId", Component: OrderDetail, shouldRevalidate: shouldRevalidate as never,
      loader: () => { loads += 1; if (laterLoadsFail && loads > 1) throw data(null, { status: 503 }); return structuredClone(current); },
      action: async ({ request }) => {
        // A form post is the cancellation: its answer is lost, which the route's client action hands to the view like this.
        if (!request.headers.get("content-type")?.includes("application/json")) return { operation: "cancel", lost: true };
        const body = await request.json(); bodies.push(body); return answer(body);
      } },
  ], { initialEntries: [`/es-PE/orders/${orderId}`] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  await vi.waitFor(() => expect(container.querySelector("h1")?.textContent).toBe("Pedido #1042"));
}

const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim().startsWith(name));
const click = async (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
async function type(element: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** Opens a menu as the keyboard does: Radix menus open on Enter. */
const openMenu = (trigger: Element | undefined) => act(async () => { trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
/** **Más acciones** › **Cancelar pedido**. */
const openCancel = async () => {
  await openMenu([...document.body.querySelectorAll("button")].find((element) => element.getAttribute("aria-label") === "Más acciones"));
  await click([...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent === "Cancelar pedido")!);
};
const quantityInputs = () => [...container.querySelectorAll<HTMLInputElement>("input[data-quantity]")];
const raiseDeadpool = () => type(quantityInputs()[2]!, "2");
const refuse = (code: string, extra: object = {}) => { answer = () => ({ operation: "save_changes", code, ...extra }); };
const settle = () => vi.waitFor(() => expect(bodies.length).toBeGreaterThan(0));
/** Fills **Editar cliente** and presses **Guardar**; the document type is set on the form state through its select. */
async function saveCustomerDialog(values: { name?: string; documentType?: "tax_id"; number?: string; billingName?: string }) {
  const field = (id: string) => document.getElementById(id) as HTMLInputElement;
  if (values.name !== undefined) await type(field("edit-customer-name"), values.name);
  if (values.documentType) {
    await click(document.getElementById("edit-customer-document")!);
    await click([...document.body.querySelectorAll<HTMLElement>("[role=option]")].find((option) => option.textContent === "RUC")!);
  }
  if (values.number !== undefined) await type(field("edit-customer-number"), values.number);
  if (values.billingName !== undefined) await type(field("edit-customer-billing-name"), values.billingName);
  await act(async () => { document.querySelector<HTMLFormElement>("#edit-customer-form")!.requestSubmit(); });
}

describe("saved order route", () => {
  test("sends only the changed part with its pinned revision and shows the saved result without reloading", async () => {
    await mount();
    answer = () => ({ operation: "save_changes", order: raisedDeadpool(current.order), revisions: { ...revisions, items: "Z".repeat(43) }, lineCatalog, applied: ["items"] });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await settle();
    expect(bodies[0]).toEqual({ operation: "save_changes", items: { base: revisions.items, lines: [expect.objectContaining({ quantity: 1 }), expect.objectContaining({ quantity: 1 }), { variantId: deadpoolM, quantity: 2 }] }, freeDeliveryLoss: "refuse" });
    await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."));
    expect(container.textContent).toMatch(/S\/\s240\.00/);
    expect(button("Guardar cambios")).toBeUndefined();
    expect(loads).toBe(1);
    expect(document.activeElement?.id).toBe("order-view-title");
  });

  test("maps ORDER_CHANGED to the conflict alert and keeps the edits until Descartar y recargar", async () => {
    await mount();
    refuse("ORDER_CHANGED", { parts: ["items"] });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("Este pedido cambió mientras lo editabas."));
    expect(quantityInputs()[2]!.value).toBe("2");
    expect(loads).toBe(1);
    current = loaderData({ order: raisedDeadpool(order1042()), revisions: { ...revisions, items: "Y".repeat(43) } });
    await click(button("Recargar pedido"));
    await click(button("Descartar y recargar"));
    await vi.waitFor(() => expect(loads).toBe(2));
    await vi.waitFor(() => expect(container.textContent).not.toContain("Este pedido cambió mientras lo editabas."));
    expect(quantityInputs()[2]!.value).toBe("2");
    expect(button("Guardar cambios")).toBeUndefined();
  });

  test("answers the conflict on save after a void refreshed an order whose items a chat message changed", async () => {
    await mount();
    answer = (body) => (body.items as { base: string }).base === "Y".repeat(43) ? { operation: "save_changes", code: "SAVED" } : { operation: "save_changes", code: "ORDER_CHANGED", parts: ["items"] };
    await raiseDeadpool();
    // The seller voids the payment: the refresh brings a chat change of the items and the new balance, and keeps the pinned base of the edited items.
    const chat = raisedDeadpool(order1042(), 5);
    current = loaderData({ order: { ...chat, paidAmount: pen(0), balanceDue: pen(418), payments: [{ ...yape, status: "voided" as const, data: { ...yape.data, voidedAt: "2026-10-30T10:00:00.000Z", voidedBy: { kind: "seller" as const, userId: "user-1" } } } as never] },
      revisions: { ...revisions, items: "Y".repeat(43) } });
    await act(async () => { await router.revalidate(); });
    await vi.waitFor(() => expect(loads).toBe(2));
    expect(quantityInputs()[2]!.value).toBe("2");
    await click(button("Guardar cambios"));
    await settle();
    expect(bodies[0]).toMatchObject({ items: { base: revisions.items } });
    await vi.waitFor(() => expect(container.textContent).toContain("Este pedido cambió mientras lo editabas."));
  });

  test("blocks saving and leaving while an in-doubt check is running, then revalidates when the changes were applied so the next save sends fresh revisions", async () => {
    await mount();
    let resolveCheck: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { resolveCheck = resolve; })));
    answer = () => data({ operation: "save_changes", lost: "in-doubt" }, { status: 503 });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("No sabemos si los cambios se guardaron. Verificando…"));
    expect(button("Guardar cambios")!.disabled).toBe(true);
    await act(async () => { void router.navigate("/es-PE/orders"); });
    expect(document.body.textContent).toContain("Puede que no se haya guardado. ¿Salir igualmente?");
    await click(button("Quedarme"));
    current = loaderData({ order: raisedDeadpool(order1042()), revisions: { ...revisions, items: "Z".repeat(43) } });
    await act(async () => resolveCheck(new Response(JSON.stringify(raisedDeadpool(order1042())), { status: 200 })));
    await vi.waitFor(() => expect(loads).toBe(2));
    await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."));
    expect(button("Guardar cambios")).toBeUndefined();
    await type(quantityInputs()[2]!, "3");
    answer = () => ({ operation: "save_changes", code: "INVALID_INPUT" });
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(bodies.length).toBe(2));
    expect(bodies[1]).toMatchObject({ items: { base: "Z".repeat(43) } });
  });

  test("names the stored total when the in-doubt check finds the changes applied at another total", async () => {
    await mount();
    const stored = { ...raisedDeadpool(order1042()), total: pen(1) };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(stored), { status: 200 })));
    answer = () => data({ operation: "save_changes", lost: "in-doubt" }, { status: 503 });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent?.replace(/\u00a0/g, " ")).toContain("Cambios guardados. El total quedó en S/ 1.00 con los precios vigentes."));
  });

  test("shows the conflict alert when the in-doubt check finds the order changed otherwise", async () => {
    await mount();
    const elsewhere = order1042({ items: order1042().items.slice(0, 2) });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(elsewhere), { status: 200 })));
    answer = () => data({ operation: "save_changes", lost: "in-doubt" }, { status: 503 });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("Este pedido cambió mientras lo editabas."));
    expect(quantityInputs()[2]!.value).toBe("2");
  });

  test("keeps the edits and enables saving again when the check finds the changes were not applied", async () => {
    await mount();
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(order1042()), { status: 200 })));
    answer = () => data({ operation: "save_changes", lost: "in-doubt" }, { status: 503 });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).not.toContain("Verificando…"));
    expect(quantityInputs()[2]!.value).toBe("2");
    expect(button("Guardar cambios")!.disabled).toBe(false);
  });

  test("offers Comprobar de nuevo when the check itself fails and keeps saving blocked", async () => {
    await mount();
    const fetcher = vi.fn(async () => { throw new TypeError("offline"); });
    vi.stubGlobal("fetch", fetcher);
    answer = () => data({ operation: "save_changes", lost: "in-doubt" }, { status: 503 });
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("No pudimos comprobar si se guardó."));
    expect(button("Guardar cambios")!.disabled).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(order1042()), { status: 200 })));
    await click(button("Comprobar de nuevo"));
    await vi.waitFor(() => expect(container.textContent).not.toContain("No pudimos comprobar"));
  });

  test("maps DELIVERY_LOCKED of a products edit to its message, without a customer-only offer since the customer saves from its dialog", async () => {
    await mount();
    refuse("DELIVERY_LOCKED");
    await raiseDeadpool();
    current = loaderData({ order: order1042({ deliveryStatus: "shipped", shippedAt: "2026-10-30T12:00:00.000Z" }), lineCatalog: null });
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("El pedido ya se envió; no se guardaron los cambios."));
    expect(button("Guardar solo el cliente")).toBeUndefined();
  });

  test("the order and an open edit stay on screen while its document is being issued", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const taxDocument: OrderTaxDocumentJson = { version: 1, document: null, send: null, notIssued: null, preparing: true };
    const read = vi.fn(async () => Response.json(taxDocument));
    vi.stubGlobal("fetch", read);
    current = loaderData({ taxDocument });
    laterLoadsFail = true;
    await mount();
    await raiseDeadpool();
    await act(async () => { vi.advanceTimersByTime(5000); await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(container.querySelector("h1")?.textContent).toBe("Pedido #1042");
    expect(quantityInputs()[2]!.value).toBe("2");
    expect(loads).toBe(1);
    expect(read).toHaveBeenCalledWith("/api/orders/" + orderId + "/tax-document", expect.anything());
  });

  const issuedCard = (kind: "consumer" | "business" = "consumer", status: "issued" | "unconfirmed" = "issued"): SaleDocumentCardJson => ({ kind: "tax_document",
    taxDocument: { id: "00000000-0000-4000-8000-000000000124", kind, series: kind === "consumer" ? "B001" : "F001", number: 124, status, issuedAt: status === "issued" ? "2026-11-30T15:15:00.000Z" : null,
      buyer: { kind: "anonymous" }, totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: status === "issued" ? { kind: "accepted", description: null } : null, rejection: null, overdue: false }, salesNote: null });

  const dialogText = () => (document.body.querySelector("[role=dialog]")?.textContent ?? "").replace(/\u00a0/g, " ");

  test("saving products of an order with a boleta asks first, and Guardar de todos modos sends the save", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: issuedCard() });
    await mount();
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(dialogText()).toContain("Este pedido ya tiene la boleta B001-124"));
    expect(dialogText()).toContain("Si guardas los cambios, la boleta no cambia.");
    expect(bodies).toHaveLength(0);
    await click(button("Guardar de todos modos"));
    await settle();
    expect(bodies[0]).toMatchObject({ operation: "save_changes", items: expect.anything() });
    expect(dialogText()).toBe("");
  });

  test("Volver sends nothing and keeps the edits and the focus on the save button", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: issuedCard() });
    await mount();
    await raiseDeadpool();
    const save = button("Guardar cambios")!;
    save.focus();
    await click(save);
    await vi.waitFor(() => expect(dialogText()).toContain("Este pedido ya tiene la boleta B001-124"));
    await click(button("Volver"));
    expect(bodies).toHaveLength(0);
    expect(dialogText()).toBe("");
    expect(quantityInputs()[2]!.value).toBe("2");
    await vi.waitFor(() => expect(document.activeElement).toBe(save));
  });

  test("a save of an order without a sale document does not ask", async () => {
    await mount();
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await settle();
    expect(dialogText()).toBe("");
    expect(bodies).toHaveLength(1);
  });

  test("Editar cliente saves at once on an order with a sale document without asking, and keeps the pending products edit", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: issuedCard() });
    answer = () => ({ operation: "save_changes", order: order1042({ taxSubmissionLock: { status: "issued" }, billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } }),
      revisions: { ...revisions, customer: "E".repeat(43) }, lineCatalog, applied: ["customer"] });
    await mount();
    await raiseDeadpool();
    await click(button("Editar cliente"));
    await saveCustomerDialog({ documentType: "tax_id", number: "20601234567", billingName: "Comercial Kira S.A.C." });
    await settle();
    expect(bodies[0]).toEqual({ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Jorge Gonzalez", phone: "+51977909427" },
      billing: { documentType: "tax_id", number: "20601234567", name: "Comercial Kira S.A.C.", address: null } } });
    await vi.waitFor(() => expect(container.textContent).toContain("Cliente guardado."));
    expect(container.querySelector("#order-customer")?.textContent).toContain("RUC 20601234567");
    expect(document.body.textContent).not.toContain("Este pedido ya tiene la boleta");
    expect(quantityInputs()[2]!.value).toBe("2");
    expect(button("Guardar cambios")).toBeDefined();
  });

  test("the confirmation names the document in doubt generically when its card could not be read", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "in_doubt" } }), saleDocumentCard: null });
    await mount();
    await raiseDeadpool();
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(dialogText()).toContain("Este pedido ya tiene boleta o factura"));
    expect(dialogText()).toContain("Si guardas los cambios, la boleta o factura no cambia.");
    expect(dialogText()).not.toMatch(/•|<li/);
  });

  test("a company outside Peru gets no sale document card and no empty wrapper in the column", async () => {
    await mount();
    expect(container.querySelector("#order-sale-documents")).toBeNull();
    expect(container.querySelector("div.min-w-0:empty")).toBeNull();
  });

  test("an order with an issued boleta shows its card and keeps products and delivery editable without lock notes", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: issuedCard(), lineCatalog: null });
    await mount();
    expect(container.querySelector('[data-testid="header-sale-document-number"]')?.textContent).toBe("Boleta B001-124");
    expect(container.textContent).not.toContain("los productos ya no se pueden cambiar");
    expect(container.textContent).not.toContain("la entrega solo admite cambios");
    expect(button("Agregar producto")!.disabled).toBe(false);
    expect(button("Imprimir comprobante")).toBeDefined();
  });

  test("the cancel confirmation of an order with a sale document says it is not voided with the same text for issued and in-doubt documents", async () => {
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: issuedCard("business"), lineCatalog: null });
    await mount();
    await openCancel();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Este pedido tiene la factura\u00a0F001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla."));
    // The number cannot break across lines: a no-break space before it and a nowrap span around it, as in the save dialog.
    const number = document.body.querySelector("[role=dialog] [data-testid=sale-document-number]");
    expect(number?.textContent).toBe("F001-124");
    expect(number?.className).toContain("whitespace-nowrap");
    expect(number?.previousSibling?.textContent?.endsWith("\u00a0")).toBe(true);
    act(() => root!.unmount());
    document.body.innerHTML = "";
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "in_doubt" } }), saleDocumentCard: issuedCard("consumer", "unconfirmed"), lineCatalog: null });
    await mount();
    await openCancel();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Este pedido tiene la boleta\u00a0B001-124. Cancelarlo no la anula. Escríbenos si necesitas anularla."));
  });

  test("an order without a sale document shows no sale document line in its cancel confirmation, and an order whose card could not be read keeps the generic line", async () => {
    await mount();
    await openCancel();
    await vi.waitFor(() => expect(document.body.textContent).toContain("¿Cancelar este pedido?"));
    expect(document.body.textContent).not.toContain("Cancelarlo no la anula");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    current = loaderData({ order: order1042({ taxSubmissionLock: { status: "issued" } }), saleDocumentCard: null, lineCatalog: null });
    await mount();
    await openCancel();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Este pedido tiene boleta o factura. Cancelarlo no la anula"));
    await click(button("Conservar pedido"));
    await openMenu(button("Emitir comprobante"));
    expect(document.body.textContent).toContain("No pudimos cargar la boleta o factura.");
  });

  test("tells a shipped or delivered order that the step already happened instead of the transition rule", async () => {
    current = loaderData({ order: order1042({ deliveryStatus: "shipped", shippedAt: "2026-10-30T12:00:00.000Z" }), lineCatalog: null });
    await mount();
    expect(container.textContent).toContain("Marcar entregado");
    expect(container.textContent).not.toContain("Solo se puede enviar desde pendiente");
    act(() => root!.unmount());
    current = loaderData({ order: order1042({ deliveryStatus: "delivered", status: "completed", paymentStatus: "paid" }), lineCatalog: null });
    await mount();
    expect(container.textContent).toContain("Entregado");
    expect(container.textContent).not.toContain("Marcar entregado");
    expect(container.textContent).not.toContain("Solo se puede enviar desde pendiente");
  });

  test("saves a customer name change without touching the recipient of another person", async () => {
    current = loaderData({ order: { ...order1042(), delivery: { ...homeDelivery, recipient: { ...homeDelivery.recipient, name: "María Quispe", phone: "+51988111222" } } } });
    await mount();
    await click(button("Editar cliente"));
    await saveCustomerDialog({ name: "Jorge G. Gonzalez" });
    await settle();
    expect(Object.keys(bodies[0]!).sort()).toEqual(["customer", "operation"]);
  });

  test("answers ORDER_CANCELLED by naming it, keeping the edits and offering no customer-only save", async () => {
    await mount();
    refuse("ORDER_CANCELLED");
    await raiseDeadpool();
    current = loaderData({ order: order1042({ status: "cancelled", cancelled: true }), lineCatalog: null });
    await click(button("Guardar cambios"));
    await vi.waitFor(() => expect(container.textContent).toContain("El pedido está cancelado; no se guardaron los cambios."));
    expect(button("Guardar solo el cliente")).toBeUndefined();
  });

  test("announces «Venta guardada.» and focuses the heading when a new sale lands on the saved view", async () => {
    sessionStorage.setItem("order-view-saved", JSON.stringify({ orderId, shownTotal: order1042().total }));
    await mount();
    expect(container.textContent).toContain("Venta guardada.");
    expect(container.textContent).not.toContain("El total quedó en");
    expect(document.activeElement?.id).toBe("order-view-title");
    expect(sessionStorage.getItem("order-view-saved")).toBeNull();
  });

  test("names the stored total of a new sale when it is not the one the seller saw when saving", async () => {
    sessionStorage.setItem("order-view-saved", JSON.stringify({ orderId, shownTotal: pen(1) }));
    await mount();
    expect(container.textContent?.replace(/\u00a0/g, " ")).toContain(`Venta guardada. El total quedó en S/ ${order1042().total.amount.toFixed(2)} con los precios vigentes.`);
  });

  test("the header reads «Por cobrar S/ 35.00» with a balance and «Pagado» without one", async () => {
    const payment = () => container.querySelector('[data-slot="page-header"] ul li')?.textContent?.replace(/\u00a0/g, " ");
    current = loaderData({ order: { ...order1042(), total: pen(55), paidAmount: pen(20), balanceDue: pen(35), paymentStatus: "pending" } });
    await mount();
    expect(payment()).toBe("Por cobrar S/ 35.00");
    act(() => root!.unmount());
    current = loaderData({ order: { ...order1042(), paidAmount: pen(298), balanceDue: pen(0), paymentStatus: "paid" } });
    await mount();
    expect(payment()).toBe("Pagado");
  });

  test("lets the seller leave without asking when there are no unsaved changes", async () => {
    await mount();
    await act(async () => { await router.navigate("/es-PE/orders"); });
    expect(router.state.location.pathname).toBe("/es-PE/orders");
  });
});

describe("a cancellation", () => {
  test("a cancellation without an answer is verified by reading the order", async () => {
    const reads = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", reads);
    await mount();
    await openCancel();
    await click([...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find((item) => item.textContent === "Cancelar pedido"));
    await vi.waitFor(() => expect(button("Consultar estado")).toBeDefined());
    const calls = reads.mock.calls.length;
    reads.mockImplementation(async () => Response.json(order1042({ status: "cancelled", cancelled: true, cancelledAt: "2026-10-30T12:00:00.000Z" })));
    await click(button("Consultar estado"));
    await vi.waitFor(() => expect(container.textContent).toContain("Pedido cancelado."));
    expect(reads.mock.calls.length).toBe(calls + 1);
  });
});

describe("an in-store order", () => {
  const inStore = { sellerName: "Luis", cashierName: "Ana" };
  const soldInStore = (patch: Partial<Order> = {}) => loaderData({ order: order1042({ source: "manual", delivery: null, deliveryStatus: "delivered", ...patch }) });

  test("an in-store order shows who sold, who charged and that it was delivered in store", async () => {
    current = { ...soldInStore(), inStore } as typeof current;
    await mount();
    const page = document.body.textContent!;
    for (const said of ["Venta en tienda", "Vendido por Luis", "Cobrado por Ana", "Entregado en tienda"]) expect(page).toContain(said);
    await openMenu(button("Más acciones"));
    expect([...document.body.querySelectorAll("[role=menuitem]")].map((item) => item.textContent)).toContain("Imprimir ticket");
  });

  test("issuing from an in-store order does not ask about the delivery", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 500 })));
    const card: SaleDocumentCardJson = { kind: "open", profileComplete: true, salesNote: null, blocking: null };
    const issueBoleta = async () => {
      await mount();
      await openMenu(button("Emitir comprobante"));
      await click([...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")].find((item) => item.textContent?.trim() === "Boleta"));
      return document.body.textContent!;
    };
    const paid = () => ({ ...soldInStore({ balanceDue: pen(0), paidAmount: pen(298), paymentStatus: "paid" }), saleDocumentCard: card });
    // The same order sold elsewhere, with no delivery, is asked about it.
    current = paid() as typeof current;
    expect(await issueBoleta()).toContain("El pedido no tiene entrega definida");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    current = { ...paid(), inStore } as typeof current;
    const said = await issueBoleta();
    expect(said).not.toContain("El pedido no tiene entrega definida");
    expect(said).toContain("Emitir boleta");
  });
});

test("a cancelled in-store order does not say it was delivered", async () => {
  current = { ...loaderData({ order: order1042({ source: "manual", delivery: null, deliveryStatus: "delivered", status: "cancelled", cancelled: true }) }),
    inStore: { sellerName: "Luis", cashierName: "Ana" } } as typeof current;
  await mount();
  expect(document.body.textContent).toContain("Vendido por Luis");
  expect(document.body.textContent).not.toContain("Entregado en tienda");
});
