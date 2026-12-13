// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { PaymentDecisionForm } from "@core/src/features/orders/presentation/payment-decision-form";
import { emptyPaymentMethods, type PaymentChoiceFields, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

const order = { stockDeducted: false, balanceDue: { amount: 268, currency: "PEN" as const }, total: { amount: 418, currency: "PEN" as const } };

async function submitWith(initialChoice?: PaymentChoiceFields, methods: PaymentMethodsState = emptyPaymentMethods) {
  const submit = vi.fn();
  const fetcher = { state: "idle", submit } as never;
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}>
    <PaymentDecisionForm kind="register" paymentId="p-1" order={order} heading={false} fetcher={fetcher} onSubmit={() => undefined} onCancel={() => undefined} methods={methods} initialChoice={initialChoice} /></I18nextProvider>));
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  return submit.mock.calls[0]![0] as FormData;
}

test("opens with the first wallet when no method is preset", async () => {
  const body = await submitWith();
  expect([body.get("method"), body.get("walletProvider")]).toEqual(["digital_wallet", "yape"]);
});

test("opens with the preset wallet and keeps the balance prefilled", async () => {
  const body = await submitWith({ method: "digital_wallet", walletProvider: "plin" });
  expect([body.get("method"), body.get("walletProvider"), body.get("amount")]).toEqual(["digital_wallet", "plin", "268.00"]);
});

test("opens with a preset bank transfer and no wallet provider", async () => {
  const body = await submitWith({ method: "bank_transfer" });
  expect([body.get("method"), body.get("walletProvider")]).toEqual(["bank_transfer", null]);
});

const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const typeAmount = (value: string) => act(() => {
  const input = container.querySelector<HTMLInputElement>("input[name=amount]")!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
async function mountForm(kind: "approve" | "register", balance: number) {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const reportOrder = { ...order, balanceDue: { amount: balance, currency: "PEN" as const }, total: { amount: 60, currency: "PEN" as const } };
  await act(async () => root!.render(<I18nextProvider i18n={i18n}>
    <PaymentDecisionForm kind={kind} paymentId="p-1" order={reportOrder} heading={false} fetcher={{ state: "idle", submit: vi.fn() } as never} onSubmit={() => undefined} onCancel={() => undefined} methods={{ kind: "ready", methods: [{ id: "00000000-0000-4000-8000-000000000001", version: 1, kind: "bank_transfer", name: "BCP", visibleToBuyers: true, bank: "BCP", holder: "Ana", accountNumber: "123", cci: null, image: null }] }} /></I18nextProvider>));
}
const submitButton = () => container.querySelector<HTMLButtonElement>("button[type=submit]")!;

test("approving a report above the balance shows the balance and disables approving", async () => {
  await mountForm("approve", 60);
  expect(submitButton().disabled).toBe(false);
  typeAmount("999");
  expect(plain(container.textContent)).toContain("Supera el saldo pendiente de S/ 60.00");
  expect(submitButton().disabled).toBe(true);
});

test("a report on a paid order cannot be approved, says to reject a repeated receipt, and can still be rejected", async () => {
  await mountForm("approve", 0);
  expect(container.textContent).toContain("Este pedido ya está pagado. Si el comprobante repite un pago que ya registraste, recházalo: el motivo que escribas lo verá el comprador.");
  expect(submitButton().disabled).toBe(true);
  expect(container.querySelector("input[name=amount]")).toBeNull();
  act(() => root!.unmount());
  container.remove();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}>
    <PaymentDecisionForm kind="reject" paymentId="p-1" order={{ ...order, balanceDue: { amount: 0, currency: "PEN" as const } }} heading={false} fetcher={{ state: "idle", submit: vi.fn() } as never} onSubmit={() => undefined} onCancel={() => undefined} methods={emptyPaymentMethods} /></I18nextProvider>));
  expect(submitButton().disabled).toBe(false);
});

const image = { id: "00000000-0000-4000-8000-0000000000f1", url: "https://cdn.example/qr.png" };
const wallet = (n: number, name: string, visibleToBuyers = true) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, version: 1, kind: "digital_wallet" as const, name, visibleToBuyers, provider: "Yape", walletProvider: "yape" as const, holder: "Rosa", image });
const transfer = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, version: 1, kind: "bank_transfer" as const, name, visibleToBuyers: true, bank: "BCP", holder: "Ana", accountNumber: "123", cci: null, image: null });
const cash = (n: number, name: string) => ({ id: `00000000-0000-4000-8000-00000000000${n}`, version: 1, kind: "cash" as const, name });

async function mountApproval(methods: PaymentMethodsState, extra: { noticeProvider?: "yape" | "plin" | null; kind?: "approve" | "register" } = {}) {
  const submit = vi.fn();
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}>
    <PaymentDecisionForm kind={extra.kind ?? "approve"} paymentId="p-1" order={order} heading={false} fetcher={{ state: "idle", submit } as never} onSubmit={() => undefined} onCancel={() => undefined} methods={methods} noticeProvider={extra.noticeProvider ?? null} /></I18nextProvider>));
  return submit;
}
const sentBody = (submit: ReturnType<typeof vi.fn>) => submit.mock.calls[0]![0] as FormData;
const trigger = () => container.querySelector<HTMLButtonElement>("[data-slot=select]");

test("disables saving a payment while the method list loads", async () => {
  await mountApproval({ kind: "loading" }, { kind: "register" });
  expect(submitButton().disabled).toBe(true);
  expect(trigger()!.disabled).toBe(true);
  expect(container.textContent).toContain("Cargando medios de cobro…");
});

test("blocks saving a payment and never shows the catalog when the method list cannot be read", async () => {
  const retry = vi.fn();
  await mountApproval({ kind: "unavailable", retry }, { kind: "register" });
  expect(submitButton().disabled).toBe(true);
  expect(container.textContent).toContain("No se pudieron cargar tus medios de cobro.");
  expect(container.textContent).not.toMatch(/Yape|Plin|Transferencia bancaria/);
  expect(container.querySelector("[data-slot=select]")).toBeNull();
  act(() => [...container.querySelectorAll("button")].find(button => button.textContent === "Reintentar")!.click());
  expect(retry).toHaveBeenCalledOnce();
});

test("presets the single wallet of the notice provider in the web approval form", async () => {
  const methods: PaymentMethodsState = { kind: "ready", methods: [transfer(1, "BCP"), wallet(2, "Yape Rosa", false), cash(3, "Efectivo")] };
  const submit = await mountApproval(methods, { noticeProvider: "yape" });
  expect(trigger()!.textContent).toContain("Yape Rosa");
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(sentBody(submit).get("paymentMethodId")).toBe("00000000-0000-4000-8000-000000000002");
  expect(sentBody(submit).get("method")).toBeNull();
});

test("falls back to the first visible wallet or transfer when two wallets match the notice provider or there is no notice", async () => {
  const methods: PaymentMethodsState = { kind: "ready", methods: [cash(1, "Efectivo"), transfer(2, "BCP"), wallet(3, "Yape Rosa"), wallet(4, "Yape Carla")] };
  const submit = await mountApproval(methods, { noticeProvider: "yape" });
  expect(trigger()!.textContent).toContain("BCP");
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(sentBody(submit).get("paymentMethodId")).toBe("00000000-0000-4000-8000-000000000002");
});

test("keeps Confirmar pago disabled with Elige el medio de pago when the web approval form has no preset", async () => {
  await mountApproval({ kind: "ready", methods: [cash(1, "Efectivo")] });
  expect(submitButton().disabled).toBe(true);
  expect(container.textContent).toContain("Elige el medio de pago.");
  expect(trigger()!.textContent).not.toContain("Efectivo");
});

test("a register form opens with the first method of the list and sends its id", async () => {
  const submit = await mountApproval({ kind: "ready", methods: [cash(1, "Efectivo"), wallet(2, "Yape Rosa")] }, { kind: "register" });
  await act(async () => container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(sentBody(submit).get("paymentMethodId")).toBe("00000000-0000-4000-8000-000000000001");
});

async function rerender(kind: "approve" | "register", methods: PaymentMethodsState) {
  await act(async () => root!.render(<I18nextProvider i18n={i18n}>
    <PaymentDecisionForm kind={kind} paymentId="p-1" order={order} heading={false} fetcher={{ state: "idle", submit: vi.fn() } as never} onSubmit={() => undefined} onCancel={() => undefined} methods={methods} noticeProvider={null} /></I18nextProvider>));
}

test("the preset applies when the list arrives after the seller typed the amount", async () => {
  await mountApproval({ kind: "loading" });
  typeAmount("100");
  await rerender("approve", { kind: "ready", methods: [transfer(1, "BCP")] });
  expect(trigger()!.textContent).toContain("BCP");
  expect(submitButton().disabled).toBe(false);
  act(() => root!.unmount());
  container.remove();
  await mountApproval({ kind: "unavailable", retry: vi.fn() }, { kind: "register" });
  await rerender("register", { kind: "ready", methods: [cash(1, "Efectivo")] });
  expect(trigger()!.textContent).toContain("Efectivo");
  expect(submitButton().disabled).toBe(false);
});

test("typing the amount after picking another method keeps the picked method", async () => {
  await mountApproval({ kind: "ready", methods: [cash(1, "Efectivo"), wallet(2, "Yape Rosa")] }, { kind: "register" });
  await act(async () => trigger()!.click());
  await act(async () => [...document.body.querySelectorAll<HTMLElement>("[role=option]")].find(option => option.textContent === "Yape Rosa")!.click());
  expect(trigger()!.textContent).toContain("Yape Rosa");
  typeAmount("50");
  expect(trigger()!.textContent).toContain("Yape Rosa");
});
