// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { withQueries } from "@core/tests/render-with-queries";
import { OrderView, type OrderViewProps } from "@core/src/features/orders/presentation/order-view";
import { emptyPaymentMethods } from "@core/src/features/orders/presentation/payment-methods-state";
import type { OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { deadpoolM, order1042, pen, savedState } from "@core/src/features/orders/presentation/order-1042.fixture";
import {
  confirmed, doubtfulChange, itemDeadpool, itemTrajeL, json, messageOne, messageTwo, noAnswer, noReview, point, reviewJson, reviewServer, sureChange, whatsappOrder,
  noPendings, type ReviewServer,
} from "@core/src/features/orders/presentation/order-review.fixture";
import type { OrderReviewError, OrderReviewResponse } from "@shared/contracts/order-review";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const url = "https://fantasio.yoyos.lat/checkout/1042";

let root: Root | undefined;
let container: HTMLDivElement;
let writeText: ReturnType<typeof vi.fn>;
beforeEach(() => { writeText = vi.fn(async () => undefined); Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true }); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); });

/** The route answers a new review, as a reload of the page does. */
let reload: (review: OrderReviewResponse) => Promise<void>;
type Over = Readonly<{ review: OrderReviewResponse; api: ReviewServer; order: ReturnType<typeof order1042>; state: OrderViewState; onChanged: () => void; afterChange: OrderReviewResponse; retryDelaysMs: readonly number[]; sendUrl: string }>;
async function mount(over: Partial<Over> = {}) {
  const review = over.review ?? reviewJson();
  const api = over.api ?? reviewServer();
  const onChanged = over.onChanged ?? vi.fn();
  const start = over.state ?? savedState({ order: over.order ?? whatsappOrder() });
  const propsFor = (current: OrderReviewResponse, changed: () => void): Omit<OrderViewProps, "state" | "onStateChange"> => ({
    settings: null, paymentMethods: emptyPaymentMethods, links: { sales: "/es-PE/orders", deliverySettings: "/es-PE/settings/delivery", paymentSettings: "/es-PE/settings/payments", createProduct: "/es-PE/products/new" }, catalogEpoch: 0,
    guard: { blocked: false, mode: "changes", stay: vi.fn(), leave: vi.fn() }, saving: false, notice: null, attempts: 0, unavailableVariantId: null, coverRequired: false,
    format: { amount: (money) => `S/ ${money.amount.toFixed(2)}`, date: (iso) => iso }, newPaymentId: () => "00000000-0000-4000-8000-0000000000f1", onSave: vi.fn(), onCheckAgain: vi.fn(),
    saved: { link: { kind: "ready", url, sendUrl: over.sendUrl ?? null }, receiptUrls: {}, manualPaymentId: "00000000-0000-4000-8000-0000000000f2", voidResult: undefined, actionBusy: false, underHeader: null, onFulfill: () => {},
      onPrint: vi.fn(), onDiscardChanges: vi.fn(), onReload: vi.fn(), onCancel: vi.fn(),
      review: { review: current, onChanged: changed, retryDelaysMs: over.retryDelaysMs ?? [], now: () => new Date("2026-10-30T22:00:00.000Z") } } });
  function Harness() {
    const [state, setState] = useState(start);
    // The route reads the review again after a confirmation: its answer replaces the one the view was given.
    const [current, setCurrent] = useState(review);
    reload = (next) => act(async () => { setCurrent(next); });
    const changed = () => { onChanged(); if (over.afterChange) setCurrent(over.afterChange); };
    return <OrderView state={state} onStateChange={setState} {...propsFor(current, changed)} />;
  }
  const router = createMemoryRouter([{ path: "/", element: <Harness /> }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  return { api, onChanged };
}
const unmount = () => { act(() => root?.unmount()); root = undefined; container.remove(); };
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim().startsWith(name));
const click = async (element: Element | undefined) => { expect(element).toBeDefined(); await act(async () => { (element as HTMLElement).click(); }); await settle(); };
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const gone = () => vi.waitFor(() => expect(dialog()).toBeNull());
const input = (label: string) => document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
async function type(element: HTMLInputElement | null, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element!.dispatchEvent(new Event("input", { bubbles: true })); });
}
/** **Copiar enlace** asks for the review first (it opens a dialog) until the order is reviewed. */
const linkGated = () => button("Copiar enlace")?.getAttribute("aria-haspopup") === "dialog";
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const sendUrl = "https://wa.me/51987654321?text=Hola";
const withContact = () => whatsappOrder({ buyerContact: { phone: "+51987654321", username: null } });
const quantityLabel = "Cantidad de Disfraz de Deadpool M";

describe("web review on the order view", () => {
  test("Copiar enlace opens the review first and copies nothing", async () => {
    const { api } = await mount();
    expect(linkGated()).toBe(true);
    expect(container.textContent).not.toContain("fantasio.yoyos.lat");
    expect(container.querySelector('[data-slot="page-header"]')?.textContent).toContain("Revisa el pedido antes de enviar el enlace. 1 cambio con duda");
    await click(button("Copiar enlace"));
    expect(dialog()?.textContent).toContain("Revisa el pedido #1042");
    expect(dialog()?.textContent).toContain("Antes de enviar el enlace");
    expect(writeText).not.toHaveBeenCalled();
    expect(api.order).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042");
  });

  test("copy after confirming a review closes the dialog, shows the URL and focuses the copy icon without copying", async () => {
    const { api, onChanged } = await mount({ afterChange: reviewJson({ doubtful: [], status: { ...reviewJson().status, toReview: false, doubtfulCount: 0 } }) });
    await click(button("Copiar enlace"));
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042", expect.objectContaining({ origin: "link", linkAction: null, corrections: [] }));
    expect(linkGated()).toBe(false);
    expect(container.textContent).not.toContain("Revisa el pedido antes de enviar el enlace.");
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("order-link-copy"));
    expect(writeText).not.toHaveBeenCalled();
    expect(api.linkAction).not.toHaveBeenCalled();
    expect(onChanged).toHaveBeenCalled();
    await click(button("Copiar enlace"));
    expect(writeText).toHaveBeenCalledWith(url);
    expect(api.linkAction).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042", { version: 1, id: expect.any(String), action: "copy" });
    expect(container.textContent).toContain("Enlace copiado");
  });

  test("Enviar enlace asks for the review first when the order has something to review", async () => {
    const { api } = await mount({ order: withContact(), state: savedState({ order: withContact() }), sendUrl });
    const open = vi.fn(() => ({ opener: "x" }));
    vi.stubGlobal("open", open);
    expect(button("Enviar enlace")?.getAttribute("aria-haspopup")).toBe("dialog");
    await click(button("Enviar enlace"));
    expect(open).not.toHaveBeenCalled();
    expect(dialog()?.textContent).toContain("Revisa el pedido #1042");
    await click(button("Confirmar revisión"));
    await gone();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("order-link-send"));
    expect(api.linkAction).not.toHaveBeenCalled();
  });

  test("Enviar enlace does not record when the browser blocks the new tab, and records a send when it opens", async () => {
    const reviewed = reviewJson({ doubtful: [], status: { ...reviewJson().status, toReview: false, doubtfulCount: 0 } });
    const { api } = await mount({ review: reviewed, order: withContact(), state: savedState({ order: withContact() }), sendUrl });
    const open = vi.fn(() => null);
    vi.stubGlobal("open", open);
    await click(button("Enviar enlace"));
    expect(open).toHaveBeenCalledWith(sendUrl, "_blank");
    expect(api.linkAction).not.toHaveBeenCalled();
    open.mockImplementation(() => ({ opener: "x" }) as never);
    await click(button("Enviar enlace"));
    expect(api.linkAction).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042", { version: 1, id: expect.any(String), action: "send" });
  });

  test("Cambios por mensajes rows show Deshacer or the refusal reason", async () => {
    const later = doubtfulChange({ id: "00000000-0000-4000-8000-0000000000c9", messageId: "00000000-0000-4000-8000-0000000000d9", seq: 2 });
    const review = reviewJson({ moreRows: 2, messageRows: [
      { messageId: messageOne, at: "2026-10-30T20:42:00.000Z", changes: [doubtfulChange()], undo: { kind: "available" },
        pendings: { back: [{ kind: "variant_missing", product: "Polo básico" }], end: [{ kind: "not_clear", product: null }] } },
      { messageId: messageTwo, at: "2026-10-29T20:42:00.000Z", changes: [sureChange()], undo: { kind: "refused", reason: "later_change" }, pendings: noPendings },
      { messageId: later.messageId, at: "2026-10-29T19:00:00.000Z", changes: [later], undo: { kind: "undone" }, pendings: noPendings },
    ] });
    const api = reviewServer({ review: vi.fn(() => json({ ...review, moreRows: 0 })), order: vi.fn(() => json(whatsappOrder())) });
    const { onChanged } = await mount({ review, api });
    const block = container.querySelector<HTMLElement>('[aria-labelledby="message-changes-title"]')!;
    expect(block.textContent).toContain("Cambios por mensajes");
    expect(block.textContent).toContain("15:42 · Cambió Disfraz de Deadpool a talla M");
    expect(block.textContent).toContain("29/10 15:42 · Agregó Gorra trucker · Rojo · ×1");
    expect(block.textContent).toContain("Un cambio posterior tocó este producto.");
    expect(block.textContent).toContain("Deshecho");
    expect(block.querySelectorAll("button[aria-label^='Deshacer mensaje de las']")).toHaveLength(1);
    await click(button("Deshacer mensaje de las 15:42"));
    expect(dialog()?.textContent).toContain("¿Deshacer lo que hizo este mensaje?");
    expect(dialog()?.textContent).toContain("Volver Disfraz de Deadpool a talla L");
    expect(dialog()?.textContent).toContain("Volverá: Falta la variante · Polo básico");
    expect(dialog()?.textContent).toContain("Terminará: Producto no claro");
    await click(button("Deshacer cambios"));
    await gone();
    expect(api.undo).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042", messageOne);
    expect(container.textContent).toContain("Cambios deshechos.");
    expect(onChanged).toHaveBeenCalled();
  });

  test("Ver más loads every row of the order", async () => {
    const review = reviewJson({ moreRows: 3 });
    const all = reviewJson({ moreRows: 0, messageRows: [...review.messageRows, { messageId: messageTwo, at: "2026-10-29T20:42:00.000Z", changes: [sureChange()], undo: { kind: "undone" }, pendings: noPendings }] });
    const api = reviewServer({ review: vi.fn(() => json(all)), order: vi.fn(() => json(whatsappOrder())) });
    await mount({ review, api });
    await click(button("Ver más"));
    await vi.waitFor(() => expect(container.textContent).toContain("Agregó Gorra trucker"));
    expect(button("Ver más")).toBeUndefined();
  });

  test("undo, Revisar pedido and link icons are aria-disabled while product edits are unsaved", async () => {
    const edited = (order = whatsappOrder()): OrderViewState => {
      const state = savedState({ order });
      return { ...state, draft: { ...state.draft, items: state.draft.items.map((line) => line.variantId === deadpoolM ? { ...line, quantityText: "2" } : line) } };
    };
    const { api } = await mount({ state: edited() });
    expect(button("Copiar enlace")?.getAttribute("aria-disabled")).toBe("true");
    await click(button("Copiar enlace"));
    expect(dialog()).toBeNull();
    expect(container.textContent).toContain("Guarda o descarta los cambios del pedido antes de revisarlo.");
    const undo = button("Deshacer mensaje de las");
    expect(undo?.getAttribute("aria-disabled")).toBe("true");
    await click(undo);
    expect(dialog()).toBeNull();
    expect(api.order).not.toHaveBeenCalled();
    expect(api.review).not.toHaveBeenCalled();
    unmount();
    const paid = whatsappOrder({ paymentStatus: "paid" });
    const detail = reviewJson({ status: { ...reviewJson().status, openForMessages: false, entry: "detail" } });
    await mount({ state: edited(paid), order: paid, review: detail });
    const review = button("Revisar pedido");
    expect(review?.getAttribute("aria-disabled")).toBe("true");
    await click(review);
    expect(dialog()).toBeNull();
  });

  test("a paid order with a doubtful item shows Revisar pedido and the URL", async () => {
    const paid = whatsappOrder({ paymentStatus: "paid" });
    const detail = reviewJson({ status: { ...reviewJson().status, openForMessages: false, entry: "detail" } });
    const { api } = await mount({ order: paid, review: detail });
    expect(linkGated()).toBe(false);
    expect(container.textContent).toContain("1 cambio con duda");
    await click(button("Revisar pedido"));
    expect(dialog()?.textContent).not.toContain("Antes de enviar el enlace");
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ origin: "detail", linkAction: null }));
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("order-review-open"));
    expect(api.linkAction).not.toHaveBeenCalled();
  });

  test("a cancelled WhatsApp order shows no marks, no review and no «Por revisar»", async () => {
    const cancelled = whatsappOrder({ cancelled: true, status: "cancelled", cancelledAt: "2026-10-30T12:00:00.000Z" });
    const stale = reviewJson({ status: { ...reviewJson().status, toReview: false, entry: "none" } });
    await mount({ order: cancelled, review: stale });
    expect(container.textContent).not.toContain("Con duda");
    expect(container.textContent).not.toContain("Revisar pedido");
    expect(container.textContent).not.toContain("Por revisar");
    expect(container.textContent).not.toContain("1 cambio con duda");
    expect(container.querySelector('[data-slot="page-header"]')?.textContent).toContain("Cancelado");
  });

  test("an order created on web never shows the review, marks or Cambios por mensajes", async () => {
    await mount({ order: order1042(), review: noReview() });
    expect(linkGated()).toBe(false);
    expect(container.textContent).not.toContain("Cambios por mensajes");
    expect(container.textContent).not.toContain("Revisar pedido");
    expect(container.textContent).not.toContain("Con duda");
  });

  test("the doubtful item shows its badge and reason in Productos", async () => {
    await mount();
    const row = container.querySelector<HTMLElement>(`#order-line-${deadpoolM}`) ?? [...container.querySelectorAll("li")].find((li) => li.textContent?.includes("Disfraz de Deadpool"));
    expect(row?.textContent).toContain("Con duda");
    expect(row?.textContent).toContain("Un mensaje cambió talla: de L a M");
  });
});

describe("the review dialog", () => {
  const open = async (over: Partial<Over> = {}) => { const mounted = await mount(over); await click(button("Copiar enlace")); await settle(); return mounted; };

  test("the review dialog shows doubtful changes, points, products and total in reading order", async () => {
    const withPoint = reviewJson({ points: [point()], status: { ...reviewJson().status, pointCount: 1 }, loaded: { ...reviewJson().loaded, points: [{ pendingId: point().pendingId, since: point().since }] } });
    await open({ review: withPoint, api: reviewServer({ review: vi.fn(() => json(withPoint)), order: vi.fn(() => json(whatsappOrder())) }) });
    const headings = [...dialog()!.querySelectorAll("h3")].map((heading) => heading.textContent);
    expect(headings).toEqual(["Cambios con duda", "Por resolver", "Productos"]);
    const text = dialog()!.textContent!;
    expect(text).toContain("Con duda");
    expect(text).toContain("Un mensaje cambió talla: de L a M");
    expect(text).toContain("El cliente escribió: “la quiero en M”");
    expect(text).toContain("Falta la variante: Polo básico ×2 — falta talla.");
    expect(text).toContain("Pregúntale al cliente o agrégalo en Productos, después de cerrar esta revisión.");
    expect(text).toContain("¿En qué talla quieres el Polo básico: S, M o L?");
    expect(dialog()!.querySelector("[aria-label='Copiar pregunta sobre Polo básico']")).not.toBeNull();
    expect(text).toContain("Traje de Príncipe Azul");
    expect(text).toMatch(/Total: S\/\s298\.00/);
    await click(dialog()!.querySelector("[aria-label='Copiar pregunta sobre Polo básico']")!);
    expect(writeText).toHaveBeenCalledWith("¿En qué talla quieres el Polo básico: S, M o L?");
    expect(dialog()!.textContent).toContain("Pregunta copiada");
  });

  test("a point Yoyos already asked about does not invite to ask, in the dialog and in the detail", async () => {
    const asked = reviewJson({ points: [point({ askedByYoyos: true })], status: { ...reviewJson().status, pointCount: 1 } });
    const offered = reviewJson({ points: [point()], status: asked.status });
    const howToAsk = "Pregúntale al cliente o agrégalo en Productos, después de cerrar esta revisión.";
    const howToAdd = "Agrégalo en Productos, después de cerrar esta revisión.";
    const serving = (review: OrderReviewResponse) => ({ review, api: reviewServer({ review: vi.fn(() => json(review)), order: vi.fn(() => json(whatsappOrder())) }) });

    await open(serving(asked));
    expect(dialog()!.textContent).toContain("Yoyos ya le preguntó");
    expect(dialog()!.textContent).toContain(howToAdd);
    expect(dialog()!.textContent).not.toContain("Pregúntale al cliente");
    unmount();

    const detail = { ...asked, status: { ...asked.status, openForMessages: false, entry: "detail" as const } };
    await mount(serving(detail));
    expect(container.textContent).toContain(howToAdd);
    expect(container.textContent).not.toContain("Pregúntale al cliente");
    await reload({ ...detail, points: offered.points });
    expect(container.textContent).toContain(howToAsk);
  });

  test("the point keeps only how to add the product in Portuguese too", () => {
    expect(resources.pt.translation.orderReview.point.howWebAsked).toBe("Adicione em Produtos, depois de fechar esta revisão.");
  });

  test("a line removed by a message shows that the discounts were removed, under its title", async () => {
    const removed = (reason: Parameters<typeof doubtfulChange>[0]) => doubtfulChange({ kind: "removed", after: null, ...reason });
    const change = removed({ decision: { kind: "doubtful", reason: { kind: "discounts_removed" } } });
    const other = removed({ id: "00000000-0000-4000-8000-0000000000c9", before: { ...doubtfulChange().before!, itemId: "00000000-0000-4000-8000-00000000000a", productName: "Gorra" },
      decision: { kind: "doubtful", reason: { kind: "removed", product: "Gorra" } } });
    const review = reviewJson({ doubtful: [{ change, quote: "ya no quiero ese" }, { change: other, quote: null }] });
    await mount({ review, api: reviewServer({ review: vi.fn(() => json(review)), order: vi.fn(() => json(whatsappOrder())) }) });
    await click(button("Copiar enlace"));
    const rows = [...dialog()!.querySelectorAll("li")].filter((row) => row.textContent!.includes("Quitado por un mensaje"));
    expect(rows.map((row) => row.querySelector('[data-testid="doubt-mark"]') !== null)).toEqual([true, false]);
    expect(rows[0]!.textContent).toContain("Se quitaron los descuentos porque cubrían todo el pedido.");
    expect(rows[0]!.textContent!.match(/ya no quiero ese/g)).toHaveLength(1);
    expect(rows[1]!.textContent).not.toContain("Un mensaje quitó");
  });

  test("the review dialog moves focus to its title and announces the mark with its item", async () => {
    await mount();
    await click(button("Copiar enlace"));
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Revisa el pedido #1042"));
    const item = dialog()!.querySelector<HTMLElement>(`[data-item="${itemDeadpool}"]`)!;
    expect(item.textContent).toContain("Disfraz de Deadpool");
    expect(item.textContent).toContain("Con duda");
    expect(item.textContent).toContain("Un mensaje cambió talla: de L a M");
    await click(button("Cerrar"));
    await gone();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe("order-link-copy"));
  });

  test("Deshacer mensaje is disabled while the dialog has corrections and enabled after Descartar correcciones", async () => {
    await open();
    const undo = () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.getAttribute("aria-label")?.startsWith("Deshacer mensaje de las 15:42"));
    expect(undo()?.getAttribute("aria-disabled")).toBeNull();
    await type(input(quantityLabel), "2");
    expect(undo()?.getAttribute("aria-disabled")).toBe("true");
    expect(dialog()!.textContent).toContain("Confirma o descarta tus correcciones antes de deshacer un mensaje.");
    await click(undo());
    expect(dialog()!.querySelector("[aria-label='Deshacer cambios']")).toBeNull();
    await click(button("Descartar correcciones"));
    expect(input(quantityLabel)?.value).toBe("1");
    expect(undo()?.getAttribute("aria-disabled")).toBeNull();
  });

  test("a shipped order's review is read-only with the lock text", async () => {
    const shipped = whatsappOrder({ deliveryStatus: "shipped", shippedAt: "2026-10-30T15:00:00.000Z", paymentStatus: "paid" });
    const detail = reviewJson({ status: { ...reviewJson().status, openForMessages: false, entry: "detail" } });
    const api = reviewServer({ review: vi.fn(() => json(detail)), order: vi.fn(() => json(shipped)) });
    await mount({ order: shipped, review: detail, api });
    await click(button("Revisar pedido"));
    await settle();
    const text = dialog()!.textContent!;
    expect(text).toContain("El pedido ya se envió; los productos ya no se pueden cambiar.");
    expect(input(quantityLabel)).toBeNull();
    expect([...dialog()!.querySelectorAll("button")].some((element) => element.textContent?.startsWith("Quitar"))).toBe(false);
    expect(text).not.toContain("Deshacer mensaje");
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ corrections: [] }));
  });

  const lockedOrder = () => whatsappOrder({ paymentStatus: "paid", taxSubmissionLock: { status: "issued" } });

  test("Deshacer on a message row of an order with a live sale document still acts: the sale document does not freeze the order", async () => {
    const review = reviewJson({ messageRows: [
      { messageId: messageOne, at: "2026-10-30T20:42:00.000Z", changes: [doubtfulChange()], undo: { kind: "available" }, pendings: noPendings },
    ] });
    const api = reviewServer();
    await mount({ order: lockedOrder(), review, api });
    const block = container.querySelector<HTMLElement>('[aria-labelledby="message-changes-title"]')!;
    expect(block.querySelectorAll("button[aria-label^='Deshacer mensaje de las']")).toHaveLength(1);
    expect(block.textContent).not.toMatch(/boleta|factura/);
  });

  test("the review of an order with a live sale document stays editable and says nothing of the sale document", async () => {
    const order = lockedOrder();
    const detail = reviewJson({ status: { ...reviewJson().status, openForMessages: true, entry: "detail" } });
    const api = reviewServer({ review: vi.fn(() => json(detail)), order: vi.fn(() => json(order)) });
    await mount({ order, review: detail, api });
    await click(button("Revisar pedido"));
    await settle();
    expect(dialog()!.textContent).not.toMatch(/boleta|factura/);
    expect(input(quantityLabel)).not.toBeNull();
  });

  test("a review confirmation without connection keeps corrections and takes no link", async () => {
    const api = reviewServer({ confirm: vi.fn(noAnswer) });
    await open({ api, retryDelaysMs: [0] });
    await type(input(quantityLabel), "2");
    await click(button("Confirmar revisión"));
    await vi.waitFor(() => expect(dialog()!.textContent).toContain("No se pudieron guardar los cambios. Revisa tu conexión e inténtalo de nuevo."));
    expect(api.confirm).toHaveBeenCalledTimes(2);
    const ids = api.confirm.mock.calls.map((call) => call[1].id);
    expect(ids[0]).toBe(ids[1]);
    expect(input(quantityLabel)?.value).toBe("2");
    expect(dialog()).not.toBeNull();
    expect(linkGated()).toBe(true);
    expect(api.linkAction).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
  });

  test("corrections go to core as the quantity or 0 for Quitar, and a quantity out of range blocks the confirmation", async () => {
    const api = reviewServer();
    await open({ api });
    await type(input(quantityLabel), "");
    await type(input(quantityLabel), "0");
    expect(dialog()!.textContent).toContain("Ingresa una cantidad de 1 a 9999.");
    await click(button("Confirmar revisión"));
    expect(api.confirm).not.toHaveBeenCalled();
    await type(input(quantityLabel), "3");
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ corrections: [{ itemId: itemDeadpool, quantity: 3 }] }));
  });

  test("a corrected line of a variant with tiers shows the resolved price and the total carries the estimate note", async () => {
    const pricing = { salePrice: pen(120), volumePrices: [{ minQuantity: 10, unitPrice: pen(100) }] };
    const api = reviewServer({ prices: vi.fn(() => json([{ variantId: deadpoolM, ...pricing }])) });
    await open({ api });
    expect(dialog()!.textContent).not.toContain("El total final se calcula al guardar");
    await type(input(quantityLabel), "10");
    await vi.waitFor(() => expect(dialog()!.textContent).toMatch(/S\/\s100\.00/));
    expect(api.prices).toHaveBeenCalledWith([deadpoolM]);
    expect(dialog()!.textContent).toMatch(/S\/\s1,?000\.00/);
    expect(dialog()!.textContent).toMatch(/Total: S\/\s1,?178\.00/);
    expect(dialog()!.textContent).toContain("El total final se calcula al guardar con los precios vigentes.");
  });

  test("a failed prices read keeps the stored prices and the confirmation still works", async () => {
    const api = reviewServer({ prices: vi.fn(noAnswer) });
    await open({ api });
    await type(input(quantityLabel), "10");
    expect(dialog()!.textContent).toMatch(/Total: S\/\s1,?378\.00/);
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalled();
  });

  test("after confirming, the stored total is named when it differs from the total shown", async () => {
    const pricing = { salePrice: pen(120), volumePrices: [{ minQuantity: 10, unitPrice: pen(100) }] };
    const api = reviewServer({ prices: vi.fn(() => json([{ variantId: deadpoolM, ...pricing }])), confirm: vi.fn(() => json(confirmed({ total: pen(1000) }))) });
    await open({ api });
    await type(input(quantityLabel), "10");
    await vi.waitFor(() => expect(dialog()!.textContent).toMatch(/Total: S\/\s1,?178\.00/));
    await click(button("Confirmar revisión"));
    await gone();
    expect(container.textContent).toMatch(/El total quedó en S\/\s1,?000\.00 con los precios vigentes\./);
  });

  test("after confirming, nothing is added when the stored total is the one shown", async () => {
    await open({});
    await click(button("Confirmar revisión"));
    await gone();
    expect(container.textContent).not.toContain("El total quedó en");
  });

  const discounted = () => whatsappOrder({ discounts: { order: { value: { kind: "amount", amount: pen(15) }, reason: null, givenBy: { userId: "seller", name: "Ana" }, amount: pen(15) }, lines: [], freeDelivery: null } });
  const refusedWith = (error: Extract<OrderReviewError, { code: "DISCOUNTS_COVER_PRODUCTS" | "FREE_DELIVERY_LOST" }>) => () => json(error, 409);

  test("a review refused for its discounts removes them only when confirmed again, showing the new total", async () => {
    const order = discounted();
    const confirm = reviewServer().confirm.mockImplementationOnce(refusedWith({ code: "DISCOUNTS_COVER_PRODUCTS", error: "covers" }));
    const api = reviewServer({ review: vi.fn(() => json(reviewJson())), order: vi.fn(() => json(order)), confirm });
    await open({ api, order });
    await click(button("Confirmar revisión"));
    expect(document.body.textContent).toContain("Los descuentos cubren todo el pedido");
    await click(button("Quitar descuentos"));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(dialog()!.textContent).toContain("Los descuentos dados a mano se quitarán al confirmar.");
    expect(dialog()!.textContent).toContain(`Total: S/ ${(order.total.amount + 15).toFixed(2)}`.replace("S/ ", "S/\u00a0"));
    await click(button("Confirmar revisión"));
    await gone();
    expect(confirm.mock.calls[0]![1]).not.toHaveProperty("removeDiscounts");
    expect(confirm.mock.calls[1]![1]).toMatchObject({ removeDiscounts: true, freeDeliveryLoss: "refuse" });
  });

  test("an order changed meanwhile drops the pending removal of discounts", async () => {
    const order = discounted();
    const confirm = reviewServer().confirm.mockImplementationOnce(refusedWith({ code: "DISCOUNTS_COVER_PRODUCTS", error: "covers" }))
      .mockImplementationOnce(() => json({ code: "ORDER_CHANGED", error: "changed" }, 409));
    const api = reviewServer({ review: vi.fn(() => json(reviewJson())), order: vi.fn(() => json(order)), confirm });
    await open({ api, order });
    await click(button("Confirmar revisión"));
    await click(button("Quitar descuentos"));
    await click(button("Confirmar revisión"));
    await settle();
    expect(dialog()!.textContent).not.toContain("Los descuentos dados a mano se quitarán al confirmar.");
    await click(button("Confirmar revisión"));
    await gone();
    expect(confirm.mock.calls[2]![1]).not.toHaveProperty("removeDiscounts");
  });

  test("a correction that loses the free delivery asks first and saves only when accepted", async () => {
    const confirm = reviewServer().confirm.mockImplementationOnce(refusedWith({ code: "FREE_DELIVERY_LOST", error: "lost", reason: "minimum", minimum: pen(400), products: pen(258), deliveryCharge: pen(10), total: pen(268) }));
    const api = reviewServer({ confirm });
    await open({ api });
    await click(button("Quitar Disfraz de Deadpool M"));
    await click(button("Confirmar revisión"));
    expect(document.body.textContent).toContain("Este pedido pierde la entrega gratis");
    await click(button("Guardar y cobrar entrega"));
    await gone();
    expect(confirm.mock.calls.map((call) => call[1].freeDeliveryLoss)).toEqual(["refuse", "accept"]);
  });

  test("Quitar sends 0 and cannot take the last item", async () => {
    const api = reviewServer();
    await open({ api });
    await click(button("Quitar Disfraz de Deadpool M"));
    expect(dialog()!.textContent).toContain("Se quitará al confirmar.");
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ corrections: [{ itemId: itemDeadpool, quantity: 0 }] }));
    unmount();
    const single = whatsappOrder({ items: [order1042().items[2]!], total: pen(120), itemsTotal: pen(120) });
    const one = reviewServer({ review: vi.fn(() => json(reviewJson())), order: vi.fn(() => json(single)) });
    await mount({ order: single, api: one });
    await click(button("Copiar enlace"));
    await settle();
    expect(button("Quitar Disfraz de Deadpool M")?.getAttribute("aria-disabled")).toBe("true");
    expect(dialog()!.textContent).toContain("El pedido necesita al menos un producto. Si ya no va, cancélalo.");
  });

  test("a confirmation answered REVIEW_OUTDATED reloads the review, keeps corrections on untouched items and focuses the alert", async () => {
    const outdated = { code: "REVIEW_OUTDATED", error: "outdated", affectedItemIds: [itemDeadpool], newPoints: 0 };
    const api = reviewServer({ confirm: vi.fn(() => json(outdated, 409)) });
    const two = reviewJson({ doubtful: [{ change: doubtfulChange(), quote: null }, { change: doubtfulChange({ id: "00000000-0000-4000-8000-0000000000c3", kind: "quantity_changed", before: sureChange().after, after: { ...sureChange().after!, itemId: itemTrajeL, quantity: 2 },
      decision: { kind: "doubtful", reason: { kind: "quantity_set", quantity: 2 } } }), quote: null }] });
    await open({ api, review: two });
    await type(input(quantityLabel), "2");
    await click(button("Confirmar revisión"));
    await vi.waitFor(() => expect(document.activeElement?.getAttribute("role")).toBe("alert"));
    expect(document.activeElement?.textContent).toBe("Llegó un mensaje mientras revisabas. Revisa lo marcado y confirma de nuevo.");
    expect(input(quantityLabel)?.value).toBe("1");
    expect(dialog()!.textContent).toContain("Cambió mientras revisabas");
    expect(api.order).toHaveBeenCalledTimes(2);
  });

  test("a confirmation after a sure message elsewhere says what changed and the confirmed total", async () => {
    const api = reviewServer({ confirm: vi.fn(() => json(confirmed({ changedMeanwhile: [sureChange()], total: pen(338) }))) });
    await open({ api });
    await click(button("Confirmar revisión"));
    await gone();
    expect(container.textContent).toMatch(/Mientras revisabas, un mensaje agregó Gorra trucker · Rojo · ×1\. Total: S\/\s338\.00\./);
  });

  test("a confirmation with changes that arrived meanwhile keeps the URL until the link is taken, then asks for the review again", async () => {
    const api = reviewServer({ confirm: vi.fn(() => json(confirmed({ changedMeanwhile: [sureChange()], total: pen(338) }))) });
    await mount({ api, afterChange: reviewJson() });
    await click(button("Copiar enlace"));
    await click(button("Confirmar revisión"));
    await gone();
    expect(linkGated()).toBe(false);
    await click(button("Copiar enlace"));
    expect(dialog()).toBeNull();
    expect(writeText).toHaveBeenCalledWith(url);
    expect(api.linkAction).toHaveBeenCalledWith("00000000-0000-4000-8000-000000001042", { version: 1, id: expect.any(String), action: "copy" });
    expect(linkGated()).toBe(true);
    await click(button("Copiar enlace"));
    expect(dialog()?.textContent).toContain("Revisa el pedido #1042");
  });

  test("Deshacer mensaje in the dialog is disabled while the confirmation is saving", async () => {
    let finish: () => void = () => undefined;
    const api = reviewServer({ confirm: vi.fn(() => new Promise<Response>((resolve) => { finish = () => resolve(json(confirmed())); })) });
    await open({ api });
    const undo = () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.getAttribute("aria-label")?.startsWith("Deshacer mensaje de las"));
    await click(button("Confirmar revisión"));
    expect(undo()?.getAttribute("aria-disabled")).toBe("true");
    await click(undo());
    expect(document.body.textContent).not.toContain("¿Deshacer lo que hizo este mensaje?");
    await act(async () => finish());
  });

  test("a refusal for a product no longer sold names the product when the message touched one line", async () => {
    const review = reviewJson({ messageRows: [{ messageId: messageTwo, at: "2026-10-29T20:42:00.000Z", changes: [sureChange()], undo: { kind: "refused", reason: "not_sold" }, pendings: noPendings }] });
    await mount({ review });
    expect(container.textContent).toContain("Gorra trucker · Rojo ya no se vende.");
  });

  test("a second seller's edit answers ORDER_CHANGED and reloads", async () => {
    const api = reviewServer({ confirm: vi.fn(() => json({ code: "ORDER_CHANGED", error: "changed" }, 409)) });
    await open({ api });
    await click(button("Confirmar revisión"));
    await vi.waitFor(() => expect(dialog()!.textContent).toContain("Este pedido cambió mientras lo revisabas. Revísalo de nuevo."));
    expect(api.order).toHaveBeenCalledTimes(2);
  });

  test("Cerrar with corrections asks before discarding them", async () => {
    await open();
    await type(input(quantityLabel), "2");
    await click(button("Cerrar"));
    expect(document.body.textContent).toContain("¿Descartar los cambios?");
    await click(button("Seguir revisando"));
    expect(input(quantityLabel)?.value).toBe("2");
    await click(button("Cerrar"));
    await click(buttons().filter((element) => element.textContent === "Descartar cambios").at(-1));
    await gone();
  });

  test("a failed load keeps the link untaken and offers Reintentar", async () => {
    const api = reviewServer({ order: vi.fn(noAnswer) });
    await open({ api });
    expect(dialog()!.textContent).toContain("No pudimos cargar el pedido. Revisa tu conexión.");
    expect(button("Reintentar")).toBeDefined();
    expect(linkGated()).toBe(true);
  });

  const rows = (count: number) => reviewJson({ moreRows: count, messageRows: [{ messageId: messageOne, at: "2026-10-30T20:42:00.000Z", changes: [doubtfulChange()], undo: { kind: "available" }, pendings: noPendings }] });

  test("opening an order does not read its review, and opening the dialog reads it once", async () => {
    const { api } = await mount();
    expect(api.order).not.toHaveBeenCalled();
    expect(api.review).not.toHaveBeenCalled();
    await click(button("Copiar enlace"));
    await settle();
    expect(api.order).toHaveBeenCalledTimes(1);
  });

  test("the review marks follow the page when it reloads after a confirmation or an undo", async () => {
    await mount({ review: reviewJson({ messageRows: [] }) });
    const block = () => container.querySelector('[aria-labelledby="message-changes-title"]');
    expect(block()).toBeNull();
    await reload(rows(0));
    await settle();
    expect(block()).not.toBeNull();
    await reload(reviewJson({ doubtful: [], messageRows: [] }));
    await settle();
    expect(block()).toBeNull();
  });

  test("the review dialog keeps the corrections when the page reloads under it", async () => {
    const { api } = await mount();
    await click(button("Copiar enlace"));
    await settle();
    await type(input(quantityLabel), "2");
    await reload(reviewJson({ doubtful: [] }));
    await settle();
    expect(input(quantityLabel)?.value).toBe("2");
    expect(api.order).toHaveBeenCalledTimes(1);
  });

  test("the review dialog finishes the read it has in flight when the page reloads under it", async () => {
    let answer: () => void = () => {};
    const api = reviewServer({ review: vi.fn(() => json(reviewJson({ points: [point()] }))), order: vi.fn(() => new Promise<Response>((resolve) => { answer = () => resolve(json(whatsappOrder())); })) });
    await mount({ api });
    await click(button("Copiar enlace"));
    await reload(reviewJson({ doubtful: [] }));
    await settle();
    expect(dialog()!.textContent).not.toContain("Por resolver");
    await act(async () => answer());
    await settle();
    expect(dialog()!.textContent).toContain("Por resolver");
  });
});

describe("the requests of the review", () => {
  const forbidden = () => json({ code: "PERMISSION_DENIED", error: "no" }, 403);
  const reviewed = () => reviewJson({ doubtful: [], status: { ...reviewJson().status, toReview: false, doubtfulCount: 0 } });
  const open = async (over: Partial<Over> = {}) => { const mounted = await mount(over); await click(button("Copiar enlace")); return mounted; };
  const undoFromThePage = async () => { await click(button("Deshacer mensaje de las")); await click(button("Deshacer cambios")); };

  test.each([
    ["the dialog read", async () => { await open({ api: reviewServer({ order: vi.fn(forbidden) }) }); }],
    ["a confirmation", async () => { await open({ api: reviewServer({ confirm: vi.fn(forbidden) }) }); await click(button("Confirmar revisión")); }],
    ["an undo", async () => { await mount({ api: reviewServer({ undo: vi.fn(forbidden) }) }); await undoFromThePage(); }],
    ["the trace of the link", async () => { await open({ review: reviewed(), api: reviewServer({ linkAction: vi.fn(forbidden) }) }); }],
    ["the prices read", async () => { await open({ api: reviewServer({ prices: vi.fn(forbidden) }) }); await type(input(quantityLabel), "2"); await settle(); }],
  ])("a refusal of access to %s leaves the screen", async (_, act) => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign, href: "https://app.test/es-PE/orders/1042", pathname: "/es-PE/orders/1042" });
    await act();
    expect(assign).toHaveBeenCalledExactlyOnceWith("https://app.test/es-PE/orders/1042?denied=role");
  });

  test("a confirmation without an answer repeats with the same id and ends confirmed once", async () => {
    const api = reviewServer();
    api.confirm.mockImplementationOnce(noAnswer);
    const { onChanged } = await open({ api, retryDelaysMs: [0] });
    await click(button("Confirmar revisión"));
    await gone();
    expect(api.confirm).toHaveBeenCalledTimes(2);
    expect(api.confirm.mock.calls[1]![1]).toEqual(api.confirm.mock.calls[0]![1]);
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  test("an undo without an answer repeats for the same message", async () => {
    const api = reviewServer();
    api.undo.mockImplementationOnce(noAnswer);
    await mount({ api, retryDelaysMs: [0] });
    await undoFromThePage();
    await gone();
    expect(api.undo.mock.calls.map((call) => call[1])).toEqual([messageOne, messageOne]);
    expect(container.textContent).toContain("Cambios deshechos.");
  });

  test("a refused undo is not repeated and reloads the order", async () => {
    const api = reviewServer({ undo: vi.fn(() => json({ code: "UNDO_REFUSED", error: "no", reason: "later_change" }, 409)) });
    const { onChanged } = await mount({ api, retryDelaysMs: [0] });
    await undoFromThePage();
    await gone();
    expect(api.undo).toHaveBeenCalledTimes(1);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toContain("Cambios deshechos.");
  });

  test("the trace of the link repeats once with the same id and never shows an error", async () => {
    const api = reviewServer({ linkAction: vi.fn(noAnswer) });
    await open({ review: reviewed(), api });
    await settle();
    expect(api.linkAction).toHaveBeenCalledTimes(2);
    expect(api.linkAction.mock.calls[1]![1]).toEqual(api.linkAction.mock.calls[0]![1]);
    expect(container.textContent).toContain("Enlace copiado");
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });

  test("a failed price read lets the variant be asked again", async () => {
    const api = reviewServer({ prices: vi.fn(() => json([{ variantId: deadpoolM, salePrice: pen(120), volumePrices: [{ minQuantity: 10, unitPrice: pen(100) }] }])) });
    api.prices.mockImplementationOnce(noAnswer);
    await open({ api });
    await type(input(quantityLabel), "10");
    await settle();
    expect(dialog()!.textContent).toMatch(/Total: S\/\s1,?378\.00/);
    await type(input(quantityLabel), "11");
    await vi.waitFor(() => expect(dialog()!.textContent).toMatch(/Total: S\/\s1,?278\.00/));
    expect(api.prices).toHaveBeenCalledTimes(2);
  });
});
