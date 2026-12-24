// @vitest-environment jsdom
import { act, useMemo, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { SavedCustomerCard } from "@core/src/features/orders/presentation/saved-customer-card";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import type { CurrentCustomerJson } from "@core/src/features/orders/presentation/current-customer";
import { order1042, revisions, savedState } from "@core/src/features/orders/presentation/order-1042.fixture";
import type { PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";
import { withQueries } from "@core/tests/render-with-queries";

const read = vi.hoisted(() => vi.fn());
const readCustomer = vi.hoisted(() => vi.fn());
vi.mock("@core/src/features/orders/presentation/cancellation-client", () => ({ readOrderCheck: (_client: unknown, id: string) => read(id) }));
const fetchSearch = vi.hoisted(() => vi.fn());

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const carlaId = "00000000-0000-4000-8000-0000000000c1";
const rosaId = "00000000-0000-4000-8000-0000000000c2";
const yapeId = "00000000-0000-4000-8000-0000000000e1";
const bcpId = "00000000-0000-4000-8000-0000000000e2";
const companyMethods: PaymentMethodsState = { kind: "ready", methods: [
  { id: yapeId, version: 1, kind: "digital_wallet", name: "Yape Kira", visibleToBuyers: true, provider: "yape", holder: "Kira", image: null },
  { id: bcpId, version: 1, kind: "bank_transfer", name: "BCP", visibleToBuyers: true, bank: "BCP", holder: "Kira", accountNumber: "123", cci: null, image: null },
] } as PaymentMethodsState;

describe("SavedCustomerCard", () => {
  let root: Root | undefined;
  const onSaved = vi.fn();
  const sent: unknown[] = [];
  let answer: () => SaveChangesResult = () => ({ operation: "save_changes", code: "INTERNAL_ERROR" });
  beforeEach(() => {
    readCustomer.mockResolvedValue({ success: true, data: null });
    // The customer routes: the search answers what `fetchSearch` says for its text and nobody owns a typed phone or document.
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      // `GET /api/orders/:id/customer`, as `readCustomer` says it: the customer, or a read that fails.
      if (url.startsWith("/api/orders/")) {
        const found = await readCustomer(url.split("/")[3]);
        return found.success ? Response.json({ customer: found.data }) : new Response("{}", { status: 503 });
      }
      return Response.json(url.includes("conflicts") ? { byPhone: null, byDocument: null } : await fetchSearch(JSON.parse(String(init.body)).q));
    }));
  });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; sent.length = 0; methods = companyMethods; vi.clearAllMocks(); vi.unstubAllGlobals(); });

  let reload: (patch: Partial<OrderAggregateResponse>, current: CurrentCustomerJson | null) => void = () => {};
  let methods: PaymentMethodsState = companyMethods;
  function Probe({ initial }: { initial: { patch: Partial<OrderAggregateResponse>; current: CurrentCustomerJson | null } }) {
    const [loaded, setLoaded] = useState(initial);
    reload = (patch, current) => act(() => setLoaded({ patch, current }));
    const state = useMemo(() => savedState({ order: order1042(loaded.patch) }), [loaded]);
    return <SavedCustomerCard state={state} current={loaded.current} customersPath="/es-PE/customers" onSaved={onSaved} paymentMethods={methods} />;
  }
  async function mount(patch: Partial<OrderAggregateResponse> = {}, current: CurrentCustomerJson | null = null) {
    const router = createMemoryRouter([{ path: "/", element: <Probe initial={{ patch, current }} />, loader: () => null,
      action: async ({ request }) => { sent.push(await request.json()); return answer(); } }]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  }
  const card = () => document.getElementById("order-customer")!;
  const toast = () => document.querySelector("[data-slot=toast-message]")?.textContent;
  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
  /** The customer block of the dialog, its name and identity lines read as one: «Carla Ríos · DNI 45678912 · +51 977 909 427». */
  const customerLine = () => [...dialog()!.querySelectorAll("[data-testid=edit-customer-line] > span")].map(line => line.textContent).join(" · ");
  const button = (name: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === name || item.getAttribute("aria-label") === name);
  const click = (element: HTMLElement | undefined) => act(async () => { element!.click(); });
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  async function type(id: string, value: string) {
    const element = input(id);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const save = () => act(async () => { dialog()!.querySelector<HTMLFormElement>("form")!.requestSubmit(); });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  test("shows the customer, a phone link and the link to add billing data", async () => {
    await mount();
    expect(card().textContent).toContain("Jorge Gonzalez");
    expect(card().querySelector("a[href='tel:+51977909427']")?.textContent).toBe("+51 977 909 427");
    expect(button("Agregar datos de facturación", card())).toBeDefined();
    expect(button("Editar cliente", card())).toBeDefined();
  });

  test("shows the billing document over its name", async () => {
    await mount({ billing: { documentType: "tax_id", number: "20601234567", name: "Kira Store SAC", address: null } });
    expect(card().textContent).toContain("RUC 20601234567");
    expect(card().textContent).toContain("Kira Store SAC");
    expect(button("Agregar datos de facturación", card())).toBeUndefined();
  });

  test("shows Ver cliente only for a current customer with a name", async () => {
    const carla: CurrentCustomerJson = { id: carlaId, name: "Carla Ríos", phone: "+51977909427", document: null };
    await mount({}, carla);
    const link = card().querySelector<HTMLAnchorElement>("a[href='/es-PE/customers/" + carlaId + "']");
    expect(link?.textContent).toBe("Ver cliente");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({}, { ...carla, name: null });
    expect(card().textContent).not.toContain("Ver cliente");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ buyer: null }, null);
    expect(card().textContent).not.toContain("Ver cliente");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ cancelled: true, status: "cancelled" }, carla);
    expect(card().textContent).toContain("Ver cliente");
  });

  test("names the link with the customer's current name", async () => {
    await mount({}, { id: carlaId, name: "Carla R. Ríos", phone: "+51977909427", document: null });
    expect(card().querySelector("a[href$='" + carlaId + "']")?.getAttribute("aria-label")).toBe("Ver cliente Carla R. Ríos");
  });

  test("names an order without a customer, and a cancelled order offers no edit", async () => {
    await mount({ buyer: null, cancelled: true, status: "cancelled" });
    expect(card().textContent).toContain("Público general");
    expect(button("Editar cliente", card())).toBeUndefined();
    expect(button("Agregar datos de facturación", card())).toBeUndefined();
  });

  test("names a chat order's contact without a name as the WhatsApp chat's customer", async () => {
    await mount({ source: "whatsapp", buyer: { contactId: "00000000-0000-4000-8000-000000000077", name: null, phone: null } });
    expect(card().textContent).toContain("Cliente del chat de WhatsApp");
    expect(card().textContent).not.toContain("Público general");
  });

  test("marks a chat order's card with the WhatsApp icon", async () => {
    await mount({ source: "whatsapp" });
    expect(card().querySelector('[role="img"][aria-label="WhatsApp"]')).not.toBeNull();
  });

  test("leaves a manual order's card without the WhatsApp icon", async () => {
    await mount({ source: "manual" });
    expect(card().querySelector('[role="img"][aria-label="WhatsApp"]')).toBeNull();
  });

  test("checks the form before sending anything", async () => {
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-number", "123");
    await save();
    expect(sent).toEqual([]);
    expect(dialog()!.textContent).toContain("El DNI tiene 8 dígitos.");
    expect(dialog()!.textContent).toContain("Completa este campo.");
    expect(document.activeElement).toBe(input("edit-customer-number"));
  });

  test("saves only the customer and billing data on the customer's revision and says so", async () => {
    answer = () => ({ operation: "save_changes", order: order1042({ billing: { documentType: "national_id", number: "12345678", name: "Jorge Gonzalez", address: null } }), revisions, lineCatalog: null, applied: ["customer"] });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-number", "12345678");
    await type("edit-customer-billing-name", "Jorge Gonzalez");
    await save();
    await settle();
    expect(sent).toEqual([{ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Jorge Gonzalez", phone: "+51977909427" },
      billing: { documentType: "national_id", number: "12345678", name: "Jorge Gonzalez", address: null } } }]);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ applied: ["customer"] }));
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Cliente guardado.");
  });

  test("a customer changed meanwhile keeps the dialog open with its message", async () => {
    answer = () => ({ operation: "save_changes", code: "ORDER_CHANGED", parts: ["customer"] });
    await mount();
    await click(button("Editar cliente", card()));
    await save();
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("cambió mientras lo editabas");
    expect(onSaved).not.toHaveBeenCalled();
  });

  test("an order cancelled meanwhile closes the dialog and says nothing was saved", async () => {
    answer = () => ({ operation: "save_changes", code: "ORDER_CANCELLED" });
    await mount();
    await click(button("Editar cliente", card()));
    await save();
    await settle();
    expect(dialog()).toBeNull();
    expect(card().querySelector("[role=alert]")?.textContent).toContain("El pedido está cancelado");
  });

  test("a save lost offline keeps the data to try again", async () => {
    answer = () => ({ operation: "save_changes", lost: "offline" });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-name", "Ana Torres");
    await save();
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("Revisa tu conexión");
    expect(input("edit-customer-name").value).toBe("Ana Torres");
  });

  test("an answer lost in doubt reads the order and closes when it holds what was sent", async () => {
    answer = () => ({ operation: "save_changes", lost: "in-doubt" });
    read.mockResolvedValue({ success: true, data: order1042({ buyer: { contactId: null, name: "Ana Torres", phone: "+51977909427" } }) });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-name", "Ana Torres");
    await save();
    await settle();
    expect(read).toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Cliente guardado.");
  });

  const carla: CurrentCustomerJson = { id: carlaId, name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" } };
  const rosa = { id: rosaId, name: "Rosa Díaz", phone: "+51988111222", document: null, lastBilling: { documentType: "tax_id" as const, number: "20601234567", name: "Rosa SAC", address: null }, favoritePaymentMethodId: null };
  const carlaBuyer = { contactId: null, name: "Carla Ríos", phone: "+51977909427" };
  const editOf = (order: Partial<OrderAggregateResponse> = {}) => mount({ buyer: carlaBuyer, ...order }, carla);
  const openEdit = () => click(button("Editar cliente", card()));
  const saved = () => ({ operation: "save_changes" as const, order: order1042(), revisions, lineCatalog: null, applied: ["customer" as const] });

  test("shows Datos actuales del cliente only when the customer's data differ, and sin celular without a phone", async () => {
    await mount({ buyer: { ...carlaBuyer, name: "Carla R." } }, carla);
    expect(card().querySelector("[data-testid=current-customer]")?.textContent).toBe("Datos actuales del cliente: Carla Ríos · +51 977 909 427");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount({ buyer: carlaBuyer }, { ...carla, phone: null });
    expect(card().querySelector("[data-testid=current-customer]")?.textContent).toBe("Datos actuales del cliente: Carla Ríos · sin celular");
    act(() => root!.unmount());
    document.body.innerHTML = "";
    await mount({ buyer: carlaBuyer }, carla);
    expect(card().querySelector("[data-testid=current-customer]")).toBeNull();
  });

  test("Editar cliente opens with the customer as a line with Cambiar cliente, then Nombre and Celular of the order, then the billing data", async () => {
    await editOf();
    await openEdit();
    const text = dialog()!.textContent!;
    expect(customerLine()).toBe("Carla Ríos · DNI 45678912 · +51 977 909 427");
    expect(button("Cambiar cliente", dialog()!)).toBeDefined();
    expect(text.indexOf("Cliente")).toBeLessThan(text.indexOf("Nombre"));
    expect(text.indexOf("Celular")).toBeLessThan(text.indexOf("Datos de facturación"));
    expect(input("edit-customer-name").value).toBe("Carla Ríos");
    expect(dialog()!.querySelector("#edit-customer-search")).toBeNull();
  });

  test("an order without a customer shows the search instead of the line, with Nombre and Celular typeable", async () => {
    await mount({ buyer: null }, null);
    await openEdit();
    expect(dialog()!.querySelector("[data-testid=edit-customer-line]")).toBeNull();
    expect(dialog()!.querySelector("#edit-customer-search")).not.toBeNull();
    expect(button("Nuevo cliente", dialog()!)).toBeDefined();
    await type("edit-customer-name", "Ana Torres");
    expect(input("edit-customer-name").value).toBe("Ana Torres");
  });

  test("correcting the phone sends no target and says Cliente guardado in a toast", async () => {
    answer = saved;
    await editOf();
    await openEdit();
    await type("edit-customer-phone", "977909472");
    await save();
    await settle();
    expect(sent).toEqual([{ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Carla Ríos", phone: "+51977909472" }, billing: null } }]);
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Cliente guardado.");
  });

  test("a phone that belongs to Rosa is refused under Celular and Cambiar a Rosa Díaz sends her as the target with the typed fields", async () => {
    answer = () => ({ operation: "save_changes", code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", customer: { id: rosaId, name: "Rosa Díaz" } });
    await editOf();
    await openEdit();
    await type("edit-customer-phone", "988111222");
    await save();
    await settle();
    expect(dialog()!.querySelector("#edit-customer-phone-taken")?.textContent).toContain("Este celular ya es de Rosa Díaz.");
    expect(dialog()).not.toBeNull();
    expect(document.activeElement).toBe(input("edit-customer-phone"));
    answer = saved;
    await click(button("Cambiar a Rosa Díaz", dialog()!));
    await settle();
    expect(sent[1]).toEqual({ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Carla Ríos", phone: "+51988111222" }, billing: null, target: { kind: "existing", customerId: rosaId } } });
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Pedido asignado a Rosa Díaz.");
  });

  test("correcting the phone again clears the conflict and nothing is saved until then", async () => {
    answer = () => ({ operation: "save_changes", code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", customer: { id: rosaId, name: "Rosa Díaz" } });
    await editOf();
    await openEdit();
    await type("edit-customer-phone", "988111222");
    await save();
    await settle();
    await type("edit-customer-phone", "977909472");
    expect(dialog()!.querySelector("#edit-customer-phone-taken")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  test("Cambiar cliente picks Rosa: her data replace Nombre and Celular, her billing fills the empty billing and Guardar sends the existing target", async () => {
    answer = saved;
    fetchSearch.mockResolvedValue({ customers: [rosa], truncated: false, hasCustomers: true });
    await editOf();
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    await type("edit-customer-search", "9881");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await click(document.querySelector<HTMLElement>("[role=option]")!);
    expect(customerLine()).toBe("Rosa Díaz · +51 988 111 222");
    expect(document.activeElement).toBe(button("Cambiar cliente", dialog()!));
    expect(input("edit-customer-name").value).toBe("Rosa Díaz");
    expect(input("edit-customer-number").value).toBe("20601234567");
    expect(input("edit-customer-billing-name").value).toBe("Rosa SAC");
    await save();
    await settle();
    expect(sent[0]).toMatchObject({ customer: { value: { name: "Rosa Díaz", phone: "+51988111222" }, target: { kind: "existing", customerId: rosaId },
      billing: { documentType: "tax_id", number: "20601234567", name: "Rosa SAC" } } });
    expect(toast()).toBe("Pedido asignado a Rosa Díaz.");
  });

  test("Nuevo cliente sends the new target with its document", async () => {
    answer = saved;
    fetchSearch.mockResolvedValue({ customers: [], truncated: false, hasCustomers: true });
    await editOf();
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    await click(button("Nuevo cliente", dialog()!));
    const nameField = dialog()!.querySelector<HTMLInputElement>("form input[id$='-name']")!;
    const phoneField = dialog()!.querySelector<HTMLInputElement>("form input[id$='-phone']")!;
    const numberField = dialog()!.querySelector<HTMLInputElement>("form input[id$='-number']")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    for (const [element, value] of [[nameField, "Luis Paredes"], [phoneField, "911222333"], [numberField, "45678913"]] as const)
      await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { dialog()!.querySelector<HTMLFormElement>("form")!.requestSubmit(); });
    await settle();
    expect(customerLine()).toBe("Luis Paredes · DNI 45678913 · +51 911 222 333");
    await save();
    await settle();
    expect(sent[0]).toMatchObject({ customer: { value: { name: "Luis Paredes", phone: "+51911222333" }, target: { kind: "new", document: { type: "national_id", number: "45678913" } } } });
    expect(toast()).toBe("Pedido asignado a Luis Paredes.");
  });

  test("an in-doubt Cambiar a whose fields equal the copy closes as saved only when the current customer is the target", async () => {
    answer = () => ({ operation: "save_changes", lost: "in-doubt" });
    // The fields equal the order's copy before and after: only the current customer tells whether the switch happened.
    read.mockResolvedValue({ success: true, data: order1042({ buyer: carlaBuyer }) });
    readCustomer.mockResolvedValue({ success: true, data: carla });
    await editOf();
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    fetchSearch.mockResolvedValue({ customers: [{ ...rosa, phone: "+51977909427", lastBilling: null }], truncated: false, hasCustomers: true });
    await type("edit-customer-search", "9779");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await click(document.querySelector<HTMLElement>("[role=option]")!);
    await type("edit-customer-name", "Carla Ríos");
    await save();
    await settle();
    // Still Carla: not saved, the dialog stays with what was typed.
    expect(readCustomer).toHaveBeenCalledWith(order1042().id);
    expect(dialog()).not.toBeNull();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("Revisa tu conexión");
    // Now the order is Rosa's.
    readCustomer.mockResolvedValue({ success: true, data: { ...carla, id: rosaId, name: "Rosa Díaz" } });
    await save();
    await settle();
    await settle();
    // Two checks of the lost answer, and one more once the order closed as saved.
    expect(readCustomer).toHaveBeenCalledTimes(3);
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Pedido asignado a Rosa Díaz.");
  });

  test("a Cambiar a that was not saved does not stay chosen: the next Guardar with a free phone sends no target", async () => {
    answer = () => ({ operation: "save_changes", code: "PHONE_BELONGS_TO_OTHER_CUSTOMER", customer: { id: rosaId, name: "Rosa Díaz" } });
    await editOf();
    await openEdit();
    await type("edit-customer-phone", "988111222");
    await save();
    await settle();
    answer = () => ({ operation: "save_changes", lost: "offline" });
    await click(button("Cambiar a Rosa Díaz", dialog()!));
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("Revisa tu conexión");
    expect(customerLine()).toContain("Carla Ríos");
    answer = saved;
    await type("edit-customer-phone", "977909472");
    await save();
    await settle();
    expect(sent[2]).toEqual({ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Carla Ríos", phone: "+51977909472" }, billing: null } });
    expect(toast()).toBe("Cliente guardado.");
  });

  test("after «cambió» the dialog shows the reloaded customer and the next Guardar sends no target", async () => {
    answer = () => ({ operation: "save_changes", code: "ORDER_CHANGED", parts: ["customer"] });
    fetchSearch.mockResolvedValue({ customers: [rosa], truncated: false, hasCustomers: true });
    await editOf();
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    await type("edit-customer-search", "9881");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await click(document.querySelector<HTMLElement>("[role=option]")!);
    await save();
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("cambió mientras lo editabas");
    reload({ buyer: carlaBuyer, billing: null }, carla);
    await settle();
    expect(customerLine()).toBe("Carla Ríos · DNI 45678912 · +51 977 909 427");
    answer = saved;
    await save();
    await settle();
    expect(sent.at(-1)).toEqual({ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Carla Ríos", phone: "+51977909427" }, billing: null } });
  });

  test("a pick followed by emptying Nombre and Celular sends no target and says Cliente guardado", async () => {
    answer = saved;
    fetchSearch.mockResolvedValue({ customers: [rosa], truncated: false, hasCustomers: true });
    await editOf();
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    await type("edit-customer-search", "9881");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await click(document.querySelector<HTMLElement>("[role=option]")!);
    await type("edit-customer-name", "");
    await type("edit-customer-phone", "");
    await save();
    await settle();
    expect(sent[0]).toMatchObject({ customer: { value: null } });
    expect((sent[0] as { customer: object }).customer).not.toHaveProperty("target");
    expect(toast()).toBe("Cliente guardado.");
  });

  const favoriteTrigger = () => document.getElementById("edit-customer-favorite");
  const chooseFavorite = async (name: string) => {
    await click(favoriteTrigger()!);
    await click([...document.querySelectorAll<HTMLElement>("[role=option]")].find(option => option.textContent === name));
  };

  test("Pago favorito opens with the customer's favorite and sends only a changed choice", async () => {
    answer = saved;
    await mount({ buyer: carlaBuyer }, { ...carla, favoritePaymentMethodId: yapeId });
    await openEdit();
    expect(favoriteTrigger()?.textContent).toContain("Yape Kira");
    await chooseFavorite("BCP");
    await save();
    await settle();
    expect(sent).toEqual([{ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Carla Ríos", phone: "+51977909427" }, billing: null, favoritePaymentMethodId: bcpId } }]);
    expect(toast()).toBe("Cliente guardado.");
  });

  test("Sin pago favorito removes it, and an unchanged favorite is not sent", async () => {
    answer = saved;
    await mount({ buyer: carlaBuyer }, { ...carla, favoritePaymentMethodId: yapeId });
    await openEdit();
    await chooseFavorite("Sin pago favorito");
    await save();
    await settle();
    expect(sent[0]).toMatchObject({ customer: { favoritePaymentMethodId: null } });
    await openEdit();
    await save();
    await settle();
    expect(sent[1]).not.toHaveProperty("customer.favoritePaymentMethodId");
  });

  test("picking another customer shows that customer's favorite", async () => {
    fetchSearch.mockResolvedValue({ customers: [{ ...rosa, favoritePaymentMethodId: bcpId }], truncated: false, hasCustomers: true });
    await mount({ buyer: carlaBuyer }, { ...carla, favoritePaymentMethodId: yapeId });
    await openEdit();
    await click(button("Cambiar cliente", dialog()!));
    await type("edit-customer-search", "9881");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 300)); });
    await click(document.querySelector<HTMLElement>("[role=option]")!);
    expect(favoriteTrigger()?.textContent).toContain("BCP");
  });

  test("a favorite deleted meanwhile is refused with its own message and the dialog stays open", async () => {
    answer = () => ({ operation: "save_changes", code: "PAYMENT_METHOD_NOT_FOUND" });
    await editOf();
    await openEdit();
    await chooseFavorite("Yape Kira");
    await save();
    await settle();
    expect(dialog()!.textContent).toContain("Ese medio de pago ya no existe. Elige otro y guarda de nuevo.");
  });

  test("without loaded payment methods there is no Pago favorito and nothing about it is sent", async () => {
    answer = saved;
    methods = { kind: "loading" };
    await editOf();
    await openEdit();
    expect(favoriteTrigger()).toBeNull();
    await save();
    await settle();
    expect(sent[0]).not.toHaveProperty("customer.favoritePaymentMethodId");
  });

  test("closing the dialog gives focus back to Editar", async () => {
    await editOf();
    const opener = button("Editar cliente", card())!;
    // A click focuses the button in a browser; jsdom does not.
    opener.focus();
    await click(opener);
    await click(button("Cancelar", dialog()!));
    await settle();
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  const rosaNow: CurrentCustomerJson = { id: rosaId, name: "Rosa Díaz", phone: "+51988111222", document: null };
  const link = () => card().querySelector("a[href^='/es-PE/customers/']")?.textContent && card().querySelector("a[href^='/es-PE/customers/']")?.getAttribute("aria-label");
  const saveName = async (name: string) => {
    answer = () => saved();
    await openEdit();
    await type("edit-customer-name", name);
    await save();
    await settle();
    await settle();
  };

  test("saving the customer reads it once and shows who the order has now", async () => {
    readCustomer.mockResolvedValue({ success: true, data: rosaNow });
    await editOf();
    expect(readCustomer).not.toHaveBeenCalled();
    await saveName("Rosa Díaz");
    expect(readCustomer).toHaveBeenCalledTimes(1);
    expect(link()).toBe("Ver cliente Rosa Díaz");
  });

  test("a new customer from the page replaces the one that was read after a save", async () => {
    readCustomer.mockResolvedValue({ success: true, data: rosaNow });
    await editOf();
    await saveName("Rosa Díaz");
    await act(async () => { reload({ buyer: carlaBuyer }, { ...carla }); });
    await settle();
    expect(link()).toBe("Ver cliente Carla Ríos");
  });

  test("a customer read that started before the page reloaded does not replace the new one", async () => {
    let finish: () => void = () => {};
    readCustomer.mockImplementation(() => new Promise(resolve => { finish = () => resolve({ success: true, data: rosaNow }); }));
    await editOf();
    await saveName("Rosa Díaz");
    await act(async () => { reload({ buyer: carlaBuyer }, { ...carla, name: "Carla R." }); });
    await act(async () => finish());
    await settle();
    expect(link()).toBe("Ver cliente Carla R.");
  });
});
