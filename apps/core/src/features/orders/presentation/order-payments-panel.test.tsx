// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { withQueries } from "@core/tests/render-with-queries";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { PaymentRow } from "@core/src/features/orders/presentation/order-view-state";
import { OrderPaymentsPanel, type PaymentsPanelProps } from "@core/src/features/orders/presentation/order-payments-panel";
import { emptyPaymentMethods, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

const money = (amount: number) => ({ amount, currency: "PEN" as const });
const format = { amount: (value: { amount: number }) => `S/ ${value.amount.toFixed(2)}`, date: (iso: string) => iso.slice(0, 10) };
const confirmed = { id: "p-1", status: "confirmed", amount: money(150), method: "digital_wallet", walletProvider: "yape",
  data: { confirmedAt: "2026-10-29T10:00:00.000Z", evidence: { kind: "manual" } } };
const reported = { id: "p-2", status: "reported", amount: null, method: null, data: { reportedAt: "2026-10-30T10:00:00.000Z", amountMismatch: null } };
const rejected = { id: "p-3", status: "rejected", amount: null, method: null, data: { rejectedAt: "2026-10-28T10:00:00.000Z", reason: "Borroso", report: { reportedAt: "2026-10-27T10:00:00.000Z" } } };
const voided = { id: "p-4", status: "voided", amount: money(20), method: "bank_transfer", data: { confirmedAt: "2026-10-26T10:00:00.000Z", evidence: { kind: "manual" } } };
function savedOrder(overrides: Record<string, unknown> = {}) {
  return { number: 1042, cancelled: false, stockDeducted: false, total: money(418), paidAmount: money(150), balanceDue: money(268), overpaidAmount: money(0),
    deliveryCharge: money(0), extraFeeCharge: money(0), payments: [confirmed], ...overrides } as unknown as OrderAggregateResponse;
}
const savedProps = (order: OrderAggregateResponse, extra: Record<string, unknown> = {}) =>
  ({ mode: "saved", order, receiptUrls: {}, manualPaymentId: "new-payment", voidResult: undefined, unsavedChanges: false, hasProducts: true, format, estimated: false,
    totals: { subtotal: order.total, delivery: order.deliveryCharge, total: order.total, excess: order.overpaidAmount, units: 3 }, paymentMethods: emptyPaymentMethods, paymentSettingsHref: "/es-PE/settings/payments", ...extra }) as unknown as PaymentsPanelProps;
const estimate = (total: number, paid: number) => ({ subtotal: money(total), delivery: money(0), total: money(total), paid: money(paid), balance: money(Math.max(total - paid, 0)), excess: money(Math.max(paid - total, 0)) });

async function mount(element: React.ReactElement) {
  const Stub = createRoutesStub([{ path: "*", Component: () => element }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>)));
}
const buttons = () => [...container.querySelectorAll<HTMLButtonElement>("button:not([data-testid])")];
const buttonNamed = (text: string) => buttons().find(button => button.textContent === text || button.getAttribute("aria-label")?.startsWith(text));
const menuItems = () => [...document.body.querySelectorAll<HTMLElement>("[role=menuitem]")];
const openMenu = (trigger: HTMLElement | undefined) => act(async () => { trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
/** Opens **Registrar pago** ▾ and returns its items' names. */
async function registerMenu() { await openMenu(buttonNamed("Registrar pago")); return menuItems().map(item => item.textContent); }
/** Picks a method from **Registrar pago** ▾. */
async function registerWith(method: string) {
  await openMenu(buttonNamed("Registrar pago"));
  await act(async () => menuItems().find(item => item.textContent === method)!.click());
}
const paymentMenu = () => buttonNamed("Más acciones del pago");
/** **Anular pago** from the row's ⋯ menu. */
async function voidFromMenu() {
  await openMenu(paymentMenu());
  await act(async () => menuItems().find(item => item.textContent === "Anular pago")!.click());
}
const amountInputs = () => [...container.querySelectorAll<HTMLInputElement>("input[name=amount]")];
const type = (input: HTMLInputElement, value: string) => act(() => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

function NewSale({ total: initialTotal, products = true, initial = [], togglable = false, onRows, methods = emptyPaymentMethods }: { total: number; products?: boolean; initial?: PaymentRow[]; togglable?: boolean; onRows?: (rows: readonly PaymentRow[]) => void; methods?: PaymentMethodsState }) {
  const [payments, setPayments] = useState<readonly PaymentRow[]>(initial);
  onRows?.(payments);
  const [total, setTotal] = useState(initialTotal);
  const paid = payments.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);
  let next = 0;
  return <>
    {togglable && <button type="button" data-testid="products-change" onClick={() => setTotal(total + 100)} />}
    <OrderPaymentsPanel mode="new" hasProducts={products} format={format} payments={payments} onChange={setPayments}
      estimate={estimate(total, paid)} units={3} newPaymentId={() => `draft-${++next}`} paymentMethods={methods} paymentSettingsHref="/es-PE/settings/payments" />
  </>;
}

test("Registrar pago offers each wallet of the country plus bank transfer while the loaded list is empty, on a new sale and a saved order", async () => {
  await mount(<NewSale total={418} />);
  expect(await registerMenu()).toEqual(["Yape", "Plin", "Transferencia bancaria", "Configurar medios de cobro"]);
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder())} />);
  expect(await registerMenu()).toEqual(["Yape", "Plin", "Transferencia bancaria", "Configurar medios de cobro"]);
});

const image = { id: "00000000-0000-4000-8000-0000000000f1", url: "https://cdn.example/qr.png" };
const walletMethod = (id: string, name: string, visibleToBuyers = true) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, version: 1, kind: "digital_wallet" as const, name, visibleToBuyers, provider: "Yape", walletProvider: "yape" as const, holder: "Rosa", image });
const cashMethod = (id: string, name: string) => ({ id: `00000000-0000-4000-8000-00000000000${id}`, version: 1, kind: "cash" as const, name });
const ready = (...methods: Extract<PaymentMethodsState, { kind: "ready" }>["methods"][number][]): PaymentMethodsState => ({ kind: "ready", methods });
const listed = ready(cashMethod("1", "Efectivo"), walletMethod("2", "Yape Rosa", false), walletMethod("3", "Yape Carla"));

test("keeps Registrar pago disabled until the list loads and lists one item per method", async () => {
  await mount(<NewSale total={418} methods={{ kind: "loading" }} />);
  expect(buttonNamed("Cargando medios de cobro…")!.disabled).toBe(true);
  expect(buttonNamed("Registrar pago")).toBeUndefined();
  act(() => root!.unmount());
  container.remove();
  await mount(<NewSale total={418} methods={listed} />);
  expect(await registerMenu()).toEqual(["Efectivo", "Yape Rosa", "Yape Carla"]);
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { paymentMethods: { kind: "loading" } })} />);
  expect(buttonNamed("Cargando medios de cobro…")!.disabled).toBe(true);
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { paymentMethods: listed })} />);
  expect(await registerMenu()).toEqual(["Efectivo", "Yape Rosa", "Yape Carla"]);
});

test("adds a draft row that names the chosen method of the list and never a catalog provider", async () => {
  let rows: readonly PaymentRow[] = [];
  await mount(<NewSale total={418} methods={listed} onRows={next => { rows = next; }} />);
  await registerWith("Yape Carla");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ paymentMethodId: "00000000-0000-4000-8000-000000000003" });
  expect(rows[0]).not.toHaveProperty("method");
  expect(container.textContent).toContain("Yape Carla");
});

test("offers the catalog with Configurar medios de cobro only when the list is loaded and empty", async () => {
  await mount(<NewSale total={418} methods={emptyPaymentMethods} />);
  expect(await registerMenu()).toEqual(["Yape", "Plin", "Transferencia bancaria", "Configurar medios de cobro"]);
  expect(menuItems().at(-1)!.getAttribute("href")).toBe("/es-PE/settings/payments");
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  act(() => root!.unmount());
  container.remove();
  await mount(<NewSale total={418} methods={listed} />);
  expect(await registerMenu()).not.toContain("Configurar medios de cobro");
  act(() => root!.unmount());
  container.remove();
  const retry = vi.fn();
  await mount(<NewSale total={418} methods={{ kind: "unavailable", retry }} />);
  expect(buttonNamed("Registrar pago")!.disabled).toBe(true);
  expect(container.textContent).toContain("No se pudieron cargar tus medios de cobro.");
  expect(container.textContent).not.toContain("Yape");
  act(() => buttonNamed("Reintentar")!.click());
  expect(retry).toHaveBeenCalledOnce();
});

test("shows the copied method name on a confirmed and a voided payment row", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, voided] }), { paymentNames: { "p-1": "Yape Rosa", "p-4": "Interbank" } })} />);
  const titles = [...container.querySelectorAll("li p.font-medium")].map(node => node.textContent);
  expect(titles).toEqual(["Yape Rosa", "Interbank"]);
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, voided] }))} />);
  expect([...container.querySelectorAll("li p.font-medium")].map(node => node.textContent)).toEqual(["Yape", "Transferencia bancaria"]);
});

test("adds a draft row prefilled with the balance and removes it with Quitar", async () => {
  await mount(<NewSale total={418} />);
  await registerWith("Plin");
  expect(amountInputs().map(input => input.value)).toEqual(["418.00"]);
  expect(container.textContent).toContain("Plin");
  act(() => buttonNamed("Quitar")!.click());
  expect(amountInputs()).toHaveLength(0);
});

const stockBoxes = () => [...container.querySelectorAll<HTMLElement>("button[role=checkbox], input[type=checkbox]")];

test("shows the partial stock box only while the draft row leaves a balance", async () => {
  await mount(<NewSale total={418} />);
  await registerWith("Yape");
  expect(stockBoxes()).toHaveLength(0);
  type(amountInputs()[0]!, "50");
  expect(stockBoxes()).toHaveLength(1);
  type(amountInputs()[0]!, "418");
  expect(stockBoxes()).toHaveLength(0);
});

test("stores deductStockIfPartial false once the stock box disappears after being ticked", async () => {
  let rows: readonly PaymentRow[] = [];
  await mount(<NewSale total={418} onRows={current => { rows = current; }} />);
  await registerWith("Yape");
  type(amountInputs()[0]!, "50");
  act(() => stockBoxes()[0]!.click());
  expect(rows[0]!.deductStockIfPartial).toBe(true);
  type(amountInputs()[0]!, "418");
  expect(stockBoxes()).toHaveLength(0);
  expect(rows[0]!.deductStockIfPartial).toBe(false);
});

test("returns the focus to Registrar pago after Quitar", async () => {
  await mount(<NewSale total={418} />);
  await registerWith("Plin");
  act(() => buttonNamed("Quitar")!.click());
  expect(document.activeElement).toBe(buttonNamed("Registrar pago"));
});

test("keeps a typed draft amount when products change", async () => {
  await mount(<NewSale total={418} togglable />);
  await registerWith("Yape");
  type(amountInputs()[0]!, "150");
  act(() => container.querySelector<HTMLButtonElement>("[data-testid=products-change]")!.click());
  expect(amountInputs()[0]!.value).toBe("150");
});

test("says to add products first and offers no payment button without products", async () => {
  await mount(<NewSale total={0} products={false} />);
  expect(container.textContent).toContain("Agrega productos para registrar pagos.");
  expect(buttons()).toHaveLength(0);
});

test("hides Registrar pago once the balance is zero and on a cancelled order", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ balanceDue: money(0), paidAmount: money(418) }))} />);
  expect(buttonNamed("Registrar pago")).toBeUndefined();
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ cancelled: true }))} />);
  expect(buttonNamed("Registrar pago")).toBeUndefined();
  await openMenu(paymentMenu());
  expect(menuItems().map(item => item.textContent)).toEqual(["Anular pago"]);
});

test("keeps Anular pago and Rechazar enabled while there are unsaved changes", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, reported] }), { unsavedChanges: true })} />);
  for (const name of ["Más acciones del pago", "Rechazar"]) {
    const button = buttonNamed(name)!;
    expect(button.disabled).toBe(false);
    expect(button.getAttribute("aria-disabled")).toBeNull();
  }
});

test("keeps Ver captura enabled while there are unsaved changes", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, reported] }), { unsavedChanges: true, receiptUrls: { "p-2": "https://example.test/receipt.png" } })} />);
  const button = buttonNamed("Ver captura");
  expect(button).toBeDefined();
  expect(button!.disabled).toBe(false);
  expect(button!.getAttribute("aria-disabled")).toBeNull();
});

test("disables Registrar pago and Aprobar with their note while there are unsaved changes", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, reported] }), { unsavedChanges: true })} />);
  for (const name of ["Registrar pago", "Aprobar"]) {
    const button = buttonNamed(name)!;
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.disabled).toBe(false);
    const note = document.getElementById(button.getAttribute("aria-describedby")!);
    expect(note?.textContent).toBe("Guarda o descarta los cambios primero.");
  }
  await openMenu(buttonNamed("Registrar pago"));
  act(() => buttonNamed("Registrar pago")!.click());
  expect(menuItems()).toHaveLength(0);
  expect(document.body.querySelector("[role=dialog]")).toBeNull();
});

test("opens the payment form with the wallet preset and the balance prefilled", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder())} />);
  await registerWith("Plin");
  const dialog = document.body.querySelector("[role=dialog]")!;
  expect(dialog).not.toBeNull();
  expect(dialog.querySelector<HTMLInputElement>("input[name=amount]")!.value).toBe("268.00");
  expect(dialog.textContent).toContain("Plin");
});

/** The row's own line, without the notices under it. */
const rowText = (id: string) => plain(document.getElementById(`payment-row-${id}`)?.firstElementChild?.textContent);

test("shows each payment row by its state and gives only the confirmed one the Anular pago menu", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder({ payments: [confirmed, reported, rejected, voided] }), { receiptUrls: { "p-2": "https://example.test/r.png" } })} />);
  expect(rowText("p-2")).toBe("Pago reportadoEnviado por el comprador · 2026-10-30Ver capturaRechazarAprobar");
  expect(rowText("p-1")).toBe("Yape2026-10-29S/ 150.00");
  expect(rowText("p-3")).toBe("Pago rechazado · 2026-10-28Motivo: Borroso");
  expect(rowText("p-4")).toBe("Transferencia bancariaPago anuladoS/ 20.00");
  expect(document.getElementById("payment-row-p-4")!.querySelector(".line-through")?.textContent).toBe("S/ 20.00");
  expect(buttons().filter(button => button.getAttribute("aria-label")?.startsWith("Más acciones del pago"))).toHaveLength(1);
  expect(document.getElementById("payment-row-p-1")!.contains(paymentMenu()!)).toBe(true);
  expect(buttonNamed("Quitar")).toBeUndefined();
  // Newest first: the report of the 30th comes before the confirmed payment of the 29th.
  const text = container.textContent!;
  expect(text.indexOf("2026-10-30")).toBeLessThan(text.indexOf("2026-10-29"));
});

const cardHeader = () => plain(container.querySelector("[data-slot=card-header]")?.textContent);

test("labels «Pago» with what is missing, a report to review or paid, and nothing on a cancelled order", async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{}, "PagoFalta S/ 268.00"], [{ payments: [confirmed, reported] }, "PagoPago por revisar"],
    [{ balanceDue: money(0), paidAmount: money(418) }, "PagoPagado"], [{ cancelled: true }, "Pago"],
  ];
  for (const [patch, header] of cases) {
    await mount(<OrderPaymentsPanel {...savedProps(savedOrder(patch))} />);
    expect(cardHeader(), header).toBe(header);
    act(() => root!.unmount());
    container.remove();
  }
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder())} />);
});

test("the delivery row shows the fee with the paid-at-destination mark and the total does not include it", async () => {
  const totals = { subtotal: money(150), delivery: money(0), total: money(150), excess: money(0), units: 3, destinationFee: money(12) };
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals })} />);
  const dl = plain(container.querySelector("dl")?.textContent);
  expect(dl).toBe("Subtotal · 3 unidadesS/ 150.00EntregaPago en destinoS/ 12.00TotalS/ 150.00");
  act(() => root!.unmount());
});

test("order view and Pago panel show Se paga en destino and add nothing to the estimate", async () => {
  const totals = { subtotal: money(150), delivery: money(0), total: money(150), excess: money(0), units: 3, destinationUnpriced: true };
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals })} />);
  expect(plain(container.querySelector("dl")?.textContent)).toBe("Subtotal · 3 unidadesS/ 150.00EntregaSe paga en destinoTotalS/ 150.00");
  act(() => root!.unmount());
});

test("shows the fee row after the delivery, with its mark only when it is paid at destination", async () => {
  const totals = { subtotal: money(150), delivery: money(12), total: money(167), excess: money(0), units: 3, extraFee: { name: "Embalaje", amount: money(5), payment: "prepaid" as const } };
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals })} />);
  expect(plain(container.querySelector("dl")?.textContent)).toBe("Subtotal · 3 unidadesS/ 150.00EntregaS/ 12.00EmbalajeS/ 5.00TotalS/ 167.00");
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals: { ...totals, delivery: money(0), total: money(150), destinationFee: money(12), extraFee: { ...totals.extraFee, payment: "at_destination" as const } } })} />);
  expect(plain(container.querySelector("dl")?.textContent)).toBe("Subtotal · 3 unidadesS/ 150.00EntregaPago en destinoS/ 12.00EmbalajePago en destinoS/ 5.00TotalS/ 150.00");
});

test("shows the subtotal with its units, the delivery charge only when there is one, the total and the excess", async () => {
  const totals = { subtotal: money(152), delivery: money(10), total: money(162), excess: money(12), units: 4 };
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals })} />);
  const dl = plain(container.querySelector("dl")?.textContent);
  expect(dl).toBe("Subtotal · 4 unidadesS/ 152.00EntregaS/ 10.00TotalS/ 162.00");
  expect(plain(container.textContent)).toContain("Exceso recibido: S/ 12.00");
  expect(container.textContent).not.toContain("El total final se calcula al guardar");
  act(() => root!.unmount());
  container.remove();
  await mount(<OrderPaymentsPanel {...savedProps(savedOrder(), { totals: { ...totals, delivery: money(0), excess: money(0), units: 1 }, estimated: true })} />);
  expect(plain(container.querySelector("dl")?.textContent)).toBe("Subtotal · 1 unidadS/ 152.00TotalS/ 162.00");
  expect(container.textContent).toContain("El total final se calcula al guardar con los precios vigentes.");
});

// ---------------------------------------------------------------------------------------------------------------------
// Amount limit, void confirmation and the paid-order report

const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const dialogText = () => plain(document.body.querySelector("[role=dialog]")?.textContent);
const dialogButton = (text: string) => [...document.body.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].find(button => button.textContent === text);
const dialogAmount = () => document.body.querySelector<HTMLInputElement>("[role=dialog] input[name=amount]")!;

async function mountWithAction(element: React.ReactElement, action: () => unknown) {
  const Stub = createRoutesStub([{ path: "*", Component: () => element, action }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>)));
}

const buyer = { contactId: null, name: "Ana Pérez", phone: null };
const order60 = (overrides: Record<string, unknown> = {}) => savedOrder({ number: 1001, total: money(60), paidAmount: money(0), balanceDue: money(60), payments: [], ...overrides });

test("the amount above the balance shows the balance and disables saving", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(order60())} />);
  await registerWith("Yape");
  type(dialogAmount(), "999");
  expect(dialogText()).toContain("Supera el saldo pendiente de S/ 60.00");
  expect(dialogButton("Confirmar pago")!.disabled).toBe(true);
  type(dialogAmount(), "60");
  expect(dialogText()).not.toContain("Supera el saldo pendiente");
  expect(dialogButton("Confirmar pago")!.disabled).toBe(false);
});

test("an empty, non-numeric or zero amount shows its own reason and disables saving", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(order60())} />);
  await registerWith("Yape");
  const reasons: Array<[string, string]> = [["", "Escribe el monto del pago."], ["abc", "Escribe un importe mayor a 0 con hasta 2 decimales."], ["12e", "Escribe un importe mayor a 0 con hasta 2 decimales."], ["-5", "Escribe un importe mayor a 0 con hasta 2 decimales."], ["0", "El monto debe ser mayor que cero."], ["12.345", "Escribe un importe mayor a 0 con hasta 2 decimales."]];
  for (const [typed, reason] of reasons) {
    type(dialogAmount(), typed);
    expect(dialogText(), typed).toContain(reason);
    expect(dialogButton("Confirmar pago")!.disabled, typed).toBe(true);
  }
});

test("a new-sale payment above what is left to collect shows the amount left and disables saving", async () => {
  const row = (paymentId: string, amount: string): PaymentRow => ({ paymentId, amount, method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false });
  await mount(<NewSale total={55} initial={[row("a", "40"), row("b", "15")]} />);
  expect(plain(container.textContent)).not.toContain("Este pago supera");
  type(amountInputs()[1]!, "20");
  expect(plain(container.textContent)).toContain("Este pago supera lo que falta cobrar de la venta: S/ 15.00.");
  expect(amountInputs()[1]!.getAttribute("aria-invalid")).toBe("true");
  expect(amountInputs()[0]!.getAttribute("aria-invalid")).toBe("false");
  type(amountInputs()[1]!, "15");
  expect(plain(container.textContent)).not.toContain("Este pago supera");
});

test("voiding a payment asks for confirmation naming the amount, order and buyer", async () => {
  const action = vi.fn(() => ({ url: null, success: true, error: false }));
  const twenty = { ...confirmed, id: "p-20", amount: money(20) };
  await mountWithAction(<OrderPaymentsPanel {...savedProps(order60({ buyer, paidAmount: money(20), balanceDue: money(40), payments: [twenty] }))} />, action);
  await voidFromMenu();
  expect(action).not.toHaveBeenCalled();
  expect(dialogText()).toContain("¿Anular el pago de S/ 20.00?");
  expect(dialogText()).toContain("Pedido #1001 · Ana Pérez. El monto vuelve al saldo pendiente.");
  await act(async () => dialogButton("Anular pago")!.click());
  expect(action).toHaveBeenCalledTimes(1);
});

test("the void confirmation of an order without buyer names only the order", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(order60({ buyer: null, paidAmount: money(20), balanceDue: money(40), payments: [{ ...confirmed, amount: money(20) }] }))} />);
  await voidFromMenu();
  expect(dialogText()).toContain("Pedido #1001. El monto vuelve al saldo pendiente.");
  expect(dialogText()).not.toContain("·  ·");
  expect(dialogText()).not.toMatch(/Pedido #1001 ·/);
});

test("cancelling the void confirmation leaves the payment confirmed and returns focus to the row's menu", async () => {
  const action = vi.fn(() => ({ url: null, success: true, error: false }));
  await mountWithAction(<OrderPaymentsPanel {...savedProps(order60({ buyer, paidAmount: money(20), balanceDue: money(40), payments: [{ ...confirmed, amount: money(20) }] }))} />, action);
  for (const close of ["Mantener pago", "Escape"]) {
    paymentMenu()!.focus();
    await voidFromMenu();
    if (close === "Escape") await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    else await act(async () => dialogButton(close)!.click());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
    expect(document.body.querySelector("[role=dialog]"), close).toBeNull();
    expect(document.activeElement, close).toBe(paymentMenu());
  }
  expect(action).not.toHaveBeenCalled();
  expect(rowText("p-1")).toContain("S/ 20.00");
});

test("confirming the void moves focus to the payment row", async () => {
  const action = vi.fn(() => ({ url: null, success: true, error: false }));
  await mountWithAction(<OrderPaymentsPanel {...savedProps(order60({ buyer, paidAmount: money(20), balanceDue: money(40), payments: [{ ...confirmed, id: "p-20", amount: money(20) }] }))} />, action);
  await voidFromMenu();
  await act(async () => dialogButton("Anular pago")!.click());
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  expect(document.activeElement?.id).toBe("payment-row-p-20");
});

test("a report on a paid order cannot be approved, says to reject a repeated receipt, and can still be rejected", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(order60({ paidAmount: money(60), balanceDue: money(0), payments: [{ ...confirmed, amount: money(60) }, reported] }))} />);
  // aria-disabled, not disabled: a keyboard user can reach the button and hear why.
  expect(buttonNamed("Aprobar")!.getAttribute("aria-disabled")).toBe("true");
  expect(buttonNamed("Aprobar")!.disabled).toBe(false);
  act(() => buttonNamed("Aprobar")!.click());
  expect(document.body.querySelector("[role=dialog]")).toBeNull();
  expect(buttonNamed("Rechazar")!.disabled).toBe(false);
  expect(plain(container.textContent)).toContain("Este pedido ya está pagado. Si el comprobante repite un pago que ya registraste, recházalo: el motivo que escribas lo verá el comprador.");
  act(() => buttonNamed("Rechazar")!.click());
  expect(dialogText()).toContain("Rechazar");
});

test("when core still refuses the amount the dialog shows the balance core sent", async () => {
  const action = vi.fn(() => ({ url: null, success: false, error: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(25) }));
  await mountWithAction(<OrderPaymentsPanel {...savedProps(order60())} />, action);
  await registerWith("Yape");
  await act(async () => dialogButton("Confirmar pago")!.click());
  await vi.waitFor(() => expect(dialogText()).toContain("Supera el saldo pendiente de S/ 25.00"));
  expect(document.body.querySelector("[role=dialog] [role=alert]")).not.toBeNull();
});

test("a cleared prefilled amount on a new-sale row is not announced as an alert before a save attempt", async () => {
  const row = (paymentId: string, amount: string): PaymentRow => ({ paymentId, amount, method: "digital_wallet", walletProvider: "yape", deductStockIfPartial: false });
  await mount(<NewSale total={55} initial={[row("a", "55")]} />);
  type(amountInputs()[0]!, "");
  expect(container.querySelector("[role=alert]")).toBeNull();
  type(amountInputs()[0]!, "abc");
  expect(plain(container.querySelector("[role=alert]")?.textContent)).toBe("Escribe un importe mayor a 0 con hasta 2 decimales.");
});

test("opening the void confirmation clears the previous «Pago actualizado.»", async () => {
  const twenty = { ...confirmed, id: "p-20", amount: money(20) };
  await mount(<OrderPaymentsPanel {...savedProps(order60({ paidAmount: money(20), balanceDue: money(40), payments: [twenty] }), { voidResult: { success: true, error: false } })} />);
  expect(container.textContent).toContain("Pago actualizado.");
  await voidFromMenu();
  expect(container.textContent).not.toContain("Pago actualizado.");
});

test("the refusal of an amount above the balance is said once when the field already explains it", async () => {
  const action = vi.fn(() => ({ url: null, success: false, error: "PAYMENT_EXCEEDS_BALANCE", balanceDue: money(25) }));
  const Harness = () => { const [order, setOrder] = useState(order60()); return <>
    <button type="button" data-testid="reload" onClick={() => setOrder(order60({ paidAmount: money(35), balanceDue: money(25) }))} />
    <OrderPaymentsPanel {...savedProps(order)} /></>; };
  await mountWithAction(<Harness />, action);
  await registerWith("Yape");
  type(dialogAmount(), "60");
  await act(async () => dialogButton("Confirmar pago")!.click());
  await vi.waitFor(() => expect(action).toHaveBeenCalled());
  await act(async () => container.querySelector<HTMLButtonElement>("[data-testid=reload]")!.click());
  const text = dialogText();
  expect(text.match(/Supera el saldo pendiente de S\/ 25\.00/g)).toHaveLength(1);
});

test("a comma decimal is typed as a dot and accepted", async () => {
  await mount(<OrderPaymentsPanel {...savedProps(order60())} />);
  await registerWith("Yape");
  type(dialogAmount(), "60,00");
  expect(dialogAmount().value).toBe("60.00");
  expect(dialogText()).not.toContain("Escribe un importe");
  expect(dialogButton("Confirmar pago")!.disabled).toBe(false);
});
