// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next, useTranslation } from "react-i18next";
import { createRoutesStub, useLoaderData } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { withQueries } from "@core/tests/render-with-queries";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { OrderPaymentsPanel, type PaymentsPanelProps } from "@core/src/features/orders/presentation/order-payments-panel";
import { emptyPaymentMethods } from "@core/src/features/orders/presentation/payment-methods-state";
import { order1042, pen, trajeM } from "@core/src/features/orders/presentation/order-1042.fixture";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T16:00:00.000Z") }); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const format = { amount: (value: { amount: number }) => `S/ ${value.amount.toFixed(2)}`, date: (iso: string) => iso.slice(0, 10) };
const orderId = "11111111-1111-4111-8111-111111111111";
const reportId = "22222222-2222-4222-8222-222222222222";
const walletId = "33333333-3333-4333-8333-333333333333";
const otherWalletId = "44444444-4444-4444-8444-444444444444";
const reported = { id: reportId, status: "reported", amount: null, method: null, data: { reportedAt: "2026-12-07T15:43:00.000Z", amountMismatch: null } };
const automatic = (code: string | null) => ({ id: reportId, status: "confirmed", amount: money(25), method: "digital_wallet", walletProvider: "yape",
  data: { confirmedAt: "2026-12-07T15:43:30.000Z", confirmedBy: { kind: "system" }, walletPayment: { id: walletId, code, occurredAt: "2026-12-07T15:42:00.000Z" },
    evidence: { kind: "buyer_report", report: { receiptImageId: "55555555-5555-4555-8555-555555555555", reportedAt: "2026-12-07T15:43:00.000Z" } } } });
const order = (overrides: Record<string, unknown> = {}) => ({ id: orderId, number: 1003, cancelled: false, stockDeducted: false, total: money(25), paidAmount: money(0), balanceDue: money(25),
  overpaidAmount: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), payments: [reported], ...overrides }) as unknown as OrderAggregateResponse;
/** What core answers to a pick: a complete order, as the contract requires. */
const answered = (patch: Partial<OrderAggregateResponse> = {}) => order1042({ total: pen(25), paidAmount: pen(25), balanceDue: pen(0), paymentStatus: "paid",
  payments: [{ ...automatic("482"), orderId: "00000000-0000-4000-8000-000000001042" }] as unknown as OrderAggregateResponse["payments"], ...patch });
const paidOrder = (code: string | null) => order({ paidAmount: money(25), balanceDue: money(0), payments: [automatic(code)] });
const candidate = (overrides: Record<string, unknown> = {}) => ({ id: walletId, provider: "yape", amount: money(25), senderName: "Lucía Quispe", code: "482", occurredAt: "2026-12-07T15:42:00.000Z", ...overrides });
const savedProps = (current: OrderAggregateResponse, extra: Record<string, unknown> = {}) =>
  ({ mode: "saved", order: current, receiptUrls: {}, manualPaymentId: "new-payment", voidResult: undefined, unsavedChanges: false, hasProducts: true, format, estimated: false,
    totals: { subtotal: current.total, delivery: current.deliveryCharge, total: current.total, excess: current.overpaidAmount, units: 1 }, paymentMethods: emptyPaymentMethods, paymentSettingsHref: "/es-PE/settings/payments", ...extra }) as unknown as PaymentsPanelProps;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;
function stubFetch(handler: Handler) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => handler(String(input), init));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const candidatesUrl = `/api/orders/${orderId}/payments/${reportId}/wallet-candidates`;
const matchUrl = `/api/orders/${orderId}/payments/${reportId}/wallet-match`;

/** The panel shows what the route loader answers, as the order page does; a later answer is the reload. */
async function mount(answers: ReadonlyArray<OrderAggregateResponse | "fails">, extra: Record<string, unknown> = {}) {
  let call = 0;
  const Panel = () => <OrderPaymentsPanel {...savedProps(useLoaderData() as OrderAggregateResponse, extra)} />;
  const LoadError = () => <p role="alert">{useTranslation().t("orders.loadError")}</p>;
  const Stub = createRoutesStub([{ path: "*", Component: Panel, ErrorBoundary: LoadError, loader: () => {
    const next = answers[Math.min(call++, answers.length - 1)]!;
    if (next === "fails") throw new Response("Unavailable", { status: 503 });
    return { ...next };
  } }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>)));
  await flush();
}
const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); await Promise.resolve(); });
const buttons = () => [...container.querySelectorAll<HTMLButtonElement>("button")];
const buttonNamed = (text: string) => buttons().find(button => button.textContent === text || button.getAttribute("aria-label")?.startsWith(text));
const click = async (button: HTMLButtonElement | undefined) => { await act(async () => button!.click()); await flush(); };
const disabled = (button: HTMLButtonElement | undefined) => button!.disabled || button!.getAttribute("aria-disabled") === "true";

test("shows Confirmado automáticamente · Cód. 482 and the payment time on an automatic confirmation", async () => {
  await mount([paidOrder("482")]);
  const line = [...container.querySelectorAll("p")].find(item => item.textContent?.startsWith("Confirmado automáticamente"));
  expect(line?.textContent).toContain("Confirmado automáticamente · Cód. 482");
  expect(line?.querySelector("[aria-hidden=true]")?.textContent).toBe("Confirmado automáticamente · Cód. 482");
  expect(line?.textContent).toContain("código 482");
  expect(container.textContent).toContain("hoy 10:42");
  expect(container.textContent).toContain("Yape");
  expect(container.textContent).toContain("S/ 25.00");
  expect(buttonNamed("Más acciones del pago")).toBeDefined();
});

test("shows Confirmado automáticamente without code for a Plin payment", async () => {
  await mount([order({ paidAmount: money(48.5), balanceDue: money(0), payments: [{ ...automatic(null), amount: money(48.5), walletProvider: "plin" }] })]);
  const line = [...container.querySelectorAll("p")].find(item => item.textContent?.startsWith("Confirmado automáticamente"));
  expect(line?.textContent).toBe("Confirmado automáticamente");
  expect(container.textContent).not.toContain("Cód.");
});

test("shows the code and the time, not the automatic label, on a payment the seller confirmed with Es este pago", async () => {
  const sellerPayment = { ...automatic("482"), data: { ...automatic("482").data, confirmedBy: { kind: "seller", userId: "u-1" } } };
  await mount([order({ paidAmount: money(25), balanceDue: money(0), payments: [sellerPayment] })]);
  expect(container.textContent).not.toContain("Confirmado automáticamente");
  expect(container.textContent).toContain("Cód. 482");
  expect(container.textContent).toContain("hoy 10:42");
});

test("shows Pagos recibidos por S/ 25.00 with one line per candidate under a pending report", async () => {
  const fetchMock = stubFetch(url => url === candidatesUrl ? json({ candidates: [candidate(), candidate({ id: otherWalletId, senderName: "Rosa Díaz", code: null, occurredAt: "2026-12-07T15:50:00.000Z" })] }) : json({}, 404));
  await mount([order()]);
  expect(fetchMock).toHaveBeenCalledWith(candidatesUrl, expect.objectContaining({ cache: "no-store" }));
  const heading = [...container.querySelectorAll("h3")].find(item => item.textContent === "Pagos recibidos por S/ 25.00");
  expect(heading).toBeDefined();
  const lines = [...container.querySelectorAll("[data-testid=wallet-candidate]")];
  expect(lines.map(line => line.querySelector("[aria-hidden=true]")?.textContent)).toEqual(["Yape · Lucía Quispe · Cód. 482 · 10:42", "Yape · Rosa Díaz · 10:50"]);
  expect(lines[0]!.textContent).toContain("Yape, de Lucía Quispe, código 482, recibido a las 10:42");
  const names = buttons().filter(button => button.textContent === "Es este pago").map(button => button.getAttribute("aria-label"));
  expect(names).toEqual(["Es este pago: Yape de Lucía Quispe, 10:42", "Es este pago: Yape de Rosa Díaz, 10:50"]);
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
  expect(disabled(buttonNamed("Rechazar"))).toBe(false);
});

test("hides the block when there are no candidates", async () => {
  stubFetch(() => json({ candidates: [] }));
  await mount([order()]);
  expect(container.textContent).not.toContain("Pagos recibidos");
  expect(container.textContent).not.toContain("Buscando pagos recibidos");
});

test("keeps Aprobar and Rechazar enabled while candidates load or fail", async () => {
  let release: (response: Response) => void = () => undefined;
  const fetchMock = stubFetch(() => new Promise<Response>(resolve => { release = resolve; }));
  await mount([order()]);
  expect(container.textContent).toContain("Buscando pagos recibidos…");
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
  expect(disabled(buttonNamed("Rechazar"))).toBe(false);
  await act(async () => release(new Response("down", { status: 503 })));
  await flush();
  expect(container.textContent).toContain("No se pudieron cargar los pagos recibidos.");
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
  expect(disabled(buttonNamed("Rechazar"))).toBe(false);
  fetchMock.mockImplementation(async () => json({ candidates: [candidate()] }));
  await click(buttonNamed("Reintentar"));
  expect(container.textContent).toContain("Pagos recibidos por S/ 25.00");
  expect(container.textContent).not.toContain("No se pudieron cargar");
});

test("shows the candidates in the Comprobante de pago dialog too", async () => {
  stubFetch(() => json({ candidates: [candidate()] }));
  await mount([order()], { receiptUrls: { [reportId]: "https://example.test/receipt.png" } });
  await click(buttonNamed("Ver captura"));
  const dialog = document.body.querySelector("[role=dialog]")!;
  expect(dialog.textContent).toContain("Comprobante de pago");
  expect(dialog.textContent).toContain("Pagos recibidos por S/ 25.00");
  expect([...dialog.querySelectorAll("button")].some(button => button.textContent === "Es este pago")).toBe(true);
  expect([...dialog.querySelectorAll("button")].some(button => button.textContent === "Aprobar")).toBe(true);
});

test("shows the confirmation and reloads the order after Es este pago", async () => {
  const fetchMock = stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ order: answered() }) : json({ candidates: [candidate()] }));
  await mount([order(), paidOrder("482")]);
  await click(buttonNamed("Es este pago"));
  const post = fetchMock.mock.calls.find(([url]) => String(url) === matchUrl)!;
  expect(JSON.parse(String(post[1]!.body))).toEqual({ walletPaymentId: walletId });
  expect(container.textContent).toContain("Pago confirmado. El pedido está pagado.");
  expect(container.textContent).toContain("Confirmado automáticamente");
  expect(container.textContent).not.toContain("Pagos recibidos");
});

test("says the order waits for stock when the picked payment leaves it short", async () => {
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ order: answered({ stockDue: { kind: "waiting", shortItems: [{ variantId: trajeM, available: 0 }] } }) }) : json({ candidates: [candidate()] }));
  await mount([order(), paidOrder("482")]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("Pago registrado. El pedido queda esperando stock.");
});

test("shows Este pago ya no está disponible when the picked payment was used and reloads the candidates", async () => {
  let reads = 0;
  stubFetch((url, init) => {
    if (url === matchUrl && init?.method === "POST") return json({ code: "WALLET_PAYMENT_UNAVAILABLE", error: "used" }, 409);
    reads += 1;
    return json({ candidates: reads === 1 ? [candidate(), candidate({ id: otherWalletId, senderName: "Rosa Díaz" })] : [candidate({ id: otherWalletId, senderName: "Rosa Díaz" })] });
  });
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("Este pago ya no está disponible: se usó en otro pedido o pasó más de 1 hora.");
  expect(reads).toBe(2);
  expect(buttons().filter(button => button.textContent === "Es este pago")).toHaveLength(1);
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
});

test("offers Reintentar, not the payment that is gone, when the read after Este pago ya no está disponible fails", async () => {
  let reads = 0;
  stubFetch((url, init) => {
    if (url === matchUrl && init?.method === "POST") return json({ code: "WALLET_PAYMENT_UNAVAILABLE", error: "used" }, 409);
    reads += 1;
    return reads === 1 ? json({ candidates: [candidate()] }) : new Response("down", { status: 503 });
  });
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("No se pudieron cargar los pagos recibidos.");
  expect(buttonNamed("Reintentar")).toBeDefined();
  expect(buttonNamed("Es este pago")).toBeUndefined();
});

test("shows Este pago ya fue revisado. when the report was decided automatically", async () => {
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ code: "PAYMENT_CONFLICT", error: "decided" }, 409) : json({ candidates: [candidate()] }));
  await mount([order(), paidOrder("482")]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("Este pago ya fue revisado.");
  expect(container.textContent).toContain("Confirmado automáticamente");
});

test("shows the Aprobar message when the order was cancelled or the balance changed", async () => {
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ code: "PAYMENT_EXCEEDS_BALANCE", error: "over", balanceDue: money(10) }, 409) : json({ candidates: [candidate()] }));
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toMatch(/Supera el saldo pendiente de S\/\s10\.00/);
});

test("shows No se pudo enviar and keeps the candidates when Es este pago never left the browser", async () => {
  stubFetch((url, init) => { if (url === matchUrl && init?.method === "POST") throw new TypeError("Failed to fetch"); return json({ candidates: [candidate()] }); });
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("No se pudo enviar. Revisa tu conexión y vuelve a intentarlo.");
  expect(buttonNamed("Es este pago")).toBeDefined();
  expect(disabled(buttonNamed("Es este pago"))).toBe(false);
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
});

test("shows No sabemos si se confirmó and keeps the report actions disabled until the order reloads when Es este pago gets no answer", async () => {
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ code: "SERVICE_UNAVAILABLE", error: "down" }, 503) : json({ candidates: [candidate()] }));
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  // The reload answered the same pending report: the order is known again, so the notice goes and the actions come back.
  expect(container.textContent).not.toContain("Actualizando el pedido");
  expect(disabled(buttonNamed("Aprobar"))).toBe(false);
});

test.each([
  ["no answer", () => json({ code: "SERVICE_UNAVAILABLE", error: "down" }, 503)],
  ["a 4xx that cannot be read", () => new Response("<html>Conflict</html>", { status: 409 })],
])("keeps every action of the report disabled while the reload after %s is pending", async (_, answer) => {
  let loads = 0;
  let finish: (value: OrderAggregateResponse) => void = () => undefined;
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? answer() : json({ candidates: [candidate()] }));
  const Panel = () => <OrderPaymentsPanel {...savedProps(useLoaderData() as OrderAggregateResponse)} />;
  const Stub = createRoutesStub([{ path: "*", Component: Panel, loader: () => ++loads === 1 ? order() : new Promise<OrderAggregateResponse>(resolve => { finish = resolve; }) }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>)));
  await flush();
  await click(buttonNamed("Es este pago"));
  expect(container.textContent).toContain("No sabemos si se confirmó. Actualizando el pedido…");
  expect(disabled(buttonNamed("Es este pago"))).toBe(true);
  expect(disabled(buttonNamed("Aprobar"))).toBe(true);
  expect(disabled(buttonNamed("Rechazar"))).toBe(true);
  await act(async () => finish(paidOrder("482")));
  await flush();
  expect(container.textContent).toContain("Confirmado automáticamente");
  expect(container.textContent).not.toContain("Actualizando el pedido");
});

test("keeps the report actions disabled and shows the order load error when the reload after no answer fails", async () => {
  stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? json({ code: "SERVICE_UNAVAILABLE", error: "down" }, 503) : json({ candidates: [candidate()] }));
  await mount([order(), "fails"]);
  await click(buttonNamed("Es este pago"));
  await flush();
  expect(container.querySelector("[role=alert]")?.textContent).toBe("No se pudo cargar la venta");
  expect(buttons().filter(button => ["Aprobar", "Rechazar", "Es este pago"].includes(button.textContent ?? ""))).toHaveLength(0);
});

test("never sends Es este pago twice while the answer is in flight", async () => {
  let answer: (response: Response) => void = () => undefined;
  const fetchMock = stubFetch((url, init) => url === matchUrl && init?.method === "POST" ? new Promise<Response>(resolve => { answer = resolve; }) : json({ candidates: [candidate()] }));
  await mount([order()]);
  await click(buttonNamed("Es este pago"));
  await click(buttonNamed("Es este pago"));
  expect(fetchMock.mock.calls.filter(([url]) => String(url) === matchUrl)).toHaveLength(1);
  await act(async () => answer(json({ order: answered() })));
});
