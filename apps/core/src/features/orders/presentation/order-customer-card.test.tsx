// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { OrderCustomerCard, type OrderCustomerCardProps } from "@core/src/features/orders/presentation/order-customer-card";
import type { CustomerDraft, InvalidField } from "@core/src/features/orders/presentation/order-view-state";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.unstubAllGlobals(); });

const carlaId = "00000000-0000-4000-8000-0000000000ca";
const carla = { id: carlaId, name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id" as const, number: "45678912" }, lastBilling: null, favoritePaymentMethodId: null };
const kira = { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: null };
const search = (customers: unknown[] = [], extra: { truncated?: boolean; hasCustomers?: boolean } = {}) => ({ customers, truncated: false, hasCustomers: customers.length > 0, ...extra });

type Calls = { url: string; body: Record<string, unknown>; signal: AbortSignal }[];
/** Stubs `fetch` for the customer routes: the search answers by `q`, the conflicts by phone, both can fail. */
function stubApi(answers: { search?: (q: string) => unknown | Promise<unknown>; conflicts?: unknown; failSearch?: boolean; failConflicts?: boolean } = {}) {
  const calls: Calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push({ url: String(input), body, signal: init!.signal! });
    if (String(input) === "/api/customers/search?include=favorite") {
      if (answers.failSearch) throw new TypeError("offline");
      return new Response(JSON.stringify(await (answers.search ?? (() => search()))(String(body.q))));
    }
    if (answers.failConflicts) throw new TypeError("offline");
    return new Response(JSON.stringify(answers.conflicts ?? { byPhone: null, byDocument: null }));
  }));
  return calls;
}

type Options = Partial<Pick<OrderCustomerCardProps, "source" | "locked" | "marks" | "required">> & { customer?: CustomerDraft };
async function mount(options: Options = {}) {
  const changes: CustomerDraft[] = [];
  const onRemove = vi.fn();
  function Harness() {
    const [customer, setCustomer] = useState<CustomerDraft>(options.customer ?? { kind: "none" });
    return <OrderCustomerCard customer={customer} source={options.source ?? "manual"} locked={options.locked ?? false} required={options.required ?? false} marks={options.marks ?? []}
      onChange={next => { changes.push(next); setCustomer(next); }} onRemove={() => { onRemove(); setCustomer({ kind: "none" }); }} />;
  }
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><Harness /></I18nextProvider>)));
  return { changes, onRemove };
}
const searchInput = () => document.body.querySelector<HTMLInputElement>("#customer-search")!;
const card = () => container.querySelector('[data-testid="order-customer"]')?.textContent ?? "";
const dialog = () => document.body.querySelector('[role="dialog"]');
const buttonNamed = (name: string) => [...document.body.querySelectorAll("button")].find(button => button.textContent === name);
const options = () => [...document.body.querySelectorAll('[role="option"]')];
const click = async (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
async function type(input: HTMLInputElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { setter.call(input, text); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
const press = async (key: string, target: Element = searchInput()) => act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const formInput = (suffix: string) => [...document.body.querySelectorAll<HTMLInputElement>("form input")].find(input => input.id.endsWith(suffix))!;
const editButton = () => container.querySelector<HTMLButtonElement>("#order-customer-edit");
const openEdit = async () => click(editButton()!);
const picked: CustomerDraft = { kind: "picked", customerId: carlaId, name: "Carla Ríos", phone: "+51977909427", document: carla.document, lastBilling: kira };

test("a new sale shows Cliente with Público general and Editar, and opens the search only when asked", async () => {
  await mount();
  expect(card()).toBe("Público general");
  expect(container.textContent).toContain("Cliente");
  expect(searchInput()).toBeNull();
  // The page keeps its focus and its «/» shortcut: the search opens only from Editar.
  await openEdit();
  expect(dialog()?.textContent).toContain("Editar cliente");
  expect(document.body.textContent).toContain("Busca por documento o celular.");
  expect(searchInput().getAttribute("role")).toBe("combobox");
  expect(buttonNamed("Nuevo cliente")).toBeDefined();
  expect(buttonNamed("Quitar cliente")).toBeUndefined();
});

test("searching 4567 lists Carla with her document and phone and picking fills the card", async () => {
  const calls = stubApi({ search: () => search([carla]) });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  expect(calls).toHaveLength(1);
  expect(calls[0]!.body).toEqual({ q: "4567" });
  expect(options()[0]!.getAttribute("aria-label")).toBe("Carla Ríos, DNI 45678912, celular +51 977 909 427");
  expect(options()[0]!.textContent).toContain("DNI 45678912 · +51 977 909 427");
  await click(options()[0]);
  expect(changes.at(-1)).toEqual({ kind: "picked", customerId: carlaId, name: "Carla Ríos", phone: "+51977909427", document: carla.document, lastBilling: null });
  expect(card()).toBe("Carla Ríos+51 977 909 427DNI 45678912");
  expect(dialog()).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(editButton()));
});

test("a picked card shows Facturación with the RUC and the razón social", async () => {
  await mount({ customer: picked });
  expect(container.textContent).toContain("FacturaciónRUC 20601234567Comercial Kira S.A.C.");
  await openEdit();
  expect(buttonNamed("Quitar cliente")).toBeDefined();
});

test("shows Escribe al menos 3 caracteres below three characters and sends nothing", async () => {
  const calls = stubApi();
  await mount();
  await openEdit();
  await type(searchInput(), "45");
  expect(document.body.textContent).toContain("Escribe al menos 3 caracteres.");
  await new Promise(resolve => setTimeout(resolve, 320));
  expect(calls).toHaveLength(0);
});

test("a new search aborts the previous request and only the latest answer is shown", async () => {
  let release: (value: unknown) => void = () => {};
  const calls = stubApi({ search: q => q === "123" ? new Promise(resolve => { release = resolve; }) : search([{ ...carla, name: "Latest" }]) });
  await mount();
  await openEdit();
  await type(searchInput(), "123");
  await vi.waitFor(() => expect(calls).toHaveLength(1));
  await type(searchInput(), "1234");
  await vi.waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[0]!.signal.aborted).toBe(true);
  await vi.waitFor(() => expect(options()[0]?.textContent).toContain("Latest"));
  await act(async () => release(search([{ ...carla, name: "Stale" }])));
  expect(options()[0]!.textContent).toContain("Latest");
});

test("keeps the previous results while the next search runs", async () => {
  let release: (value: unknown) => void = () => {};
  stubApi({ search: q => q === "1234" ? new Promise(resolve => { release = resolve; }) : search([carla]) });
  await mount();
  await openEdit();
  await type(searchInput(), "123");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  await type(searchInput(), "1234");
  expect(document.body.textContent).toContain("Buscando…");
  expect(options()).toHaveLength(1);
  await act(async () => release(search([])));
});

test("moves with the arrows, picks with Enter and closes the results with Escape keeping the text", async () => {
  stubApi({ search: () => search([carla, { ...carla, id: "00000000-0000-4000-8000-0000000000cb", name: "Carlos Paz" }]) });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(options()).toHaveLength(2));
  await press("ArrowDown");
  expect(searchInput().getAttribute("aria-activedescendant")).toBe(options()[0]!.id);
  await press("ArrowDown");
  await press("ArrowUp");
  expect(searchInput().getAttribute("aria-activedescendant")).toBe(options()[0]!.id);
  expect(options()[0]!.hasAttribute("data-highlighted")).toBe(true);
  // The results float outside the dialog, so they never push it; Esc closes only them.
  expect(dialog()!.contains(options()[0]!)).toBe(false);
  await press("ArrowDown");
  await press("Escape");
  await vi.waitFor(() => expect(options()).toHaveLength(0));
  expect(searchInput().value).toBe("4567");
  expect(dialog()).not.toBeNull();
  await press("ArrowDown");
  await press("ArrowDown");
  await press("Enter");
  expect(changes.at(-1)).toMatchObject({ kind: "picked", name: "Carlos Paz" });
});

test("says it when nobody matches and offers Nuevo cliente with 999888777 in Celular", async () => {
  stubApi({ search: () => search([], { hasCustomers: true }) });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con «999888777». Busca por documento o celular."));
  await click(buttonNamed("Nuevo cliente"));
  expect(document.body.textContent).toContain("Nombre");
  expect(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!.value).toBe("999888777");
  const country = [...document.body.querySelectorAll('[role="combobox"][aria-labelledby]')].find(element => document.getElementById(element.getAttribute("aria-labelledby")!)?.textContent === "País del teléfono");
  expect(country?.textContent).toContain("PE +51");
  await type(formInput("-name"), "Rosa Díaz");
  await click(buttonNamed("Usar cliente"));
  await vi.waitFor(() => expect(changes.at(-1)).toEqual({ kind: "new", name: "Rosa Díaz", phone: "+51999888777", document: null }));
  expect(card()).toBe("Rosa Díaz+51 999 888 777Nuevo cliente");
  await vi.waitFor(() => expect(document.activeElement).toBe(editButton()));
});

test("places eight digits in the document of the new customer", async () => {
  stubApi({ search: () => search([], { hasCustomers: true }) });
  await mount();
  await openEdit();
  await type(searchInput(), "45678912");
  await vi.waitFor(() => expect(buttonNamed("Nuevo cliente")).toBeDefined());
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con"));
  await click(buttonNamed("Nuevo cliente"));
  expect(formInput("-number").value).toBe("45678912");
  expect(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!.value).toBe("");
});

test("says the business has no customers yet, and the failure of the search with Reintentar and Nuevo cliente", async () => {
  stubApi({ search: () => search([], { hasCustomers: false }) });
  await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Todavía no tienes clientes. Se crean solos con cada venta."));
  expect(buttonNamed("Nuevo cliente")).toBeDefined();
  act(() => root!.unmount()); container.remove();
  stubApi({ failSearch: true });
  await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No se pudo buscar. Revisa tu conexión."));
  expect(buttonNamed("Reintentar")).toBeDefined();
  expect(buttonNamed("Nuevo cliente")).toBeDefined();
  expect(searchInput().value).toBe("4567");
});

test("closes the list with the truncation note as its last row at 20 results", async () => {
  stubApi({ search: () => search(Array.from({ length: 20 }, (_, index) => ({ ...carla, id: `00000000-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`, name: `Cliente ${index}` })), { truncated: true }) });
  await mount();
  await openEdit();
  await type(searchInput(), "977");
  await vi.waitFor(() => expect(options()).toHaveLength(20));
  expect(document.body.textContent).toContain("Mostrando los primeros 20. Escribe más para afinar.");
});

test("online duplicate shows Ya existe Carla Ríos con ese celular with Usar Carla Ríos, which picks her", async () => {
  stubApi({ search: q => q === "+51977909427" ? search([carla]) : search([], { hasCustomers: true }), conflicts: { byPhone: { id: carlaId, name: "Carla Ríos" }, byDocument: null } });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "977909427");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con"));
  await click(buttonNamed("Nuevo cliente"));
  await type(formInput("-name"), "Rosa Díaz");
  await click(buttonNamed("Usar cliente"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Ya existe Carla Ríos con ese celular."));
  expect(document.activeElement).toBe(buttonNamed("Usar Carla Ríos"));
  expect(changes).toHaveLength(0);
  await click(buttonNamed("Usar Carla Ríos"));
  await vi.waitFor(() => expect(changes.at(-1)).toMatchObject({ kind: "picked", customerId: carlaId, name: "Carla Ríos" }));
});

test("a duplicate check that fails keeps going and the form keeps what was typed when the sale is not refused here", async () => {
  stubApi({ search: () => search([], { hasCustomers: true }), failConflicts: true });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con"));
  await click(buttonNamed("Nuevo cliente"));
  await type(formInput("-name"), "Rosa Díaz");
  await click(buttonNamed("Usar cliente"));
  await vi.waitFor(() => expect(changes.at(-1)).toMatchObject({ kind: "new", name: "Rosa Díaz" }));
});

test("refuses an empty name and a DNI that is not 8 digits and keeps what was typed", async () => {
  stubApi({ search: () => search([], { hasCustomers: true }) });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con"));
  await click(buttonNamed("Nuevo cliente"));
  await type(formInput("-number"), "123");
  await click(buttonNamed("Usar cliente"));
  expect(document.body.textContent).toContain("Escribe el nombre.");
  expect(document.body.textContent).toContain("El DNI tiene 8 dígitos.");
  expect(document.activeElement).toBe(formInput("-name"));
  expect(formInput("-number").value).toBe("123");
  expect(changes).toHaveLength(0);
});

test("Volver a buscar keeps the search text and puts focus back on Nuevo cliente, and reopening shows what was typed", async () => {
  stubApi({ search: () => search([], { hasCustomers: true }) });
  await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con «4567»"));
  await click(buttonNamed("Nuevo cliente"));
  await type(formInput("-name"), "Rosa Díaz");
  await type(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!, "999888777");
  await type(formInput("-number"), "45678912");
  await click(buttonNamed("Volver a buscar"));
  expect(document.body.querySelector("form")).toBeNull();
  expect(searchInput().value).toBe("4567");
  expect(document.activeElement).toBe(buttonNamed("Nuevo cliente"));
  await click(buttonNamed("Nuevo cliente"));
  expect(formInput("-name").value).toBe("Rosa Díaz");
  expect(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!.value).toBe("999888777");
  expect(formInput("-number").value).toBe("45678912");
});

test("a picked customer without phone opens Completar cliente and keeps the data on the order only", async () => {
  const calls = stubApi({ search: () => search([{ ...carla, phone: null }]) });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "4567");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  expect(options()[0]!.getAttribute("aria-label")).toBe("Carla Ríos, DNI 45678912");
  await click(options()[0]);
  expect(changes).toHaveLength(0);
  expect(document.body.textContent).toContain("Completar cliente");
  expect(formInput("-name").value).toBe("Carla Ríos");
  expect(document.body.querySelector('[id$="-document-type"]')).toBeNull();
  await type(document.body.querySelector<HTMLInputElement>('input[type="tel"]')!, "977909427");
  await click(buttonNamed("Usar cliente"));
  expect(changes.at(-1)).toEqual({ kind: "picked", customerId: carlaId, name: "Carla Ríos", phone: "+51977909427", document: carla.document, lastBilling: null });
  expect(calls.some(call => call.url === "/api/customers/conflicts")).toBe(false);
});

test("Editar focuses the search and keeps the current customer until another is picked", async () => {
  stubApi({ search: () => search([{ ...carla, id: "00000000-0000-4000-8000-0000000000cb", name: "Carlos Paz" }]) });
  const { changes } = await mount({ customer: picked });
  await openEdit();
  expect(document.activeElement).toBe(searchInput());
  expect(card()).toContain("Carla Ríos");
  await type(searchInput(), "977");
  await vi.waitFor(() => expect(options()).toHaveLength(1));
  await click(options()[0]);
  expect(changes.at(-1)).toMatchObject({ kind: "picked", name: "Carlos Paz" });
});

test("Cancelar closes Editar cliente and keeps the customer", async () => {
  const { changes } = await mount({ customer: picked });
  await openEdit();
  await click(buttonNamed("Cancelar"));
  expect(dialog()).toBeNull();
  expect(changes).toHaveLength(0);
  expect(card()).toContain("Carla Ríos");
});

test("Quitar cliente leaves the sale as Público general and closes the dialog", async () => {
  stubApi();
  const { onRemove } = await mount({ customer: picked });
  await openEdit();
  await click(buttonNamed("Quitar cliente"));
  expect(onRemove).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
  expect(card()).toBe("Público general");
});

test("a WhatsApp order offers no Quitar cliente and asks to search or add its customer", async () => {
  stubApi();
  await mount({ source: "whatsapp" });
  expect(document.body.textContent).toContain("Cliente del chat de WhatsApp. Busca o agrega su cliente si lo conoces.");
  act(() => root!.unmount()); container.remove();
  await mount({ source: "whatsapp", customer: picked });
  await openEdit();
  expect(buttonNamed("Quitar cliente")).toBeUndefined();
  expect(searchInput()).not.toBeNull();
});

test("a cancelled order is read-only", async () => {
  await mount({ locked: true, customer: picked });
  expect(buttonNamed("Quitar cliente")).toBeUndefined();
  expect(editButton()).toBeNull();
  expect(card()).toContain("Carla Ríos");
});

test("a buyer-confirmed order drops Quitar cliente and says why the customer cannot be cleared", async () => {
  await mount({ required: true, customer: { kind: "copy", name: "Jorge Gonzalez", phone: "+51977909427" } });
  expect(container.textContent).toContain("El comprador confirmó este pedido con sus datos.");
  await openEdit();
  expect(buttonNamed("Quitar cliente")).toBeUndefined();
});

test("shows the mark of an incomplete customer on the card and in the search", async () => {
  const marks: InvalidField[] = [{ section: "customer", field: "customerPhone", reason: "customer_incomplete" }];
  await mount({ customer: { kind: "none" }, marks });
  expect(container.textContent).toContain("Completa nombre y celular, o deja ambos vacíos.");
  expect(editButton()?.getAttribute("aria-describedby")).toBe("order-customer-error");
  await openEdit();
  expect(searchInput().getAttribute("aria-invalid")).toBe("true");
});

test("typing fast leaves the results of the last text in the customer search", async () => {
  const waiting = new Map<string, (answer: unknown) => void>();
  stubApi({ search: (q) => new Promise((resolve) => waiting.set(q, resolve)) });
  await mount();
  await openEdit();
  for (const text of ["car", "carl", "carla"]) {
    await type(searchInput(), text);
    await vi.waitFor(() => expect(waiting.has(text)).toBe(true));
  }
  await act(async () => { waiting.get("carla")!(search([carla])); });
  await vi.waitFor(() => expect(options().map((option) => option.textContent).join()).toContain("Carla Ríos"));
  await act(async () => { waiting.get("car")!(search([{ ...carla, id: "00000000-0000-4000-8000-0000000000cb", name: "Carmen Vega" }])); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(document.body.textContent).not.toContain("Carmen Vega");
});

test("editing the phone while the conflicts are checked cancels the check and uses nobody", async () => {
  const calls = stubApi({ search: () => search([], { hasCustomers: true }) });
  const answering = vi.mocked(fetch).getMockImplementation()!;
  let signal: AbortSignal | undefined;
  vi.mocked(fetch).mockImplementation((input, init) => {
    if (!String(input).includes("conflicts")) return answering(input, init);
    signal = init!.signal!;
    return new Promise<Response>((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason)));
  });
  const { changes } = await mount();
  await openEdit();
  await type(searchInput(), "999888777");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No hay clientes con"));
  await click(buttonNamed("Nuevo cliente"));
  await type(formInput("-name"), "Rosa Díaz");
  await click(buttonNamed("Usar cliente"));
  expect((buttonNamed("Usar cliente") as HTMLButtonElement).disabled).toBe(true);
  await type(formInput("-phone"), "999888776");
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(signal!.aborted).toBe(true);
  expect((buttonNamed("Usar cliente") as HTMLButtonElement).disabled).toBe(false);
  expect(changes).toEqual([]);
  expect(calls.length).toBeGreaterThan(0);
});

test("an emptied customer search forgets the results before the next one", async () => {
  const waiting = new Map<string, (answer: unknown) => void>();
  stubApi({ search: (q) => new Promise((resolve) => waiting.set(q, resolve)) });
  await mount();
  await openEdit();
  await type(searchInput(), "car");
  await vi.waitFor(() => expect(waiting.has("car")).toBe(true));
  await act(async () => { waiting.get("car")!(search([carla])); });
  await vi.waitFor(() => expect(options().map((option) => option.textContent).join()).toContain("Carla Ríos"));
  await type(searchInput(), "");
  await type(searchInput(), "ros");
  await vi.waitFor(() => expect(waiting.has("ros")).toBe(true));
  expect(document.body.textContent).not.toContain("Carla Ríos");
});

test("after a failed customer search, a space or a character typed and deleted asks again", async () => {
  const calls = stubApi({ failSearch: true });
  await mount();
  await openEdit();
  const failedSearches = async (count: number) => {
    await vi.waitFor(() => expect(calls).toHaveLength(count));
    await vi.waitFor(() => expect(buttonNamed("Reintentar")).toBeDefined());
  };
  await type(searchInput(), "9998");
  await failedSearches(1);
  await type(searchInput(), "9998 ");
  await failedSearches(2);
  await type(searchInput(), "99981");
  await type(searchInput(), "9998");
  await failedSearches(3);
});
