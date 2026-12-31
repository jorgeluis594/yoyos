// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import DeliverySettings from "@core/app/routes/delivery-settings";
import type { DeliveryOptionsResponse, ZoneOptionContract } from "@shared/contracts/delivery-settings";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// Radix measures its controls.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const fields = { enabled: true, price: pen(12), deliveryPayment: "prepaid" as const, extraFee: null, dispatch: null };
const moto: ZoneOptionContract = { id: id(1), method: "home", name: "Motorizado", ...fields };
const shalom: ZoneOptionContract = { id: id(2), method: "agency", name: "Shalom", courierId: id(10), ...fields };
const couriers = [{ id: id(10), name: "Shalom", selectable: true, departmentCodes: ["15"] }, { id: id(11), name: "Olva", selectable: false, departmentCodes: [] }];

const optionsData = (options: ZoneOptionContract[] = [moto, shalom], patch: Partial<DeliveryOptionsResponse> = {}): DeliveryOptionsResponse => ({
  version: 3, currency: "PEN", home: { enabled: true }, agency: { enabled: true }, couriers,
  zones: [{ id: id(20), name: "Provincias", enabled: true, departmentCodes: ["15"], provinceCodes: [], districtCodes: [], options }], ...patch });
const settingsData = (version = 3, point: { name: string; address: string; instructions: null } | null = null) =>
  ({ version, home: { enabled: true }, agency: { enabled: true }, couriers: [], store: { enabled: false as const, pickupPoint: point } });

let root: Root;
let container: HTMLDivElement;
let loaded: ReturnType<typeof settingsData> & { options: DeliveryOptionsResponse | null };
let actions: unknown[];
let requests: Array<{ url: string; method: string; body: unknown }>;
let answers: Array<() => Response | Promise<Response>>;
let actionErrors: Array<"in_doubt" | "saveError">;

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
const lost = () => { throw new TypeError("Failed to fetch"); };

beforeEach(() => {
  loaded = { ...settingsData(), options: optionsData() };
  actions = []; requests = []; answers = []; actionErrors = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    requests.push({ url, method, body: init.body ? JSON.parse(String(init.body)) : null });
    return answers.shift()!();
  }));
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

async function mount() {
  const router = createMemoryRouter([
    { path: "/settings", Component: DeliverySettings,
      loader: () => ({ ...structuredClone(loaded), sender: { configured: { name: null, phone: null }, effective: { name: "Mi Negocio", phone: null } }, companyName: "Mi Negocio", country: "PE" }),
      action: async ({ request }) => {
        const body = await request.json();
        actions.push(body);
        const error = actionErrors.shift();
        if (error) return { error };
        return { saved: { ...settingsData(body.expectedVersion + 1), store: body.store, home: body.home, agency: body.agency } };
      } },
  ], { initialEntries: ["/settings"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  await vi.waitFor(() => expect(document.getElementById("store-enabled")).not.toBeNull());
}

const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const nameOf = (element: Element) => (element.getAttribute("aria-label") ?? element.textContent ?? "").trim();
const button = (name: string) => buttons().find(element => nameOf(element).startsWith(name))!;
const click = (name: string) => act(async () => { button(name).click(); });
const field = (label: string) => {
  const element = [...document.body.querySelectorAll("label")].find(entry => entry.textContent === label)!;
  return document.getElementById(element.htmlFor) as HTMLInputElement;
};
const type = (label: string, value: string) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const text = () => document.body.textContent ?? "";

test("saving an option sends only that option and keeps the draft on a conflict", async () => {
  await mount();
  await click("Shalom. Agencia");
  await type("Tarifa (S/)", "14");
  const changed = optionsData([moto, { ...shalom, price: pen(12) }], { version: 4 });
  answers.push(json({ code: "DELIVERY_SETTINGS_CONFLICT", error: "Changed", currentVersion: 4 }, 409), json(settingsData(4)), json(changed));
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("La configuración cambió mientras editabas."));
  expect(requests[0]).toEqual({ url: `/api/delivery-settings/options/${shalom.id}`, method: "PUT",
    body: { expectedVersion: 3, courierId: id(10), enabled: true, price: pen(14), deliveryPayment: "prepaid", extraFee: null, dispatch: null } });
  expect(field("Tarifa (S/)").value).toBe("14");
  // Saving again goes over the version just read, and only then does the editor close.
  answers.push(json(optionsData([moto, { ...shalom, price: pen(14) }], { version: 5 })));
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("Envío guardado."));
  expect(requests.at(-1)!.body).toMatchObject({ expectedVersion: 4, price: pen(14) });
  expect(button("Guardar envío")).toBeUndefined();
  expect(button("Shalom. Agencia").getAttribute("aria-label")).toContain("14.00");
});

test("a lost answer offers a retry and blocks any other save", async () => {
  await mount();
  await click("Motorizado. Domicilio");
  await type("Tarifa (S/)", "9");
  answers.push(lost);
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("No pudimos confirmar si se guardó."));
  expect(button("Guardar envío").disabled).toBe(true);
  expect(button("Shalom. Agencia").disabled).toBe(true);
  expect(document.getElementById("home-enabled")!.hasAttribute("data-disabled")).toBe(true);
  answers.push(json(optionsData([{ ...moto, price: pen(9) }, shalom], { version: 4 })));
  await click("Reintentar");
  await vi.waitFor(() => expect(text()).toContain("Envío guardado."));
  expect(requests[1]).toEqual(requests[0]);
});

test("a retried new zone that turns out stored closes the editor", async () => {
  await mount();
  await click("Editar zona Provincias");
  await click("Cancelar");
  await click("Agregar zona");
  await type("Nombre de la zona", "Lima");
  await type("Lugares", "Miraflores");
  await vi.waitFor(() => expect(document.querySelector("[role=option]")).not.toBeNull());
  await act(async () => { (document.querySelector("[role=option]") as HTMLElement).click(); });
  answers.push(lost);
  await click("Guardar zona");
  await vi.waitFor(() => expect(text()).toContain("No pudimos confirmar si se guardó."));
  const stored = optionsData([], { version: 4 });
  const fresh = { ...stored, zones: [...optionsData().zones, { ...stored.zones[0]!, id: id(21), name: "Lima", options: [] }] };
  answers.push(json({ code: "DELIVERY_SETTINGS_CONFLICT", error: "Changed", currentVersion: 4 }, 409), json(settingsData(4)), json(fresh));
  await click("Reintentar");
  await vi.waitFor(() => expect(text()).toContain("Zona guardada."));
  expect(button("Guardar zona")).toBeUndefined();
});

test("opening another editor with unsaved changes asks first", async () => {
  await mount();
  await click("Motorizado. Domicilio");
  await type("Tarifa (S/)", "9");
  await click("Editar zona Provincias");
  expect(text()).toContain("Tienes cambios sin guardar");
  await click("Seguir editando");
  expect(field("Tarifa (S/)").value).toBe("9");
  await click("Editar zona Provincias");
  await click("Descartar cambios");
  expect(field("Nombre de la zona").value).toBe("Provincias");
  expect(button("Guardar envío")).toBeUndefined();
});

test("an option whose courier has no agencies says so and one without courier cannot be turned on", async () => {
  loaded.options = optionsData([{ ...shalom, name: "Olva", courierId: id(11) }, { ...shalom, id: id(3), name: "Antigua", courierId: null, enabled: false }]);
  await mount();
  expect(button("Olva. Agencia").getAttribute("aria-label")).toContain("Sin agencias disponibles");
  await click("Olva. Agencia");
  expect(document.querySelector("form")!.textContent).toContain("Sin agencias disponibles");
  await click("Cancelar");
  await click("Antigua. Agencia");
  await act(async () => { field("Activo").click(); });
  expect(text()).toContain("Elige un courier.");
  expect(document.querySelector("form [role=switch][id$=active]")!.getAttribute("aria-checked")).toBe("false");
});

test("store pickup without a saved point turns on only when the point is saved", async () => {
  await mount();
  const pickup = () => document.getElementById("store-enabled")!;
  await act(async () => { pickup().click(); });
  expect(actions).toHaveLength(0);
  expect(pickup().getAttribute("aria-checked")).toBe("false");
  await click("Guardar");
  expect(text()).toContain("Completa los campos obligatorios.");
  await type("Nombre del punto de recojo", "Tienda");
  await type("Dirección", "Calle 1");
  await click("Guardar");
  await vi.waitFor(() => expect(pickup().getAttribute("aria-checked")).toBe("true"));
  expect(actions).toEqual([expect.objectContaining({ expectedVersion: 3, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Calle 1", instructions: null } } })]);
  expect(document.getElementById("pickup-name")).toBeNull();
});

test("a method turned on without coverage shows its warning", async () => {
  loaded.options = optionsData([moto]);
  await mount();
  expect(text()).toContain("Falta una opción de agencia activa con cobertura");
  expect(text()).not.toContain("Falta una opción de domicilio activa con cobertura");
  expect([...document.querySelectorAll("a")].find(link => link.textContent === "Ir a zonas y envíos")!.getAttribute("href")).toContain("#delivery-zones");
});

test("each day button announces its full name and whether it is selected", async () => {
  await mount();
  await click("Agregar envío en Provincias");
  const day = (name: string) => buttons().find(element => element.getAttribute("aria-label") === name)!;
  expect(["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"].map(name => day(name).getAttribute("aria-pressed")))
    .toEqual(["true", "true", "true", "true", "true", "false", "false"]);
  await act(async () => { day("Lunes").click(); });
  expect(day("Lunes").getAttribute("aria-pressed")).toBe("false");
  await type("Nombre", "Bici");
  await type("Tarifa (S/)", "0");
  answers.push(json(optionsData([moto, shalom], { version: 4 })));
  await click("Guardar envío");
  expect(requests[0]).toMatchObject({ url: `/api/delivery-settings/zones/${id(20)}/options`, method: "POST",
    body: { method: "home", name: "Bici", price: pen(0), dispatch: { weekdays: [2, 3, 4, 5], transitDays: 1 } } });
});

const saved = { name: "Tienda", address: "Calle 1", instructions: null };
const pickupSwitch = () => document.getElementById("store-enabled")!;
const sentStore = (at: number) => (actions[at] as { store: unknown }).store;

/** Saves a new address for the saved pickup point and gets `error` back. */
async function failPickupSave(error: "in_doubt" | "saveError") {
  loaded = { ...settingsData(3, saved), options: optionsData() };
  await mount();
  await click("Editar recojo en tienda");
  await type("Dirección", "Calle 2");
  actionErrors.push(error);
  await click("Guardar");
  await vi.waitFor(() => expect(button("Reintentar")).toBeDefined());
}

test("a pickup save without an answer locks its fields and retries the same request", async () => {
  await failPickupSave("in_doubt");
  for (const label of ["Nombre del punto de recojo", "Dirección"]) expect(field(label).disabled).toBe(true);
  expect(button("Guardar").disabled).toBe(true);
  await click("Reintentar");
  await vi.waitFor(() => expect(document.getElementById("pickup-name")).toBeNull());
  expect(actions[1]).toEqual(actions[0]);
});

test("editing the pickup point after a save that was not sent replaces its retry", async () => {
  await failPickupSave("saveError");
  await type("Dirección", "Calle 3");
  expect(button("Reintentar")).toBeUndefined();
  await click("Guardar");
  await vi.waitFor(() => expect(document.getElementById("pickup-name")).toBeNull());
  expect(sentStore(1)).toEqual({ enabled: false, pickupPoint: { ...saved, address: "Calle 3" } });
});

test("cancelling a failed pickup save drops its retry: not sent", async () => {
  await failPickupSave("saveError");
  await click("Cancelar");
  expect(button("Reintentar")).toBeUndefined();
  expect(requests).toEqual([]);
});

test("cancelling a failed pickup save drops its retry: unanswered, so what was stored is read", async () => {
  await failPickupSave("in_doubt");
  answers.push(json(settingsData(4, { ...saved, address: "Calle 2" })), json(optionsData([moto, shalom], { version: 4 })));
  await click("Cancelar");
  expect(button("Reintentar")).toBeUndefined();
  await vi.waitFor(() => expect(text()).toContain("Tienda · Calle 2"));
});

test("turning on store pickup with its fields already open keeps the text and turns it on when saved", async () => {
  await mount();
  await click("Editar recojo en tienda");
  await type("Nombre del punto de recojo", "Tienda");
  await type("Dirección", "Calle 1");
  await act(async () => { pickupSwitch().click(); });
  expect(field("Dirección").value).toBe("Calle 1");
  expect(actions).toEqual([]);
  await click("Guardar");
  await vi.waitFor(() => expect(pickupSwitch().getAttribute("aria-checked")).toBe("true"));
  expect(sentStore(0)).toEqual({ enabled: true, pickupPoint: saved });
});

test("turning on store pickup after a failed save drops the retry that kept it off", async () => {
  await mount();
  await click("Editar recojo en tienda");
  await type("Nombre del punto de recojo", "Tienda");
  await type("Dirección", "Calle 1");
  actionErrors.push("saveError");
  await click("Guardar");
  await vi.waitFor(() => expect(button("Reintentar")).toBeDefined());
  await act(async () => { pickupSwitch().click(); });
  expect(button("Reintentar")).toBeUndefined();
  await click("Guardar");
  await vi.waitFor(() => expect(pickupSwitch().getAttribute("aria-checked")).toBe("true"));
  expect(sentStore(1)).toEqual({ enabled: true, pickupPoint: saved });
});

test("a late read does not put an old price back on screen", async () => {
  await mount();
  await click("Motorizado. Domicilio");
  await type("Tarifa (S/)", "9");
  answers.push(lost);
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("No pudimos confirmar si se guardó."));
  const late: Array<() => void> = [];
  const held = (body: unknown) => () => new Promise<Response>(resolve => { late.push(() => resolve(json(body)())); });
  answers.push(held(settingsData(3)), held(optionsData()));
  await click("Cancelar");
  await click("Shalom. Agencia");
  await type("Tarifa (S/)", "14");
  answers.push(json(optionsData([moto, { ...shalom, price: pen(14) }], { version: 4 })));
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("Envío guardado."));
  await act(async () => { late.forEach(answer => answer()); });
  expect(button("Shalom. Agencia").getAttribute("aria-label")).toContain("14.00");
});

test("pressing an open option row closes it, asking first when it has changes", async () => {
  await mount();
  const row = () => button("Motorizado. Domicilio");
  await click("Motorizado. Domicilio");
  await click("Motorizado. Domicilio");
  expect(row().getAttribute("aria-expanded")).toBe("false");
  await click("Motorizado. Domicilio");
  await type("Tarifa (S/)", "9");
  await click("Motorizado. Domicilio");
  expect(text()).toContain("Tienes cambios sin guardar");
  await click("Seguir editando");
  expect(field("Tarifa (S/)").value).toBe("9");
  await click("Motorizado. Domicilio");
  await click("Descartar cambios");
  expect(row().getAttribute("aria-expanded")).toBe("false");
});

/** The controls of the open editor that still take input or a press. */
const usable = (form: HTMLFormElement) => [...form.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")]
  .filter(control => !control.disabled).map(control => control.id || nameOf(control));

test("an unanswered zone save locks its fields and retries what is on screen", async () => {
  await mount();
  await click("Editar zona Provincias");
  await type("Nombre de la zona", "Norte");
  answers.push(lost);
  await click("Guardar zona");
  await vi.waitFor(() => expect(text()).toContain("No pudimos confirmar si se guardó."));
  expect(usable(field("Nombre de la zona").closest("form")!)).toEqual(["Reintentar", "Cancelar"]);
  expect(field("Nombre de la zona").value).toBe("Norte");
  answers.push(json(optionsData([moto, shalom], { version: 4 })));
  await click("Reintentar");
  await vi.waitFor(() => expect(text()).toContain("Zona guardada."));
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[1]!.body).toMatchObject({ name: "Norte" });
});

const detailed: ZoneOptionContract = { ...shalom, extraFee: { name: "Embalaje", amount: pen(2), payment: "prepaid" }, dispatch: { weekdays: [1], transitDays: 1 } };

test.each([
  { editor: "a new option", open: "Agregar envío en Provincias", typed: ["Nombre", "Bici"] as const },
  { editor: "a saved agency option", open: "Shalom. Agencia", typed: ["Nombre del cargo", "Caja"] as const },
])("an unanswered save of $editor locks its fields and retries what is on screen", async ({ open, typed: [label, value] }) => {
  loaded.options = optionsData([detailed]);
  await mount();
  await click(open);
  await type(label, value);
  await type("Tarifa (S/)", "14");
  answers.push(lost);
  await click("Guardar envío");
  await vi.waitFor(() => expect(text()).toContain("No pudimos confirmar si se guardó."));
  expect(usable(field(label).closest("form")!)).toEqual(["Reintentar", "Cancelar"]);
  expect([field(label).value, field("Tarifa (S/)").value]).toEqual([value, "14"]);
  answers.push(json(optionsData([detailed], { version: 4 })));
  await click("Reintentar");
  await vi.waitFor(() => expect(text()).toContain("Envío guardado."));
  expect(requests[1]).toEqual(requests[0]);
});

test("a business without zones reads only its settings after giving up a pickup save", async () => {
  loaded = { ...settingsData(3, saved), options: null };
  await mount();
  await click("Editar recojo en tienda");
  await type("Dirección", "Calle 2");
  actionErrors.push("in_doubt");
  await click("Guardar");
  await vi.waitFor(() => expect(button("Reintentar")).toBeDefined());
  answers.push(json(settingsData(4, { ...saved, address: "Calle 2" })));
  await click("Cancelar");
  await vi.waitFor(() => expect(text()).toContain("Tienda · Calle 2"));
  expect(requests.map(request => request.url)).toEqual(["/api/delivery-settings"]);
});
