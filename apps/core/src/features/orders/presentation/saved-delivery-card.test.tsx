// @vitest-environment jsdom
import { CountryPlaces } from "@core/app/components/places";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { SavedDeliveryCard, primaryOperation } from "@core/src/features/orders/presentation/saved-delivery-card";
import { invalidFields, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";
import { homeDelivery, order1042, pen, savedState } from "@core/src/features/orders/presentation/order-1042.fixture";
import { withQueries } from "@core/tests/render-with-queries";

vi.mock("@core/app/components/district-selector", () => ({
  DistrictSelector: ({ value }: { value: string | null }) => <button type="button" data-testid="district" data-value={value ?? ""}>Distrito</button>,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const settings = { version: 1, agency: { enabled: true }, couriers: [], home: { enabled: true }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Jr. Unión 1", instructions: null } } } as unknown as DeliverySettingsResponse;
const agencyDelivery = {
  method: "agency" as const, recipient: { ...homeDelivery.recipient, identity: { kind: "document" as const, documentType: "national_id" as const, document: "12345678" } },
  destination: { country: "PE" as const, districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" },
  pricing: homeDelivery.pricing, courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Olva Courier" },
  agency: { id: "00000000-0000-4000-8000-0000000000c2", name: "Agencia Centro", address: "Jr. Callao 456", location: { country: "PE" as const, districtCode: "150101", district: "Lima", province: "Lima", department: "Lima" } },
  recordedBy: { kind: "seller" as const, userId: "user-1" },
} as unknown as OrderAggregateResponse["delivery"];
const storeDelivery = { method: "store", recipient: homeDelivery.recipient, pickupPoint: { name: "Tienda", address: "Jr. Unión 1", instructions: null }, settingsVersion: 1, recordedBy: homeDelivery.recordedBy } as unknown as OrderAggregateResponse["delivery"];
const noPayment = { paidAmount: pen(0), balanceDue: pen(298), payments: [] };
// 10:00 in Lima
const at = "2026-10-30T15:00:00.000Z";
const stateOf = (patch: Partial<OrderAggregateResponse> = {}) => savedState({ order: order1042({ deliveryCost: pen(5), ...patch }) });

describe("SavedDeliveryCard", () => {
  let root: Root | undefined;
  let latest: OrderViewState;
  const onFulfill = vi.fn();
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.clearAllMocks(); vi.unstubAllGlobals(); });

  function Harness({ initial, unsaved, busy }: { initial: OrderViewState; unsaved: boolean; busy: boolean }) {
    const [state, setState] = useState(initial);
    latest = state;
    return <CountryPlaces country="PE"><I18nextProvider i18n={i18n}><MemoryRouter>
      <SavedDeliveryCard state={state} settings={settings} invalid={[]} settingsHref="/pe/settings/delivery" unsaved={unsaved} busy={busy} onFulfill={onFulfill} onDeliverImmediatelyChange={() => {}}
        onChange={(delivery) => setState(current => ({ ...current, draft: { ...current.draft, delivery } }))} />
    </MemoryRouter></I18nextProvider></CountryPlaces>;
  }
  async function mount(initial: OrderViewState, { unsaved = false, busy = false } = {}) {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(withQueries(<Harness initial={initial} unsaved={unsaved} busy={busy} />)));
  }
  const text = () => (document.body.textContent ?? "").replaceAll(" ", " ");
  const plain = (value: string | null | undefined) => (value ?? "").replaceAll("\u00a0", " ");
  const rows = () => [...document.querySelectorAll("dl > div")].map(row => [plain(row.querySelector("dt")?.textContent), plain(row.querySelector("dd")?.textContent)]);
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === name);
  const click = (element: HTMLElement | undefined) => act(async () => { element!.click(); });
  const header = () => document.querySelector("[data-slot=card-header]")?.textContent;
  const type = (id: string, value: string) => act(async () => {
    const input = document.getElementById(`order-delivery-${id}`) as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  test("summarizes a home delivery with its label and Editar", async () => {
    await mount(stateOf());
    expect(header()).toBe("EntregaPor entregarEditar");
    expect(rows()).toEqual([["Modalidad", "Domicilio"], ["Dirección", "Av. Lima 123Miraflores, Lima"], ["Indicaciones", "Puerta azul"],
      ["Recibe", "Jorge Gonzalez · +51 977 909 427"], ["Costo interno", "S/ 5.00"]]);
    expect(document.getElementById("order-delivery-address")).toBeNull();
  });

  test("summarizes an agency with its courier, agency and the recipient's document", async () => {
    await mount(stateOf({ delivery: agencyDelivery }));
    expect(rows()).toEqual([["Modalidad", "Agencia"], ["Agencia", "Olva Courier · Agencia CentroJr. Callao 456, Lima"],
      ["Recibe", "Jorge Gonzalez · +51 977 909 427 · Documento de identidad 12345678"], ["Costo interno", "S/ 5.00"]]);
  });

  test("summarizes a store pickup without an internal cost", async () => {
    await mount(stateOf({ delivery: storeDelivery }));
    expect(rows()).toEqual([["Modalidad", "Recojo en tienda"], ["Punto de recojo", "TiendaJr. Unión 1"], ["Recibe", "Jorge Gonzalez · +51 977 909 427"]]);
  });

  test("says Entrega por definir without a delivery and Elegida por el comprador under the buyer's choice", async () => {
    await mount(stateOf({ delivery: null }));
    expect(text()).toContain("Entrega por definir");
    expect(rows()).toEqual([]);
    act(() => root!.unmount());
    await mount(stateOf({ delivery: { ...homeDelivery, recordedBy: { kind: "buyer" } } as unknown as OrderAggregateResponse["delivery"] }));
    expect(rows()[0]).toEqual(["Modalidad", "DomicilioElegida por el comprador"]);
  });

  test("Editar opens the fields; Listo closes them to the summary with the edited values and Cancelar brings the saved delivery back", async () => {
    await mount(stateOf());
    await click(button("Editar"));
    expect(document.getElementById("order-delivery-address")).not.toBeNull();
    expect(button("Editar")).toBeUndefined();
    await type("address", "Jr. Nuevo 9");
    await click(button("Listo"));
    expect(document.getElementById("order-delivery-address")).toBeNull();
    expect(rows()[1]).toEqual(["Dirección", "Jr. Nuevo 9Miraflores, Lima"]);
    await click(button("Editar"));
    await type("address", "Otra 1");
    await click(button("Cancelar"));
    expect(latest.draft.delivery.fields.address).toBe("Av. Lima 123");
    expect(rows()[1]).toEqual(["Dirección", "Av. Lima 123Miraflores, Lima"]);
  });

  test("Listo marks an incomplete delivery and stays open", async () => {
    await mount(stateOf());
    await click(button("Editar"));
    await type("address", "");
    await click(button("Listo"));
    expect(invalidFields(latest).some(mark => mark.section === "delivery")).toBe(true);
    expect(document.getElementById("order-delivery-address")?.getAttribute("aria-invalid")).toBe("true");
    expect(button("Listo")).toBeDefined();
  });

  test("a paid pending shipment offers Entregar directamente and Marcar enviado", async () => {
    await mount(stateOf());
    await click(button("Marcar enviado"));
    expect(onFulfill).toHaveBeenLastCalledWith("ship");
    await click(button("Entregar directamente"));
    expect(onFulfill).toHaveBeenLastCalledWith("deliver");
  });

  test("without a confirmed payment the next step is blocked with one reason and Entregar directamente is hidden", async () => {
    await mount(stateOf(noPayment));
    const ship = button("Marcar enviado")!;
    expect(ship.getAttribute("aria-disabled")).toBe("true");
    expect(document.getElementById(ship.getAttribute("aria-describedby")!)?.textContent).toBe("Se puede enviar cuando haya un pago confirmado.");
    expect(button("Entregar directamente")).toBeUndefined();
    await click(ship);
    expect(onFulfill).not.toHaveBeenCalled();
    act(() => root!.unmount());
    await mount(stateOf({ ...noPayment, delivery: storeDelivery }));
    expect(text()).toContain("Se puede entregar cuando haya un pago confirmado.");
    expect(button("Marcar entregado")!.getAttribute("aria-disabled")).toBe("true");
  });

  test("waiting stock and unsaved changes block with their own reason; a running action blocks without one", async () => {
    await mount(stateOf({ stockDue: { kind: "waiting", shortItems: [{ variantId: order1042().items[0]!.variantId, available: 0 }] } }));
    expect(text()).toContain("Para enviar falta stock de Traje de Príncipe Azul (M).");
    act(() => root!.unmount());
    await mount(stateOf(), { unsaved: true });
    expect(text()).toContain("Guarda o descarta los cambios primero.");
    expect(button("Marcar enviado")!.getAttribute("aria-disabled")).toBe("true");
    act(() => root!.unmount());
    await mount(stateOf(), { busy: true });
    expect(button("Marcar enviado")!.getAttribute("aria-disabled")).toBe("true");
    expect(button("Marcar enviado")!.getAttribute("aria-describedby")).toBeNull();
  });

  test("a shipped order has no Editar, says when it left and offers Marcar entregado", async () => {
    await mount(stateOf({ deliveryStatus: "shipped", shippedAt: at, stockDeducted: true }));
    expect(header()).toBe("EntregaEnviado");
    expect(text()).toContain("Enviado el 30 oct, 10:00.");
    await click(button("Marcar entregado"));
    expect(onFulfill).toHaveBeenCalledWith("deliver");
  });

  test("a delivered order names who received it and offers nothing", async () => {
    await mount(stateOf({ deliveryStatus: "delivered", shippedAt: at, deliveredAt: at, stockDeducted: true }));
    expect(header()).toBe("EntregaEntregado");
    expect(text()).toContain("Entregado a Jorge Gonzalez el 30 oct, 10:00.");
    expect(document.querySelectorAll("button")).toHaveLength(0);
  });

  test("the order says that a message of the buyer delivered it", async () => {
    await mount(stateOf({ deliveryStatus: "delivered", shippedAt: at, deliveredAt: at, deliveredBy: "buyer_message", stockDeducted: true }));
    expect(text()).toContain("Entregado a Jorge Gonzalez el 30 oct, 10:00 · por un mensaje del cliente.");
  });

  test("the order says that a voucher shipped it", async () => {
    await mount(stateOf({ deliveryStatus: "shipped", shippedAt: at, shippedByVoucher: { courier: "Shalom" }, stockDeducted: true }));
    expect(text()).toContain("Enviado el 30 oct, 10:00 · por el voucher de Shalom.");
  });

  test("a cancelled order says when, and that the stock came back when it had been deducted", async () => {
    await mount(stateOf({ cancelled: true, status: "cancelled", cancelledAt: at, stockDeductedAt: at }));
    expect(header()).toBe("Entrega");
    expect(text()).toContain("Pedido cancelado el 30 oct, 10:00. El stock de los productos se devolvió al inventario.");
    expect(document.querySelectorAll("button")).toHaveLength(0);
  });

  test("a cancelled order without a delivery leaves nothing to define", async () => {
    await mount(stateOf({ cancelled: true, status: "cancelled", cancelledAt: at, delivery: null }));
    expect(text()).not.toContain("Entrega por definir");
    expect(text()).toContain("Pedido cancelado el 30 oct, 10:00.");
  });

  test("an order delivered without a delivery method leaves nothing to define", async () => {
    await mount(stateOf({ delivery: null, deliveryStatus: "delivered", status: "completed", deliveredAt: at }));
    expect(text()).not.toContain("Entrega por definir");
  });

  test("primaryOperation follows the state", () => {
    expect(primaryOperation(order1042())).toBe("ship");
    expect(primaryOperation(order1042({ delivery: storeDelivery }))).toBe("deliver");
    expect(primaryOperation(order1042({ deliveryStatus: "shipped" }))).toBe("deliver");
    expect(primaryOperation(order1042({ deliveryStatus: "delivered" }))).toBeNull();
    expect(primaryOperation(order1042({ cancelled: true }))).toBeNull();
  });
});
