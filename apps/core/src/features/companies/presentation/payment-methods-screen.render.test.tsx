// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { PaymentMethodResponse } from "@shared/contracts/payment-methods";
import { PaymentMethodsScreen } from "./payment-methods-screen";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
// jsdom has no layout: Radix reads these.
Object.assign(globalThis, { ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
Element.prototype.scrollIntoView ??= () => {};
Element.prototype.hasPointerCapture ??= () => false;

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const wallet = (n: number, name: string, extra: Partial<PaymentMethodResponse> = {}) => ({ id: uuid(n), version: 1, kind: "digital_wallet", name, visibleToBuyers: true,
  provider: "Yape", walletProvider: "yape", holder: "Rosa Quispe", image: { id: uuid(100 + n), url: "https://images.test/qr.png" }, ...extra }) as PaymentMethodResponse;
const transfer = (n: number, name: string) => ({ id: uuid(n), version: 1, kind: "bank_transfer", name, visibleToBuyers: true, bank: name, holder: "Rosa Quispe",
  accountNumber: "19412345678", cci: null, image: null }) as PaymentMethodResponse;
const cash = (n: number, name = "Efectivo") => ({ id: uuid(n), version: 1, kind: "cash", name }) as PaymentMethodResponse;

const ok = <T,>(data: T) => ({ success: true as const, data });
const failed = (code: string, method?: PaymentMethodResponse) => ({ success: false as const, error: { code, ...(method ? { method } : {}) } });
type Result = ReturnType<typeof ok<unknown>> | ReturnType<typeof failed>;
type Operation = "list" | "create" | "update" | "setVisibility" | "reorder" | "remove" | "checkQr" | "uploadImage";
type FakeServer = Record<Operation, ReturnType<typeof vi.fn<(...args: unknown[]) => unknown>>>;
function fakeClient(lists: readonly (readonly PaymentMethodResponse[] | "error")[], overrides: Partial<FakeServer> = {}): FakeServer {
  let call = 0;
  const list = vi.fn(async () => {
    const next = lists[Math.min(call++, lists.length - 1)]!;
    return next === "error" ? failed("IN_DOUBT") : ok({ methods: next, limit: 20 });
  });
  return { list, create: vi.fn(async () => failed("UNKNOWN")), update: vi.fn(async () => failed("UNKNOWN")), setVisibility: vi.fn(async () => failed("UNKNOWN")),
    reorder: vi.fn(async () => failed("UNKNOWN")), remove: vi.fn(async () => failed("UNKNOWN")), checkQr: vi.fn(async () => ok("verified")),
    uploadImage: vi.fn(async () => ok({ id: uuid(900), url: "https://images.test/new.png" })), ...overrides };
}

/** The HTTP answer of a result: «IN_DOUBT» is a request that never got one. */
function answer(given: unknown, body: (data: never) => unknown = (data) => data) {
  const result = given as Result;
  if (result.success) return result.data === null ? new Response(null, { status: 204 }) : Response.json(body(result.data as never));
  const { code, ...rest } = result.error;
  if (code === "IN_DOUBT") throw new TypeError("network");
  return Response.json({ ...rest, code, error: code }, { status: 409 });
}

const wrapped = (method: unknown) => ({ method });
async function serve(server: FakeServer, url: string, init: RequestInit) {
  const path = url.replace("/api/company/payment-methods", "").replace("?include=card", "");
  const sent = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
  const [, id, action] = path.split("/");
  if (url === "/api/images") return answer(await server.uploadImage((init.body as FormData).get("file")));
  if (path === "/order") return answer(await server.reorder(sent.ids));
  if (path === "/qr-checks") return answer(await server.checkQr(sent.imageId), (status) => ({ status }));
  if (action === "visibility") return answer(await server.setVisibility(id, sent.visibleToBuyers), wrapped);
  if (init.method === "DELETE") return answer(await server.remove(id));
  if (init.method === "PUT") return answer(await server.update(id, sent), wrapped);
  return init.method === "POST" ? answer(await server.create(sent), wrapped) : answer(await server.list());
}

async function mount(server: FakeServer, cardsEnabled = false) {
  vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit = {}) => serve(server, url, init)));
  root = createRoot(container);
  await renderWithQueries(root, <I18nextProvider i18n={i18n}><PaymentMethodsScreen cardsEnabled={cardsEnabled} /></I18nextProvider>);
}
const controls = () => [...document.body.querySelectorAll<HTMLElement>("button, [role=menuitem], [role=radio], [role=switch]")];
const named = (name: string) => controls().find((el) => el.getAttribute("aria-label") === name || el.textContent?.trim() === name);
const press = async (name: string) => { const el = named(name); if (!el) throw new Error(`No control «${name}»`); await act(async () => { el.click(); }); };
const chooseKind = async (kind: string) => act(async () => { document.getElementById(`pm-kind-${kind}`)!.click(); });
const openMenu = async (name: string) => { await act(async () => { named(`Acciones de ${name}`)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
const text = () => document.body.textContent ?? "";
const rows = () => [...document.body.querySelectorAll("[data-testid=payment-method-row]")];
const rowNames = () => rows().map((row) => row.querySelector("[data-testid=payment-method-name]")?.textContent);
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const typeInto = async (id: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value);
  field(id).dispatchEvent(new Event("input", { bubbles: true }));
});
const chooseFile = async (file: File) => act(async () => {
  const input = document.body.querySelector<HTMLInputElement>('[data-testid="wallet-qr-field"] [data-slot="file-upload-input"]')!;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
const qrFile = () => new File(["x"], "qr.png", { type: "image/png" });

test("shows a skeleton, then the rows with name, type, detail and Oculto, and the load error with Reintentar never as empty", async () => {
  const client = fakeClient(["error", [wallet(1, "Yape Rosa", { visibleToBuyers: false } as never), transfer(2, "BCP")]]);
  await mount(client);
  expect(text()).toContain("No se pudieron cargar tus medios de cobro.");
  expect(text()).not.toContain("Aún no tienes medios de cobro");
  await press("Reintentar");
  expect(rowNames()).toEqual(["Yape Rosa", "BCP"]);
  expect(rows()[0]!.textContent).toContain("Oculto");
  expect(rows()[0]!.textContent).toContain("Billetera digital");
  expect(rows()[1]!.textContent).toContain("BCP · terminada en 5678");
  expect(named("Mostrar Yape Rosa a compradores")?.getAttribute("aria-checked")).toBe("false");
  expect(named("Mover Yape Rosa")).toBeDefined();
});

test("shows the empty state with Agregar medio de cobro", async () => {
  await mount(fakeClient([[]]));
  expect(text()).toContain("Aún no tienes medios de cobro. Agrega tu billetera, cuenta bancaria o efectivo para que tus compradores sepan cómo pagarte.");
  expect(named("Agregar medio de cobro")?.hasAttribute("disabled")).toBe(false);
});

test("shows a cash row without switch and with Solo para registrar pagos", async () => {
  await mount(fakeClient([[cash(1)]]));
  expect(text()).toContain("Solo para registrar pagos");
  expect(document.body.querySelector("[role=switch]")).toBeNull();
  expect(rows()[0]!.textContent).not.toContain("Oculto");
});

test("shows the no-visible-methods notice when only cash or hidden methods exist", async () => {
  const notice = "Tus compradores no ven ningún medio de cobro. En el checkout verán: El negocio aún no ha configurado sus datos de cobro. Contacta al vendedor.";
  await mount(fakeClient([[cash(1), wallet(2, "Yape Rosa", { visibleToBuyers: false } as never)]]));
  expect(text()).toContain(notice);
  act(() => root!.unmount());
  await mount(fakeClient([[cash(1), wallet(2, "Yape Rosa")]]));
  expect(text()).not.toContain("Tus compradores no ven ningún medio de cobro");
});

test("offers no Subir on the first row and no Bajar on the last", async () => {
  await mount(fakeClient([[wallet(1, "Yape Rosa"), transfer(2, "BCP"), cash(3)]]));
  await openMenu("Yape Rosa");
  expect(named("Subir Yape Rosa")).toBeUndefined();
  expect(named("Bajar Yape Rosa")).toBeDefined();
  expect(named("Editar Yape Rosa")).toBeDefined();
  await act(async () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await openMenu("Efectivo");
  expect(named("Bajar Efectivo")).toBeUndefined();
  expect(named("Subir Efectivo")).toBeDefined();
});

test("returns a row to its place when a reorder fails", async () => {
  let resolve!: (value: unknown) => void;
  const client = fakeClient([[wallet(1, "Yape Rosa"), transfer(2, "BCP")]], { reorder: vi.fn(() => new Promise((done) => { resolve = done; })) });
  await mount(client);
  await openMenu("Yape Rosa");
  await press("Bajar Yape Rosa");
  expect(rowNames()).toEqual(["BCP", "Yape Rosa"]);
  await act(async () => resolve(failed("SERVICE_UNAVAILABLE")));
  expect(rowNames()).toEqual(["Yape Rosa", "BCP"]);
  expect(text()).toContain("No se guardó el cambio. Inténtalo de nuevo.");
});

test("saves the new order and the visibility with the toast Cambios guardados.", async () => {
  const methods = [wallet(1, "Yape Rosa"), transfer(2, "BCP")];
  const client = fakeClient([methods], { reorder: vi.fn(async () => ok({ methods: [methods[1], methods[0]], limit: 20 })),
    setVisibility: vi.fn(async () => ok({ ...methods[0], visibleToBuyers: false, version: 2 })) });
  await mount(client);
  await press("Mostrar Yape Rosa a compradores");
  expect(client.setVisibility).toHaveBeenCalledWith(uuid(1), false);
  expect(rows()[0]!.textContent).toContain("Oculto");
  expect(text()).toContain("Cambios guardados.");
  await openMenu("Yape Rosa");
  await press("Bajar Yape Rosa");
  expect(client.reorder).toHaveBeenCalledWith([uuid(2), uuid(1)]);
  expect(rowNames()).toEqual(["BCP", "Yape Rosa"]);
});

test("places field errors under each field and focuses the first", async () => {
  const client = fakeClient([[]]);
  await mount(client);
  await press("Agregar medio de cobro");
  await press("Guardar");
  expect(document.activeElement?.id).toBe("pm-name");
  for (const message of ["Escribe un nombre.", "Escribe el proveedor.", "Escribe el nombre del titular.", "Sube el QR de cobro para guardar."]) expect(text()).toContain(message);
  expect(field("pm-name-error").textContent).toBe("Escribe un nombre.");
  expect(field("pm-name").getAttribute("aria-describedby")).toContain("pm-name-error");
  expect(client.create).not.toHaveBeenCalled();
  await typeInto("pm-name", "Yape Rosa");
  await press("Guardar");
  expect(document.activeElement?.id).toBe("pm-provider");
  await chooseKind("bank_transfer");
  await typeInto("pm-name", "BCP");
  await press("Guardar");
  expect(text()).toContain("Escribe el número de cuenta.");
  expect(text()).toContain("Escribe el banco.");
  expect(document.activeElement?.id).toBe("pm-holder");
});

test("clears the Nombre error when the provider fills the name in", async () => {
  await mount(fakeClient([[]]));
  await press("Agregar medio de cobro");
  await press("Guardar");
  expect(text()).toContain("Escribe un nombre.");
  await typeInto("pm-provider", "Yape");
  expect(field("pm-name").value).toBe("Yape");
  expect(text()).not.toContain("Escribe un nombre.");
  expect(text()).not.toContain("Escribe el proveedor.");
  expect(text()).toContain("Escribe el nombre del titular.");
});

test("copies the provider or bank into Nombre while adding until the seller edits it, and never when editing", async () => {
  await mount(fakeClient([[wallet(1, "Yape Rosa")]]));
  await press("Agregar medio de cobro");
  await typeInto("pm-provider", "Yape");
  expect(field("pm-name").value).toBe("Yape");
  await typeInto("pm-name", "Yape Carla");
  await typeInto("pm-provider", "Yape Plus");
  expect(field("pm-name").value).toBe("Yape Carla");
  await press("Cancelar");
  await press("Descartar cambios");
  await openMenu("Yape Rosa");
  await press("Editar Yape Rosa");
  await typeInto("pm-provider", "Plin");
  expect(field("pm-name").value).toBe("Yape Rosa");
});

test("asks before discarding a dialog with changes", async () => {
  await mount(fakeClient([[]]));
  const add = named("Agregar medio de cobro")!;
  await press("Agregar medio de cobro");
  await press("Cancelar");
  expect(text()).not.toContain("¿Descartar los cambios?");
  expect(document.getElementById("pm-name")).toBeNull();
  await press("Agregar medio de cobro");
  await typeInto("pm-name", "Mi cuenta");
  await press("Cancelar");
  expect(text()).toContain("¿Descartar los cambios?");
  await press("Seguir editando");
  expect(field("pm-name").value).toBe("Mi cuenta");
  await press("Cancelar");
  await press("Descartar cambios");
  expect(document.getElementById("pm-name")).toBeNull();
  await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  expect(document.activeElement).toBe(add);
});

async function fillCashAndSave(client: FakeServer) {
  await mount(client);
  await press("Agregar medio de cobro");
  await chooseKind("cash");
  await press("Guardar");
}

test("adds a method, closes the dialog and shows Medio de cobro guardado.", async () => {
  const created = cash(7);
  const client = fakeClient([[], [created]], { create: vi.fn(async () => ok(created)) });
  await fillCashAndSave(client);
  expect(client.create).toHaveBeenCalledWith({ id: expect.any(String), kind: "cash", name: "Efectivo" });
  expect(document.getElementById("pm-name")).toBeNull();
  expect(text()).toContain("Medio de cobro guardado.");
  expect(rowNames()).toEqual(["Efectivo"]);
});

test("shows No se pudo guardar. Revisa tu conexión when the save is not sent and keeps the dialog", async () => {
  const client = fakeClient([[]]);
  await mount(client);
  await press("Agregar medio de cobro");
  await chooseKind("cash");
  vi.stubGlobal("navigator", { onLine: false });
  await press("Guardar");
  expect(client.create).not.toHaveBeenCalled();
  expect(text()).toContain("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
  expect(field("pm-name").value).toBe("Efectivo");
  expect(client.list).toHaveBeenCalledTimes(1);
});

test("shows the in-doubt message and reloads the list behind the dialog when a save gets no answer", async () => {
  const client = fakeClient([[], [cash(7)]], { create: vi.fn(async () => failed("IN_DOUBT")) });
  await fillCashAndSave(client);
  expect(text()).toContain("No sabemos si se guardó. Revisa la lista antes de volver a guardar.");
  expect(field("pm-name").value).toBe("Efectivo");
  expect(client.list).toHaveBeenCalledTimes(2);
  expect(rowNames()).toEqual(["Efectivo"]);
});

test("says a save is in doubt when the gateway gave up waiting", async () => {
  await mount(fakeClient([[]]));
  await press("Agregar medio de cobro");
  await chooseKind("cash");
  vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 504 })));
  await press("Guardar");
  expect(text()).toContain("No sabemos si se guardó.");
});

test("closes with Este medio de cobro ya estaba guardado. when the repeated create answers already exists", async () => {
  const stored = cash(7);
  const client = fakeClient([[], [stored]], { create: vi.fn(async () => failed("PAYMENT_METHOD_ALREADY_EXISTS", stored)) });
  await fillCashAndSave(client);
  expect(text()).toContain("Este medio de cobro ya estaba guardado.");
  expect(document.getElementById("pm-name")).toBeNull();
});

test("shows Ya tienes un medio de cobro con ese nombre. under Nombre when the name is taken", async () => {
  const client = fakeClient([[]], { create: vi.fn(async () => failed("PAYMENT_METHOD_NAME_TAKEN")) });
  await fillCashAndSave(client);
  expect(field("pm-name-error").textContent).toBe("Ya tienes un medio de cobro con ese nombre.");
  expect(document.activeElement?.id).toBe("pm-name");
});

test("shows Este medio de cobro cambió en otra pestaña on a changed answer and reloads the list", async () => {
  const client = fakeClient([[wallet(1, "Yape Rosa")], []], { update: vi.fn(async () => failed("PAYMENT_METHOD_CHANGED")) });
  await mount(client);
  await openMenu("Yape Rosa");
  await press("Editar Yape Rosa");
  await typeInto("pm-holder", "Rosa Q.");
  await press("Guardar");
  expect(client.update).toHaveBeenCalledWith(uuid(1), expect.objectContaining({ version: 1, holder: "Rosa Q.", imageId: uuid(101) }));
  expect(text()).toContain("Este medio de cobro cambió en otra pestaña. Recarga para ver los cambios.");
  expect(client.list).toHaveBeenCalledTimes(2);
  expect(rows()).toHaveLength(0);
  await press("Recargar");
  expect(document.getElementById("pm-name")).toBeNull();
});

test("keeps the form with No pudimos revisar el QR. Inténtalo de nuevo. when a create cannot check the QR", async () => {
  const client = fakeClient([[]], { create: vi.fn(async () => failed("QR_CHECK_UNAVAILABLE")) });
  await mount(client);
  await press("Agregar medio de cobro");
  await typeInto("pm-name", "Yape Rosa");
  await typeInto("pm-provider", "Yape");
  await typeInto("pm-holder", "Rosa Quispe");
  await chooseFile(qrFile());
  expect(text()).toContain("✓ QR válido");
  await press("Guardar");
  expect(client.create).toHaveBeenCalledTimes(1);
  expect(text()).toContain("No pudimos revisar el QR. Inténtalo de nuevo.");
  expect(field("pm-name").value).toBe("Yape Rosa");
  expect(field("pm-holder").value).toBe("Rosa Quispe");
});

test("shows Esta imagen no es un código QR. when the check says it is not a QR and Corrige el QR on save", async () => {
  const client = fakeClient([[]], { checkQr: vi.fn(async () => ok("not_a_qr")) });
  await mount(client);
  await press("Agregar medio de cobro");
  await typeInto("pm-name", "Yape Rosa");
  await chooseFile(qrFile());
  expect(text()).toContain("Esta imagen no es un código QR.");
  await press("Guardar");
  expect(text()).toContain("Corrige el QR de cobro para guardar.");
  expect(client.create).not.toHaveBeenCalled();
});

test("reloads the list and shows No se pudo eliminar. Inténtalo de nuevo. when a delete fails or gets no answer", async () => {
  const methods = [wallet(1, "Yape Rosa"), cash(2)];
  const client = fakeClient([methods, methods], { remove: vi.fn(async () => failed("IN_DOUBT")) });
  await mount(client);
  await openMenu("Yape Rosa");
  await press("Eliminar Yape Rosa");
  expect(text()).toContain("¿Eliminar Yape Rosa?");
  expect(text()).toContain("Si solo quieres que tus compradores dejen de verlo, ocúltalo.");
  await press("Eliminar medio");
  expect(client.list).toHaveBeenCalledTimes(2);
  expect(text()).toContain("No se pudo eliminar. Inténtalo de nuevo.");
  expect(rowNames()).toEqual(["Yape Rosa", "Efectivo"]);
});

test("deletes a method, shows Medio de cobro eliminado. and asks the cash text without the hiding suggestion", async () => {
  const client = fakeClient([[wallet(1, "Yape Rosa"), cash(2)], [wallet(1, "Yape Rosa")]], { remove: vi.fn(async () => ok(null)) });
  await mount(client);
  await openMenu("Efectivo");
  await press("Eliminar Efectivo");
  expect(text()).toContain("¿Eliminar Efectivo?");
  expect(text()).not.toContain("ocúltalo");
  await press("Conservar medio");
  expect(client.remove).not.toHaveBeenCalled();
  await openMenu("Efectivo");
  await press("Eliminar Efectivo");
  await press("Eliminar medio");
  expect(client.remove).toHaveBeenCalledWith(uuid(2));
  expect(text()).toContain("Medio de cobro eliminado.");
  expect(rowNames()).toEqual(["Yape Rosa"]);
});

test("disables Agregar medio de cobro at the limit and says why", async () => {
  const many = Array.from({ length: 20 }, (_, index) => cash(index + 1, `Caja ${index + 1}`));
  await mount(fakeClient([many]));
  expect(named("Agregar medio de cobro")?.hasAttribute("disabled")).toBe(true);
  expect(text()).toContain("Puedes tener hasta 20 medios de cobro. Elimina uno para agregar otro.");
});

test("has every screen text in Spanish and in Portuguese", () => {
  const keys = (value: unknown, prefix = ""): string[] => typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, inner]) => keys(inner, `${prefix}${key}.`)) : [prefix];
  expect(keys(resources.pt.translation.paymentMethods).sort()).toEqual(keys(resources.es.translation.paymentMethods).sort());
  expect(resources.pt.translation.paymentMethods.title).toBe("Meios de pagamento");
});

function dragEvent(type: string) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const data = new Map<string, string>();
  Object.assign(event, { dataTransfer: { effectAllowed: "", setData: (key: string, value: string) => data.set(key, value) } });
  return { event, data };
}
const fire = (target: Element, type: string) => { const dragged = dragEvent(type); act(() => { target.dispatchEvent(dragged.event); }); return dragged; };

test("starts a drag with the method id so Firefox drags the row", async () => {
  await mount(fakeClient([[wallet(1, "Yape Rosa"), transfer(2, "BCP")]]));
  const { data, event } = fire(rows()[0]!, "dragstart");
  expect(data.get("text/plain")).toBe(uuid(1));
  expect((event as unknown as { dataTransfer: { effectAllowed: string } }).dataTransfer.effectAllowed).toBe("move");
});

test("saves the dragged order on drop with the toast Cambios guardados.", async () => {
  const methods = [wallet(1, "Yape Rosa"), transfer(2, "BCP")];
  const client = fakeClient([methods], { reorder: vi.fn(async () => ok({ methods: [methods[1], methods[0]], limit: 20 })) });
  await mount(client);
  fire(rows()[0]!, "dragstart");
  fire(rows()[1]!, "dragover");
  expect(rowNames()).toEqual(["BCP", "Yape Rosa"]);
  expect(client.reorder).not.toHaveBeenCalled();
  fire(document.body.querySelector("ul")!, "drop");
  await act(async () => {});
  fire(rows()[0]!, "dragend");
  expect(client.reorder).toHaveBeenCalledWith([uuid(2), uuid(1)]);
  expect(text()).toContain("Cambios guardados.");
});

test("sends nothing and puts the rows back when a drag ends without a drop", async () => {
  const client = fakeClient([[wallet(1, "Yape Rosa"), transfer(2, "BCP")]]);
  await mount(client);
  fire(rows()[0]!, "dragstart");
  fire(rows()[1]!, "dragover");
  expect(rowNames()).toEqual(["BCP", "Yape Rosa"]);
  fire(rows()[0]!, "dragend");
  expect(rowNames()).toEqual(["Yape Rosa", "BCP"]);
  expect(client.reorder).not.toHaveBeenCalled();
  expect(text()).not.toContain("Cambios guardados.");
});

const card = (n: number, name = "Tarjeta", version = 1) => ({ id: uuid(n), version, kind: "card", name }) as unknown as PaymentMethodResponse;

test("the card form has a name only", async () => {
  await mount(fakeClient([[]]));
  await press("Agregar medio de cobro");
  expect(document.getElementById("pm-kind-card")).toBeNull();
  act(() => root!.unmount());
  document.body.innerHTML = "";
  container = document.body.appendChild(document.createElement("div"));
  await mount(fakeClient([[]]), true);
  await press("Agregar medio de cobro");
  await chooseKind("card");
  expect(field("pm-name").value).toBe("Tarjeta");
  expect([...document.body.querySelectorAll('[role=dialog] input:not([type=radio]):not([type=hidden])')].map((input) => input.id)).toEqual(["pm-name"]);
  expect(document.body.querySelector('[role=dialog] [role=switch]')).toBeNull();
});

test("the settings screen adds, renames, reorders and deletes a card", async () => {
  const client = fakeClient([[cash(1)], [cash(1), card(2)], [cash(1), card(2, "Izipay", 2)], [cash(1)]], {
    create: vi.fn(async () => ok(card(2))), update: vi.fn(async () => ok(card(2, "Izipay", 2))),
    reorder: vi.fn(async () => ok({ methods: [card(2, "Izipay", 2), cash(1)], limit: 20 })), remove: vi.fn(async () => ok(null)) });
  await mount(client, true);
  await press("Agregar medio de cobro");
  await chooseKind("card");
  await press("Guardar");
  expect(client.create).toHaveBeenCalledWith({ id: expect.any(String), kind: "card", name: "Tarjeta" });
  expect(rowNames()).toEqual(["Efectivo", "Tarjeta"]);
  expect(rows()[1]!.textContent).toContain("Solo para registrar pagos");
  await openMenu("Tarjeta");
  await press("Editar Tarjeta");
  await typeInto("pm-name", "Izipay");
  await press("Guardar");
  expect(client.update).toHaveBeenCalledWith(uuid(2), { version: 1, kind: "card", name: "Izipay" });
  await openMenu("Izipay");
  await press("Subir Izipay");
  expect(client.reorder).toHaveBeenCalledWith([uuid(2), uuid(1)]);
  expect(rowNames()).toEqual(["Izipay", "Efectivo"]);
  await openMenu("Izipay");
  await press("Eliminar Izipay");
  await press("Eliminar medio");
  expect(client.remove).toHaveBeenCalledWith(uuid(2));
});
