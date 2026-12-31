// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { PaymentDialog } from "@core/src/features/orders/presentation/receipt-dialog";
import { emptyPaymentMethods } from "@core/src/features/orders/presentation/payment-methods-state";

// jsdom lacks what the radios and checkboxes measure themselves with.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const order = { number: 1042, cancelled: false, stockDeducted: false, total: money(418), balanceDue: money(268) } as never;
const reported = { id: "p-2", status: "reported", amount: null, method: null, data: { reportedAt: "2026-10-30T10:00:00.000Z", amountMismatch: null } } as never;
const format = { amount: (value: { amount: number }) => `S/ ${value.amount.toFixed(2)}`, date: (iso: string) => iso.slice(0, 10) };

async function mount(extra: { payment?: never; initialChoice?: { method: "digital_wallet"; walletProvider: "plin" }; approveBlockedNote?: string } = {}) {
  const noop = () => undefined;
  const Stub = createRoutesStub([{ path: "*", Component: () => <PaymentDialog kind="receipt" paymentId="p-2" payment={reported} order={order} receiptUrl={null} format={format}
    onClose={noop} onDone={noop} onSubmitted={noop} onUncertain={noop} onCloseAutoFocus={noop} methods={emptyPaymentMethods} {...extra} /> }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>));
}
const approve = () => [...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(button => button.textContent === "Aprobar")!;

test("offers Aprobar as always when no note blocks it", async () => {
  await mount();
  expect(approve().getAttribute("aria-disabled")).toBeNull();
  act(() => approve().click());
  expect(document.body.querySelector("[role=dialog] input[name=amount]")).not.toBeNull();
});

test("blocks Aprobar with its note and keeps Rechazar available", async () => {
  await mount({ approveBlockedNote: "Guarda o descarta los cambios primero." });
  expect(approve().getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(approve().getAttribute("aria-describedby")!)?.textContent).toBe("Guarda o descarta los cambios primero.");
  act(() => approve().click());
  expect(document.body.querySelector("[role=dialog] input[name=amount]")).toBeNull();
  const reject = [...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(button => button.textContent === "Rechazar")!;
  expect(reject.getAttribute("aria-disabled")).toBeNull();
});

const receiptAfterAddition = (extra: Record<string, unknown> = {}) => ({ id: "p-2", status: "reported", amount: null, method: null,
  data: { reportedAt: "2026-10-30T10:00:00.000Z", amountMismatch: null, productsAddedAfterReport: true, ...extra } }) as never;
const amountField = () => document.body.querySelector<HTMLInputElement>("[role=dialog] input[name=amount]")!;
const submit = () => document.body.querySelector<HTMLButtonElement>("[role=dialog] button[type=submit]")!;
const explanation = "Se agregaron productos desde el chat después de este comprobante. Escribe el monto que llegó.";
async function openApproval(payment: never) {
  await mount({ payment });
  act(() => approve().click());
}

test("the approval opens empty with its explanation after a chat addition", async () => {
  await openApproval(receiptAfterAddition());
  expect([amountField().value, submit().disabled]).toEqual(["", true]);
  expect(document.getElementById(amountField().getAttribute("aria-describedby")!)?.textContent).toBe(explanation);
  expect(document.body.querySelector("[role=dialog] [role=alert]")).toBeNull();
});

test("the approval opens with the received amount even after a chat addition", async () => {
  await openApproval(receiptAfterAddition({ amountMismatch: { provider: "yape", amount: money(95), code: null, occurredAt: "2026-10-30T10:00:00.000Z" } }));
  expect(amountField().value).toBe("95.00");
  expect(document.body.textContent).not.toContain(explanation);
});

test("the approval opens with the balance without additions", async () => {
  await openApproval(reported);
  expect(amountField().value).toBe("268.00");
  expect(document.body.textContent).not.toContain(explanation);
});
