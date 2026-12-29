// @vitest-environment jsdom
import { CountryPlaces } from "@core/app/components/places";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { OrderDeliveryCard } from "@core/src/features/orders/presentation/order-delivery-card";
import {
  buildCreateRequest, buildEditRequest, changesSaleDocument, clearCustomer, estimate, initialDraft, invalidFields, isEmptyDraft, refreshFromLoader, unsavedParts, setCustomer, type DeliveryDraft, type OrderViewState,
} from "@core/src/features/orders/presentation/order-view-state";
import { applyRateRecovery } from "@core/src/features/orders/presentation/new-sale-outcome";

vi.mock("@core/app/components/district-selector", () => ({
  DistrictSelector: ({ value, onChange, disabled, invalid }: { value: string | null; onChange: (code: string | null) => void; disabled?: boolean; invalid?: boolean }) => <>
    <button type="button" data-testid="district" data-value={value ?? ""} data-invalid={String(invalid === true)} disabled={disabled} onClick={() => onChange("150122")}>Distrito</button>
    <button type="button" data-testid="other-district" onClick={() => onChange("150101")}>Otro distrito</button>
    <button type="button" data-testid="other-province" onClick={() => onChange(null)}>Otra provincia</button></>,
}));
import { quotationBody } from "@core/src/features/orders/presentation/quotation.fixture";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** What core quotes; the calls count the quotations stored. */
const quote = vi.fn<() => unknown>();
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const otherRateId = "00000000-0000-4000-8000-0000000000e3";
const orderId = "00000000-0000-4000-8000-000000001042";
const rateId = "00000000-0000-4000-8000-0000000000e1";
const newRateId = "00000000-0000-4000-8000-0000000000e2";
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const recipient = { name: "Jorge Gonzalez", phone: "+51977909427", identity: { kind: "absent" as const } };
const homeDelivery = {
  method: "home" as const, recipient,
  destination: { address: "Av. Lima 123", district: "Miraflores", instructions: null, country: "PE" as const, districtCode: "150122", province: "Lima", department: "Lima" },
  pricing: { quotationId: "00000000-0000-4000-8000-0000000000f1", rateId, optionId: "00000000-0000-4000-8000-0000000000f2", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
  recordedBy: { kind: "seller" as const, userId: "user-1" },
};
const agencyDelivery = {
  method: "agency" as const, recipient: { ...recipient, identity: { kind: "document" as const, documentType: "national_id" as const, document: "12345678" } },
  destination: { country: "PE" as const, districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" },
  pricing: homeDelivery.pricing, courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Olva Courier" },
  agency: { id: "00000000-0000-4000-8000-0000000000c2", name: "Agencia Centro", address: "Jr. Callao 456", location: { country: "PE" as const, districtCode: "150101", district: "Lima", province: "Lima", department: "Lima" } },
  recordedBy: { kind: "seller" as const, userId: "user-1" },
};
const order = (patch: Partial<OrderAggregateResponse> = {}) => ({
  id: orderId, buyer: { contactId: null, name: "Jorge Gonzalez", phone: "+51977909427" }, cancelled: false, deliveryStatus: "pending", stockDeducted: false, stockDue: null,
  items: [], payments: [], paidAmount: pen(0), delivery: homeDelivery, itemsTotal: pen(298), deliveryCost: pen(5), deliveryCharge: pen(0), extraFeeCharge: pen(0), total: pen(298), ...patch,
}) as unknown as OrderAggregateResponse;
const revisions = { items: "A".repeat(43), customer: "B".repeat(43), delivery: "C".repeat(43) };
const savedState = (patch: Partial<OrderAggregateResponse> = {}) => initialDraft({ kind: "saved", order: order(patch), revisions, lineCatalog: null });
const newState = () => initialDraft({ kind: "new", orderId, currency: "PEN" });

const settings = { version: 1, agency: { enabled: false }, couriers: [], home: { enabled: true }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Jr. Unión 1", instructions: null } } } as unknown as DeliverySettingsResponse;
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

describe("OrderDeliveryCard", () => {
  let root: Root | undefined;
  let latest: OrderViewState;
  let setState: (update: (state: OrderViewState) => OrderViewState) => void;
  beforeEach(() => {
    quote.mockReturnValue(quotationBody([newRateId, 12]));
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      // Core answers for the district it was asked.
      const { districtCode } = (JSON.parse(String(init.body)) as { destination: { districtCode: string } }).destination;
      const body = quote() as { destination: object };
      return Response.json({ ...body, destination: { ...body.destination, districtCode } }, { status: 201 });
    }));
  });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.clearAllMocks(); vi.unstubAllGlobals(); });

  function Harness({ initial, settings: provided }: { initial: OrderViewState; settings: DeliverySettingsResponse | null }) {
    const [state, set] = useState(initial);
    latest = state; setState = (update) => set(update);
    return <CountryPlaces country="PE"><I18nextProvider i18n={i18n}><MemoryRouter>
      <OrderDeliveryCard state={state} settings={provided} invalid={invalidFields(state)} settingsHref="/pe/settings/delivery"
        onChange={(delivery: DeliveryDraft) => set(current => ({ ...current, draft: { ...current.draft, delivery } }))}
        onDeliverImmediatelyChange={(deliverImmediately) => set(current => ({ ...current, draft: { ...current.draft, deliverImmediately } }))} />
    </MemoryRouter></I18nextProvider></CountryPlaces>;
  }
  async function mount(initial: OrderViewState, provided: DeliverySettingsResponse | null = settings) {
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(withQueries(<Harness initial={initial} settings={provided} />)));
  }
  const rows = () => [...document.querySelectorAll<HTMLElement>("#order-delivery-rateId label")];
  const radio = (name: string) => rows().find(row => row.textContent!.includes(name))!.querySelector<HTMLButtonElement>("[role=radio]")!;
  const choose = (name: string) => act(async () => { radio(name).click(); });
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === name);
  const press = (name: string) => act(async () => { button(name)!.click(); });
  const field = (id: string) => document.getElementById(`order-delivery-${id}`) as HTMLInputElement;
  const type = (id: string, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value);
    field(id).dispatchEvent(new Event("input", { bubbles: true }));
  });
  const same = () => document.getElementById("order-delivery-same") as HTMLElement;

  test("starts a new sale undefined and Dejar por definir empties a half-filled delivery", async () => {
    await mount(newState());
    expect(document.body.textContent).toContain("Entrega por definir. Puedes guardar sin entrega y elegirla después.");
    expect(button("Dejar por definir")).toBeUndefined();
    await district();
    await settle();
    await type("address", "Av. Lima 123");
    await press("Dejar por definir");
    expect(latest.draft.delivery).toMatchObject({ tab: "none", fields: { districtCode: null, address: "" } });
    const line = { variantId: "00000000-0000-4000-8000-0000000000a1", productName: "Corona", attributes: {}, sku: null, unitPrice: pen(35), quantityText: "1", stock: 5, sellable: true };
    await act(async () => setState(state => ({ ...state, draft: { ...state.draft, items: [line] } })));
    const request = buildCreateRequest(latest);
    expect(request.success && request.data.delivery).toBeFalsy();
    expect(invalidFields(latest)).toEqual([]);
  });
  test("lists store pickup even before a district is chosen, and only when it is on", async () => {
    await mount(newState());
    expect(rows().map(row => row.textContent)).toEqual([expect.stringContaining("Recojo en tienda")]);
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount(newState(), { ...settings, store: { enabled: false, pickupPoint: null } } as DeliverySettingsResponse);
    expect(rows()).toEqual([]);
  });
  test("offers no Dejar por definir on a saved order with a delivery", async () => {
    await mount(savedState());
    expect(button("Dejar por definir")).toBeUndefined();
    expect(document.body.textContent).toContain("Una entrega guardada se puede cambiar, pero no quitar.");
  });
  test("starts Igual que el cliente unchecked when the saved recipient differs", async () => {
    await mount(savedState({ delivery: { ...homeDelivery, recipient: { ...recipient, name: "María Pérez", phone: "+51911111111" } } as never }));
    expect(same().getAttribute("aria-checked")).toBe("false");
    expect(field("name").value).toBe("María Pérez");
  });

  test("unchecks Igual que el cliente and keeps the mirrored values on Quitar cliente", async () => {
    await mount(savedState());
    expect(same().getAttribute("aria-checked")).toBe("true");
    await act(async () => setState(clearCustomer));
    expect(same().getAttribute("aria-checked")).toBe("false");
    expect(field("name").value).toBe("Jorge Gonzalez");
  });

  test("mirrors the customer while checked and unchecks when the recipient is edited", async () => {
    await mount(savedState());
    await act(async () => setState(state => setCustomer(state, { kind: "copy", name: "Ana", phone: "+51922222222" })));
    expect(field("name").value).toBe("Ana");
    await type("name", "Otra persona");
    expect(same().getAttribute("aria-checked")).toBe("false");
    await act(async () => setState(state => setCustomer(state, { kind: "copy", name: "Beto", phone: "+51933333333" })));
    expect(field("name").value).toBe("Otra persona");
  });

  test("sets the quoted price of the chosen rate so a replaced delivery can be saved", async () => {
    quote.mockReturnValue(quotationBody([newRateId, 12], [otherRateId, 9]));
    await mount(savedState());
    await settle();
    await act(async () => { rows()[1]!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
    expect(latest.draft.delivery.fields).toMatchObject({ rateId: newRateId, ratePrice: pen(12) });
    expect(document.body.textContent).toContain("Costo de entrega (interno)");
  });
  test("names the incomplete delivery differently on a new sale and on a saved delivery", async () => {
    quote.mockReturnValue(quotationBody([newRateId, 12], [otherRateId, 9]));
    await mount(newState());
    await district();
    await settle();
    expect(document.body.textContent).toContain("Completa la entrega o elige Por definir.");
    expect(document.body.textContent).toContain("Elige un envío.");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount(savedState());
    await type("address", "");
    expect(document.body.textContent).toContain("Completa la entrega o descarta sus cambios.");
    expect(document.body.textContent).toContain("Escribe la dirección.");
    expect(field("address").getAttribute("aria-invalid")).toBe("true");
  });
  test("shows Elegida por el comprador while the buyer's choice stands and the internal cost of the stored delivery", async () => {
    await mount(savedState({ delivery: { ...homeDelivery, recordedBy: { kind: "buyer" } } as never }));
    expect(document.body.textContent).toContain("Elegida por el comprador");
    expect(document.body.textContent).toContain("Costo de entrega (interno)");
  });

  test("offers Marcar como entregado al guardar only on a new sale and marks it until there is a payment", async () => {
    const start = newState();
    const line = { variantId: "00000000-0000-4000-8000-0000000000a1", productName: "Corona", attributes: {}, sku: null, unitPrice: pen(35), quantityText: "1", stock: 5, sellable: true };
    await mount({ ...start, draft: { ...start.draft, items: [line] } });
    const box = document.getElementById("order-delivery-deliverImmediately")!;
    expect(box).not.toBeNull();
    await act(async () => { box.click(); });
    expect(latest.draft.deliverImmediately).toBe(true);
    expect(document.body.textContent).toContain("Para marcarlo entregado, registra al menos un pago. Puede ser un pago parcial.");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount(savedState());
    expect(document.getElementById("order-delivery-deliverImmediately")).toBeNull();
  });

  test("locks the fields of a shipped order with its note and has no fulfillment buttons any more", async () => {
    await mount(savedState({ deliveryStatus: "shipped" }));
    expect(document.body.textContent).toContain("La entrega ya salió; no se puede cambiar.");
    expect(document.body.textContent).not.toContain("Marcar enviado");
    expect(document.body.textContent).not.toContain("Marcar entregado");
    expect(field("name").matches(":disabled")).toBe(true);
    expect(rows().every(row => row.querySelector<HTMLButtonElement>("[role=radio]")!.disabled)).toBe(true);
  });

  test("a live boleta freezes nothing of the delivery and says nothing of it", async () => {
    await mount(savedState({ taxSubmissionLock: { status: "issued" } }));
    expect(document.body.textContent).not.toMatch(/boleta|factura/);
    expect(radio("Entrega actual").disabled).toBe(false);
    expect(document.querySelector<HTMLButtonElement>("[data-testid=district]")!.disabled).toBe(false);
    expect(field("name").matches(":disabled")).toBe(false);
    expect(field("address").matches(":disabled")).toBe(false);
  });

  test("offers the configuration link when no method is enabled", async () => {
    await mount(newState(), { ...settings, home: { enabled: false }, store: { enabled: false, pickupPoint: null } } as DeliverySettingsResponse);
    expect(document.body.textContent).toContain("Configurar modalidades de entrega");
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/pe/settings/delivery");
  });

  test("lists a saved agency delivery as the current one while its option is not offered", async () => {
    await mount(savedState({ delivery: agencyDelivery as never }), { ...settings, agency: { enabled: true } } as DeliverySettingsResponse);
    await settle();
    expect(rows()[0]!.textContent).toContain("Olva Courier");
    expect(rows()[0]!.textContent).toContain("Entrega actual");
    expect(radio("Entrega actual").getAttribute("aria-checked")).toBe("true");
    const agencies = document.getElementById("order-delivery-agencyId")!;
    expect(agencies.textContent).toContain("Agencia Centro");
    expect(agencies.textContent).toContain("Agencia actual");
  });
  test("opening a saved order quotes its district once, asking for the days of the saved option", async () => {
    await mount(savedState());
    await settle();
    expect(quote).toHaveBeenCalledTimes(1);
    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect(JSON.parse(String(init!.body))).toEqual({ destination: { country: "PE", districtCode: "150122" }, savedOptionId: homeDelivery.pricing.optionId });
    expect(new Headers(init!.headers).get("x-delivery-dispatch")).toBe("1");
    expect(latest.draft.delivery.fields.rateId).toBe(rateId);
  });
  test("quotes again after a refused save without choosing the district again, and a revalidation keeps the rate picked afterwards", async () => {
    let quotations = 0;
    quote.mockImplementation(() => quotationBody([`00000000-0000-4000-8000-00000000010${++quotations}`, 12]));
    await mount(savedState());
    await settle();
    expect(quote).toHaveBeenCalledTimes(1);
    for (const refusal of [{ price: pen(12) }, "clear" as const]) {
      const before = quote.mock.calls.length;
      await act(async () => setState((state) => applyRateRecovery(state, refusal)));
      await settle();
      expect(quote).toHaveBeenCalledTimes(before + 1);
      expect(latest.draft.delivery.fields.districtCode).toBe("150122");
    }
    await act(async () => { rows()[1]!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
    const picked = latest.draft.delivery.fields.rateId;
    expect(picked).toBe(`00000000-0000-4000-8000-00000000010${quotations}`);
    const calls = quote.mock.calls.length;
    await act(async () => setState((state) => refreshFromLoader(state, { order: order(), revisions, lineCatalog: null })));
    await settle();
    expect(quote).toHaveBeenCalledTimes(calls);
    expect(latest.draft.delivery.fields.rateId).toBe(picked);
  });
  test("shows the saved rate of a locked home order as the internal cost", async () => {
    await mount(savedState({ deliveryStatus: "delivered" }));
    expect(document.body.textContent).toContain("Costo de entrega (interno): S/");
    expect(quote).not.toHaveBeenCalled();
  });

  test("disables everything on a cancelled order and keeps showing its delivery", async () => {
    await mount(savedState({ cancelled: true }));
    expect(field("name").matches(":disabled")).toBe(true);
    expect(radio("Entrega actual").disabled).toBe(true);
    expect(document.body.textContent).toContain("Costo de entrega (interno)");
  });

  test("explains a locked delivery once, without the note about clearing a saved delivery", async () => {
    await mount(savedState({ deliveryStatus: "shipped" }));
    expect(document.body.textContent).toContain("La entrega ya salió; no se puede cambiar.");
    expect(document.body.textContent).not.toContain("Una entrega guardada se puede cambiar, pero no quitar.");
    act(() => root!.unmount());
    await mount(savedState({ deliveryStatus: "delivered" }));
    expect(document.body.textContent).toContain("El pedido ya se entregó; la entrega no se puede cambiar.");
    expect(document.body.textContent).not.toContain("Una entrega guardada se puede cambiar, pero no quitar.");
  });

  test("a cancelled order shows its delivery read-only without notes about changing it", async () => {
    await mount(savedState({ cancelled: true }));
    expect(document.body.textContent).not.toContain("Una entrega guardada se puede cambiar, pero no quitar.");
  });

  test("keeps the locked recipient when the customer changes", async () => {
    await mount(savedState({ deliveryStatus: "shipped" }));
    await act(async () => setState(state => setCustomer(state, { kind: "copy", name: "Ana", phone: "+51922222222" })));
    expect(field("name").value).toBe("Jorge Gonzalez");
  });

  test("keeps the internal cost while only the reference of a saved delivery is amended", async () => {
    await mount(savedState());
    await type("instructions", "Portón verde");
    expect(latest.draft.delivery.fields.rateId).toBe(rateId);
    expect(document.body.textContent).toContain("Costo de entrega (interno): S/");
  });

  test("marks the option list with a focus target when the district is chosen but no option is", async () => {
    quote.mockReturnValue(quotationBody());
    await mount(newState());
    await district();
    await settle();
    const target = document.getElementById("order-delivery-rateId")!;
    expect(target.parentElement!.getAttribute("data-invalid")).toBe("true");
    expect(invalidFields(latest).map(mark => mark.field)).toContain("rateId");
    expect(document.body.textContent).toContain("No hay envíos para Miraflores.");
  });
  test("a delivery no longer offered is shown first at its agreed price and can be corrected", async () => {
    await mount(savedState(), { ...settings, home: { enabled: false } } as DeliverySettingsResponse);
    await settle();
    expect(rows()[0]!.textContent).toContain("Entrega actual");
    expect(rows()[0]!.textContent).toContain("S/");
    expect(radio("Entrega actual").getAttribute("aria-checked")).toBe("true");
    expect(rows()[0]!.textContent).toContain("Entrega actual · Ya no se ofrece");
    await type("phone", "912345678");
    expect(sent()).toEqual({ base: revisions.delivery,
      change: { kind: "amend", amendment: { method: "home", recipient: { ...recipient, phone: "+51912345678" }, address: "Av. Lima 123", instructions: null } } });
    expect(estimate(latest)).toMatchObject({ success: true, data: { delivery: pen(0) } });
  });
  test("brings the saved place back when the seller returns to the current delivery", async () => {
    await mount(savedState());
    await settle();
    await choose("Recojo en tienda");
    expect(latest.draft.delivery.tab).toBe("store");
    await choose("Entrega actual");
    expect(latest.draft.delivery.fields).toMatchObject({ districtCode: "150122", rateId, address: "Av. Lima 123" });
    expect(latest.draft.delivery.tab).toBe("home");
  });
  test("a single option for the district is selected without a click", async () => {
    await mount(newState());
    await district();
    await settle();
    expect(latest.draft.delivery.fields).toMatchObject({ rateId: newRateId, ratePrice: pen(12) });
    expect(invalidFields(latest).map(mark => mark.field)).not.toContain("rateId");
  });
  test("keeps the choice when the district offers several options", async () => {
    quote.mockReturnValue(quotationBody([newRateId, 12], [otherRateId, 9]));
    await mount(newState());
    await district();
    await settle();
    expect(latest.draft.delivery.fields.rateId).toBe("");
  });
  test("the home or agency recipient phone shows «PE +51» and «987654321» like the customer", async () => {
    await mount(setCustomer(savedState(), { kind: "copy", name: "Ana", phone: "+51987654321" }));
    await act(async () => setState(state => ({ ...state, draft: { ...state.draft, delivery: { ...state.draft.delivery, sameAsCustomer: false, fields: { ...state.draft.delivery.fields, phone: "+51987654321" } } } })));
    const input = field("phone");
    expect(input.value).toBe("987654321");
    expect(input.closest("[data-slot=field], div")?.parentElement?.textContent).toContain("PE +51");
    expect(document.body.textContent).not.toContain("+51987654321");
    await type("phone", "912345678");
    expect(latest.draft.delivery.fields.phone).toBe("+51912345678");
  });

  test("the store pickup recipient phone stays free text", async () => {
    await mount(savedState({ delivery: { method: "store", recipient, pickupPoint: { name: "Tienda", address: "Jr. Unión 1", instructions: null }, recordedBy: { kind: "seller", userId: "user-1" } } as never }));
    expect(field("phone").value).toBe("+51977909427");
    expect(document.body.textContent).not.toContain("PE +51");
    await type("phone", "ext 12");
    expect(latest.draft.delivery.fields.phone).toBe("ext 12");
  });

  const district = () => act(async () => { document.querySelector<HTMLButtonElement>("[data-testid=district]")!.click(); });
  const editFields = (patch: object) => act(async () => setState(state => ({ ...state, draft: { ...state.draft, delivery: { ...state.draft.delivery, fields: { ...state.draft.delivery.fields, ...patch } } } })));

  test("a district is quoted once, and locking and unlocking the form does not quote it again", async () => {
    await mount(savedState());
    await district();
    await settle();
    await act(async () => setState(state => ({ ...state, loaded: { ...state.loaded!, order: order({ cancelled: true }) } })));
    await act(async () => setState(state => ({ ...state, loaded: { ...state.loaded!, order: order() } })));
    await settle();
    expect(quote).toHaveBeenCalledTimes(1);
  });

  test("changing the district quickly offers only the options of the last one", async () => {
    const answers: (() => void)[] = [];
    const at = (districtCode: string, id: string) => ({ ...quotationBody([id, 12]), destination: { country: "PE", districtCode, address: null, instructions: null } });
    vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>(resolve => {
      const code = (JSON.parse(String(init.body)) as { destination: { districtCode: string } }).destination.districtCode;
      answers.push(() => resolve(Response.json(at(code, code === "150122" ? newRateId : otherRateId), { status: 201 })));
    })));
    await mount(newState());
    await district();
    await editFields({ districtCode: "150101" });
    await act(async () => answers[1]!());
    await settle();
    await act(async () => answers[0]!());
    await settle();
    expect(latest.draft.delivery.fields.rateId).toBe(otherRateId);
  });
  test("a failed quotation is asked again only with Reintentar", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", fetcher);
    await mount(savedState());
    await settle();
    await act(async () => setState(state => ({ ...state, loaded: { ...state.loaded!, order: order({ cancelled: true }) } })));
    await act(async () => setState(state => ({ ...state, loaded: { ...state.loaded!, order: order() } })));
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => { [...document.querySelectorAll("button")].find(item => item.textContent === "Reintentar")!.click(); });
    await settle();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  test("a save refused for a stale rate quotes again and clears the rate that is gone", async () => {
    await mount(savedState());
    await settle();
    await act(async () => { rows()[1]!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
    expect(latest.draft.delivery.fields.rateId).toBe(newRateId);
    quote.mockReturnValue(quotationBody([otherRateId, 9], [rateId, 12]));
    await act(async () => setState(state => applyRateRecovery(state, "clear")));
    await settle();
    expect(quote).toHaveBeenCalledTimes(2);
    expect(latest.draft.delivery.fields.rateId).toBe("");
  });
  test("returning to the saved place after quoting keeps its rate, picks no other and leaves the order without changes", async () => {
    await mount(savedState());
    await settle();
    const saved = latest.draft.delivery.fields;
    await choose("Recojo en tienda");
    await choose("Entrega actual");
    await editFields({ districtCode: "150101", rateId: "" });
    await settle();
    await editFields({ districtCode: "150122" });
    await choose("Entrega actual");
    await settle();
    expect(latest.draft.delivery.fields).toMatchObject({ districtCode: saved.districtCode, rateId: saved.rateId, address: saved.address });
    expect(unsavedParts(latest)).toEqual([]);
  });

  // Delivery options with dispatch days.
  const shalomId = "00000000-0000-4000-8000-0000000000d1";
  const motoId = homeDelivery.pricing.optionId;
  const dispatch = { days: ["2026-12-29", "2026-12-31"], transitDays: 2 };
  const homeRate = (patch: object = {}) => ({ id: newRateId, optionId: motoId, method: "home", name: "Motorizado", zoneName: "Lima", price: pen(14), deliveryPayment: "prepaid", extraFee: null, dispatch: null, ...patch });
  const agencyRate = (patch: object = {}) => ({ id: otherRateId, optionId: shalomId, method: "agency", name: "Shalom", zoneName: "Lima", price: pen(9), deliveryPayment: "prepaid", extraFee: null, dispatch, level: "district",
    agencies: [{ id: "00000000-0000-4000-8000-0000000000c3", name: "Shalom Surquillo", address: "Av. Angamos 1", location: { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA", department: "LIMA" },
      courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Shalom" } }], ...patch });
  const quoted = (rates: readonly object[], saved: object | null = { dispatch: null }) => quote.mockReturnValue({ id: "00000000-0000-4000-8000-0000000000f9", createdAt: "2026-12-24T00:00:00Z",
    destination: { country: "PE", districtCode: "150122", address: null, instructions: null }, rates, savedOption: saved });
  const day = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-slot=toggle-group] button")].find(item => item.textContent === label)!;
  /** What **Guardar cambios** would send of the delivery; the order of these tests has no lines, so one is put back. */
  const sent = () => {
    const items = [{ variantId: "00000000-0000-4000-8000-0000000000a1", productName: "Corona", attributes: {}, sku: null, unitPrice: pen(35), quantityText: "1", stock: 5, sellable: true }];
    const request = buildEditRequest({ ...latest, draft: { ...latest.draft, items }, base: { ...latest.base!, items: { ...latest.base!.items, saved: items } } });
    return request.success ? request.data.delivery : null;
  };
  const identify = () => editFields({ documentType: "national_id", document: "12345678" });
  const withDay = (scheduledDispatchDate: string, deliveryTransitDays: number | null) => savedState({ scheduledDispatchDate, deliveryTransitDays } as never);

  test("the form keeps the district when the option changes and asks one quotation", async () => {
    quoted([homeRate(), agencyRate()]);
    await mount(savedState(), { ...settings, agency: { enabled: true } } as DeliverySettingsResponse);
    await settle();
    await choose("Shalom");
    expect(latest.draft.delivery).toMatchObject({ tab: "agency", day: "2026-12-29", fields: { districtCode: "150122", rateId: otherRateId, agencyId: "00000000-0000-4000-8000-0000000000c3" } });
    expect(quote).toHaveBeenCalledTimes(1);
  });

  test("correcting only the recipient sends an amendment and quotes nothing more", async () => {
    quoted([homeRate()]);
    await mount(savedState());
    await settle();
    await type("name", "Otra persona");
    expect(sent()).toEqual({ base: revisions.delivery, change: { kind: "amend", amendment: expect.objectContaining({ method: "home" }) } });
    expect(quote).toHaveBeenCalledTimes(1);
    expect(rows()[0]!.textContent).toContain("5.00");
  });

  test("choosing another option shows its price and the new total before saving", async () => {
    quoted([homeRate(), agencyRate()]);
    await mount(savedState({ deliveryCharge: pen(5), total: pen(303) }));
    await settle();
    await choose("Shalom");
    await identify();
    expect(rows()[1]!.textContent).toContain("9.00");
    expect(estimate(latest)).toMatchObject({ success: true, data: { delivery: pen(9) } });
    expect(sent()).toMatchObject({ change: { kind: "replace", expectedPrice: pen(9) }, dispatch: { day: "2026-12-29" } });
  });

  test("changing only the day keeps the saved delivery and asks no confirmation of the sale document", async () => {
    quoted([homeRate({ dispatch })], { dispatch });
    await mount(withDay("2026-12-29", 2));
    await settle();
    await act(async () => { day("jue 31 dic").click(); });
    expect(sent()).toEqual({ base: revisions.delivery, dispatch: { day: "2026-12-31" } });
    expect(changesSaleDocument(latest)).toBe(false);
    expect(invalidFields(latest).filter(mark => mark.section === "delivery")).toEqual([]);
    expect(document.body.textContent).toContain("Llega aproximadamente el sáb 2 ene");
  });

  test("the form announces the day that will be cleared and keeps a noted one", async () => {
    quoted([homeRate({ dispatch }), agencyRate({ dispatch: null })], { dispatch });
    await mount(withDay("2026-12-31", 2));
    await settle();
    await choose("Recojo en tienda");
    expect(document.body.textContent).toContain("Se quitará el día de despacho: jue 31 dic.");
    expect(sent()).toMatchObject({ dispatch: { day: null } });
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount(withDay("2026-12-31", null));
    await settle();
    await choose("Shalom");
    await identify();
    expect(document.body.textContent).not.toContain("Se quitará");
    expect(sent()).toMatchObject({ dispatch: { day: "2026-12-31" } });
  });

  test("announces that a day noted by hand changes to one the option ships", async () => {
    quoted([homeRate(), agencyRate()]);
    await mount(withDay("2026-12-30", null));
    await settle();
    await choose("Shalom");
    expect(document.body.textContent).toContain("El día de despacho cambia de mié 30 dic a mar 29 dic.");
  });

  test("an agency with Sin documento asks for the document of who receives", async () => {
    quoted([homeRate(), agencyRate()]);
    await mount(savedState());
    await settle();
    const message = "Escribe el documento de quien recibe.";
    expect(document.body.textContent).not.toContain(message);
    await choose("Shalom");
    expect(latest.draft.delivery.fields.documentType).toBe("absent");
    expect(document.body.textContent).toContain(message);
    await identify();
    expect(document.body.textContent).not.toContain(message);
  });

  test.each([["province", "Estas son las de la provincia de Lima."], ["department", "Estas son las del departamento de Lima."]])(
    "the notice of the agencies of the %s names the places in normal case", async (level, others) => {
      quoted([homeRate(), agencyRate({ level })]);
      await mount(savedState());
      await settle();
      await choose("Shalom");
      expect(document.body.textContent).toContain(`No hay agencias en Miraflores. ${others}`);
    });

  test("Sin día saves the delivery without a day", async () => {
    quoted([homeRate(), agencyRate()]);
    await mount(savedState());
    await settle();
    await choose("Shalom");
    await identify();
    await act(async () => { day("Sin día").click(); });
    expect(latest.draft.delivery.day).toBeNull();
    expect(sent()).toMatchObject({ change: { kind: "replace" }, dispatch: { day: null } });
  });

  test("an order without delivery shows its day and clears it", async () => {
    await mount(savedState({ delivery: null, scheduledDispatchDate: "2026-12-31" } as never));
    expect(day("jue 31 dic").getAttribute("data-state")).toBe("on");
    await act(async () => { day("Sin día").click(); });
    expect(sent()).toEqual({ base: revisions.delivery, dispatch: { day: null } });
    expect(invalidFields(latest).filter(mark => mark.section === "delivery")).toEqual([]);
  });

  test("store pickup is chosen without a district and a sale is saved with the delivery undefined", async () => {
    const line = { variantId: "00000000-0000-4000-8000-0000000000a1", productName: "Corona", attributes: {}, sku: null, unitPrice: pen(35), quantityText: "1", stock: 5, sellable: true };
    const start = newState();
    await mount({ ...start, draft: { ...start.draft, items: [line] } });
    expect(buildCreateRequest(latest)).toMatchObject({ success: true });
    await choose("Recojo en tienda");
    expect(latest.draft.delivery.tab).toBe("store");
    expect(latest.draft.delivery.fields.districtCode).toBeNull();
    expect(quote).not.toHaveBeenCalled();
  });

  test("a sale delivered on saving hides the day and sends none", async () => {
    quoted([homeRate({ dispatch })], null);
    const line = { variantId: "00000000-0000-4000-8000-0000000000a1", productName: "Corona", attributes: {}, sku: null, unitPrice: pen(35), quantityText: "1", stock: 5, sellable: true };
    const start = newState();
    await mount({ ...start, draft: { ...start.draft, items: [line], customer: { kind: "new", name: "Ana", phone: "+51922222222", document: null }, delivery: { ...start.draft.delivery, fields: { ...start.draft.delivery.fields, name: "Ana", phone: "+51922222222" } } } });
    await district();
    await settle();
    await type("address", "Av. Lima 1");
    const first = buildCreateRequest(latest);
    expect(first.success && first.data.scheduledDispatchDate).toBe("2026-12-29");
    await act(async () => setState(state => ({ ...state, draft: { ...state.draft, deliverImmediately: true, payments: [{ paymentId: "00000000-0000-4000-8000-0000000000d9", amount: "10", method: "bank_transfer", deductStockIfPartial: false }] } })));
    expect(document.querySelector("[data-slot=toggle-group]")).toBeNull();
    const second = buildCreateRequest(latest);
    expect(second.success).toBe(true);
    expect(second.success && second.data.scheduledDispatchDate).toBeUndefined();
  });

  // Returning to what was saved, the day and the courier of the saved option.
  const otherDistrict = (testid = "other-district") => act(async () => { document.querySelector<HTMLButtonElement>(`[data-testid=${testid}]`)!.click(); });
  const agencyRows = () => [...document.querySelectorAll<HTMLElement>("#order-delivery-agencyId label")];
  const chooseAgencyRow = (name: string) => act(async () => { agencyRows().find(row => row.textContent!.includes(name))!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
  const courierId = "00000000-0000-4000-8000-0000000000c1";
  const agencyOf = (id: string, name: string, courier = courierId) => ({ id, name, address: "Av. Angamos 1", location: { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA", department: "LIMA" },
    courier: { id: courier, name: "Shalom" } });
  const surquillo = agencyOf("00000000-0000-4000-8000-0000000000c3", "Shalom Surquillo");
  const centro = agencyOf(agencyDelivery.agency.id, "Agencia Centro");
  const shalom = (patch: object = {}) => agencyRate({ agencies: [centro, surquillo], ...patch });
  const savedShalom = { ...agencyDelivery, pricing: { ...agencyDelivery.pricing, optionId: shalomId } };
  const agencySettings = { ...settings, agency: { enabled: true } } as DeliverySettingsResponse;
  const agencyOrder = (day: string, transit: number | null = 2) => savedState({ delivery: savedShalom, scheduledDispatchDate: day, deliveryTransitDays: transit } as never);

  test("changing the province clears the district and keeps the address", async () => {
    await mount(savedState());
    await settle();
    await otherDistrict("other-province");
    expect(latest.draft.delivery.fields).toMatchObject({ districtCode: null, rateId: "", address: "Av. Lima 123" });
    expect(document.querySelector("[data-testid=district]")!.getAttribute("data-value")).toBe("");
    expect(invalidFields(latest).map(mark => mark.field)).toContain("districtCode");
  });

  test("store pickup keeps announcing the cleared day when the district changes", async () => {
    quoted([homeRate({ dispatch })], { dispatch });
    await mount(withDay("2026-12-31", 2));
    await settle();
    await choose("Recojo en tienda");
    await otherDistrict();
    await settle();
    expect(document.body.textContent).toContain("Se quitará el día de despacho: jue 31 dic.");
  });

  test("a new sale with only a district is not empty", async () => {
    quoted([], null);
    await mount(newState());
    expect(isEmptyDraft(latest)).toBe(true);
    await district();
    expect(isEmptyDraft(latest)).toBe(false);
  });

  test("returning to the saved agency or district restores the saved day and leaves no changes", async () => {
    quoted([shalom()], { dispatch });
    await mount(agencyOrder("2026-12-25"), agencySettings);
    await settle();
    await chooseAgencyRow("Shalom Surquillo");
    await chooseAgencyRow("Agencia Centro");
    expect(latest.draft.delivery.day).toBe("2026-12-25");
    await otherDistrict();
    await settle();
    await district();
    await settle();
    expect(latest.draft.delivery.day).toBe("2026-12-25");
    expect(unsavedParts(latest)).toEqual([]);
  });

  test("returning to the saved agency keeps a day the seller picked", async () => {
    quoted([shalom()], { dispatch });
    await mount(agencyOrder("2026-12-25"), agencySettings);
    await settle();
    await act(async () => { day("jue 31 dic").click(); });
    await chooseAgencyRow("Shalom Surquillo");
    await chooseAgencyRow("Agencia Centro");
    expect(latest.draft.delivery.day).toBe("2026-12-31");
  });

  test("store pickup and then an option that ships the saved day keeps it", async () => {
    quoted([homeRate({ dispatch }), shalom()], { dispatch });
    await mount(withDay("2026-12-31", 2), agencySettings);
    await settle();
    await choose("Recojo en tienda");
    await choose("Shalom");
    expect(latest.draft.delivery.day).toBe("2026-12-31");
  });

  test("changing only the agency keeps a saved day that is no longer listed", async () => {
    quoted([shalom()], { dispatch });
    await mount(agencyOrder("2026-12-25"), agencySettings);
    await settle();
    await chooseAgencyRow("Shalom Surquillo");
    expect(latest.draft.delivery.day).toBe("2026-12-25");
  });

  test("a chosen day stays when a new quotation of the same option no longer offers it", async () => {
    quoted([homeRate({ dispatch }), shalom()]);
    await mount(newState(), agencySettings);
    await district();
    await settle();
    await choose("Shalom");
    await act(async () => { day("jue 31 dic").click(); });
    quoted([homeRate({ dispatch }), shalom({ id: newRateId.replace(/e2$/, "e4"), dispatch: { days: ["2026-12-29"], transitDays: 2 } })]);
    await otherDistrict();
    await settle();
    expect(latest.draft.delivery.day).toBe("2026-12-31");
  });

  test("choosing the same option after a refused save keeps the chosen day", async () => {
    quoted([homeRate({ dispatch }), shalom()]);
    await mount(newState(), agencySettings);
    await district();
    await settle();
    await choose("Shalom");
    await act(async () => { day("jue 31 dic").click(); });
    await act(async () => setState(state => applyRateRecovery(state, "clear")));
    await settle();
    await choose("Shalom");
    expect(latest.draft.delivery.day).toBe("2026-12-31");
  });

  const changedCourier = () => shalom({ price: pen(20), agencies: [agencyOf(surquillo.id, "Shalom Surquillo", "00000000-0000-4000-8000-0000000000c9")] });

  test("an option whose courier changed is not the saved delivery", async () => {
    quoted([changedCourier()]);
    await mount(savedState({ delivery: savedShalom } as never), agencySettings);
    await settle();
    expect(rows()[0]!.textContent).toContain("Ya no se ofrece");
    expect(rows()[0]!.textContent).toContain("5.00");
    expect(rows()[0]!.querySelector("[role=radio]")!.getAttribute("aria-checked")).toBe("true");
    expect(rows()[1]!.textContent).toContain("20.00");
    expect(agencyRows().map(row => row.textContent)).toEqual([expect.stringContaining("Agencia Centro")]);
  });

  test("choosing the changed option prices it today and lists only its agencies", async () => {
    quoted([changedCourier()]);
    await mount(savedState({ delivery: savedShalom } as never), agencySettings);
    await settle();
    await act(async () => { rows()[1]!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
    expect(rows()[1]!.querySelector("[role=radio]")!.getAttribute("aria-checked")).toBe("true");
    expect(latest.draft.delivery.fields).toMatchObject({ ratePrice: pen(20), agencyId: surquillo.id });
    expect(agencyRows()).toHaveLength(1);
    expect(agencyRows()[0]!.textContent).toContain("Shalom Surquillo");
    await act(async () => { rows()[0]!.querySelector<HTMLButtonElement>("[role=radio]")!.click(); });
    expect(unsavedParts(latest)).toEqual([]);
  });

  test("the current delivery is not called unoffered while options load or fail", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    await mount(savedState());
    expect(rows()[0]!.textContent).toContain("Entrega actual");
    expect(document.body.textContent).not.toContain("Ya no se ofrece");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    await mount(savedState());
    await settle();
    expect(document.body.textContent).not.toContain("Ya no se ofrece");
  });

  test("an order with only a day can clear it with every method off", async () => {
    const off = { ...settings, home: { enabled: false }, store: { enabled: false, pickupPoint: null } } as DeliverySettingsResponse;
    await mount(savedState({ delivery: null, scheduledDispatchDate: "2026-12-31" } as never), off);
    await act(async () => { day("Sin día").click(); });
    expect(sent()).toEqual({ base: revisions.delivery, dispatch: { day: null } });
  });
});
