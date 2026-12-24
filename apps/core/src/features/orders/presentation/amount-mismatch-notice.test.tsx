// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { withQueries } from "@core/tests/render-with-queries";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { OrderPaymentsPanel, type PaymentsPanelProps } from "@core/src/features/orders/presentation/order-payments-panel";
import { PaymentDialog } from "@core/src/features/orders/presentation/receipt-dialog";
import { emptyPaymentMethods } from "@core/src/features/orders/presentation/payment-methods-state";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement;
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
beforeEach(() => { vi.stubGlobal("ResizeObserver", ResizeObserverStub); vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T16:00:00.000Z") }); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

async function i18nFor(lng: "es" | "pt") {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng, resources, interpolation: { escapeValue: false } });
  return i18n;
}
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const format = { amount: (value: { amount: number }) => `S/ ${value.amount.toFixed(2)}`, date: (iso: string) => iso.slice(0, 10) };
const orderId = "11111111-1111-4111-8111-111111111111";
const reportId = "22222222-2222-4222-8222-222222222222";
const mismatch = (overrides: Record<string, unknown> = {}) => ({ provider: "yape", amount: money(20), code: null, occurredAt: "2026-12-07T15:42:00.000Z", ...overrides });
const report = (amountMismatch: unknown) => ({ id: reportId, status: "reported", amount: null, method: null, data: { reportedAt: "2026-12-07T15:43:00.000Z", amountMismatch } });
const decided = (status: "confirmed" | "rejected") => status === "rejected"
  ? { id: reportId, status, amount: null, method: null, data: { rejectedAt: "2026-12-07T15:50:00.000Z", reason: null, report: { receiptImageId: "55555555-5555-4555-8555-555555555555", reportedAt: "2026-12-07T15:43:00.000Z" } } }
  : { id: reportId, status, amount: money(20), method: "digital_wallet", walletProvider: "yape", data: { confirmedAt: "2026-12-07T15:50:00.000Z", confirmedBy: { kind: "seller", userId: "u-1" }, walletPayment: null,
    evidence: { kind: "buyer_report", report: { receiptImageId: "55555555-5555-4555-8555-555555555555", reportedAt: "2026-12-07T15:43:00.000Z" } } } };
const order = (total: number, payment: unknown) => ({ id: orderId, number: 1003, cancelled: false, stockDeducted: false, total: money(total), paidAmount: money(0), balanceDue: money(total),
  overpaidAmount: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), payments: [payment] }) as unknown as OrderAggregateResponse;
const props = (current: OrderAggregateResponse) => ({ mode: "saved", order: current, receiptUrls: {}, manualPaymentId: "new-payment", voidResult: undefined, unsavedChanges: false, hasProducts: true, estimated: false,
  totals: { subtotal: current.total, delivery: current.deliveryCharge, total: current.total, excess: current.overpaidAmount, units: 1 },
  format, paymentMethods: emptyPaymentMethods, paymentSettingsHref: "/es-PE/settings/payments" }) as unknown as PaymentsPanelProps;
const candidate = { id: "33333333-3333-4333-8333-333333333333", provider: "yape", amount: money(25), senderName: "Lucía Quispe", code: null, occurredAt: "2026-12-07T15:40:00.000Z" };
const stubCandidates = (candidates: unknown[] = []) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ candidates }), { status: 200, headers: { "Content-Type": "application/json" } })));

async function render(lng: "es" | "pt", node: React.ReactNode) {
  const i18n = await i18nFor(lng);
  const Stub = createRoutesStub([{ path: "*", Component: () => node }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>)));
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
const panel = (current: OrderAggregateResponse, lng: "es" | "pt" = "es") => render(lng, <OrderPaymentsPanel {...props(current)} />);
const dialog = (current: OrderAggregateResponse, kind: "receipt" | "approve" | "reject" = "receipt", lng: "es" | "pt" = "es") => render(lng, <PaymentDialog kind={kind} paymentId={reportId}
  payment={current.payments[0]!} order={current} receiptUrl={null} format={format} onClose={() => undefined} onDone={() => undefined} onSubmitted={() => undefined} onUncertain={() => undefined}
  onCloseAutoFocus={() => undefined} methods={emptyPaymentMethods} />);
const notices = () => [...document.body.querySelectorAll("[data-testid=amount-mismatch-notice]")];
const dialogButton = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(button => button.textContent === text)!;
const amountInput = () => document.body.querySelector<HTMLInputElement>("[role=dialog] input[name=amount]")!;

test("the report row shows the notice under the pending line with the received amount and time", async () => {
  stubCandidates();
  await panel(order(25, report(mismatch())));
  const row = document.getElementById(`payment-row-${reportId}`)!;
  expect(row.querySelector("[data-testid=amount-mismatch-notice]")?.textContent).toBe("El nombre coincide, pero el monto noRecibiste S/ 20.00 por Yape · hoy 10:42. El pedido es de S/ 25.00.");
  const text = row.textContent!;
  expect(text.indexOf("Pago reportado")).toBeLessThan(text.indexOf("El nombre coincide"));
});

test("the notice shows the code only when the read payment had one", async () => {
  stubCandidates();
  await panel(order(25, report(mismatch({ code: "482" }))));
  expect(notices()[0]?.querySelector("p span[aria-hidden=true]")?.textContent).toBe("Recibiste S/ 20.00 por Yape · Cód. 482 · hoy 10:42. El pedido es de S/ 25.00.");
  expect(notices()[0]?.querySelector(".sr-only")?.textContent).toBe("Recibiste S/ 20.00 por Yape, código 482 · hoy 10:42. El pedido es de S/ 25.00.");
  act(() => root?.unmount());
  container.remove();
  await panel(order(25, report(mismatch())));
  expect(notices()[0]?.textContent).not.toContain("Cód.");
  expect(notices()[0]?.textContent).not.toContain("código");
});

test("the notice shows the order's current total after an edit and hides when it equals the received amount", async () => {
  stubCandidates();
  await panel(order(30, report(mismatch())));
  expect(notices()[0]?.textContent).toContain("El pedido es de S/ 30.00.");
  act(() => root?.unmount());
  container.remove();
  await panel(order(20, report(mismatch())));
  expect(notices()).toHaveLength(0);
  const approve = [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Aprobar")!;
  await act(async () => approve.click());
  expect(amountInput().value).toBe("20.00");
});

test("the notice shows the date instead of hoy on a later day", async () => {
  stubCandidates();
  await panel(order(25, report(mismatch({ occurredAt: "2026-12-06T15:42:00.000Z" }))));
  expect(notices()[0]?.textContent).toContain("por Yape · 2026-12-06.");
  expect(notices()[0]?.textContent).not.toContain("hoy");
});

test("the receipt dialog shows the notice above Rechazar and Aprobar", async () => {
  await dialog(order(25, report(mismatch())));
  const dialogNode = document.body.querySelector("[role=dialog]")!;
  expect(notices()).toHaveLength(1);
  expect(notices()[0]!.compareDocumentPosition(dialogButton("Rechazar")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(notices()[0]!.compareDocumentPosition(dialogButton("Aprobar")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(dialogNode.contains(notices()[0]!)).toBe(true);
});

test("Aprobar opens with the received amount when below the balance and the balance otherwise", async () => {
  await dialog(order(25, report(mismatch())));
  await act(async () => dialogButton("Aprobar").click());
  expect(amountInput().value).toBe("20.00");
  act(() => root?.unmount());
  container.remove();
  await dialog(order(25, report(mismatch({ amount: money(30) }))), "approve");
  expect(amountInput().value).toBe("25.00");
});

test("the notice goes before the received-payments hints", async () => {
  stubCandidates([candidate]);
  await panel(order(25, report(mismatch())));
  const row = document.getElementById(`payment-row-${reportId}`)!;
  expect(row.querySelector("[data-testid=wallet-candidate]")).not.toBeNull();
  expect(notices()[0]!.compareDocumentPosition(row.querySelector("[data-testid=wallet-candidate]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("approved and rejected reports show no notice", async () => {
  stubCandidates();
  await panel(order(25, decided("confirmed")));
  expect(notices()).toHaveLength(0);
  act(() => root?.unmount());
  container.remove();
  await panel(order(25, decided("rejected")));
  expect(notices()).toHaveLength(0);
});

test("shows the notice in pt-BR", async () => {
  stubCandidates();
  await panel(order(25, report(mismatch())), "pt");
  expect(notices()[0]?.textContent).toBe("O nome confere, mas o valor nãoVocê recebeu S/ 20.00 por Yape · hoje 10:42. O pedido é de S/ 25.00.");
});
