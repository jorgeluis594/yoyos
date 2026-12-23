// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { readPaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import { InStoreSaleScreen } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" });
const variant = (n: number, productName: string, price: number) => ({ variantId: uuid(n), productName, variantAttributes: {}, sku: productName.toUpperCase(),
  unitPrice: money(price), available: 20, volumePrices: [] });
const catalog = [variant(1, "Polo", 59), variant(2, "Gorra", 30), { ...variant(3, "Media", 30), sku: "7501234567890" }];
const cashMethod = { id: uuid(10), kind: "cash", name: "Efectivo", version: 1 };
const walletless = { id: uuid(11), kind: "card", name: "Tarjeta", version: 1 };

type Stubs = Readonly<{ lookup?: (code: string) => Promise<Response> | undefined; methods?: unknown[]; charge?: () => Promise<Response>; sale?: () => Response }>;
const readMethods = () => readPaymentMethods();
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function mount(stubs: Stubs = {}, canConfigure = true) {
  const fetchStub = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith("/api/company/payment-methods")) return json({ methods: stubs.methods ?? [cashMethod, walletless], limit: 20 });
    if (url.startsWith("/es-PE/in-store-sale/variants")) {
      const code = new URL(url, "http://test").searchParams.get("code");
      const answer = stubs.lookup?.(code!);
      if (answer) return answer;
      const found = catalog.find((item) => item.sku === code);
      return json({ match: found ? { status: "sellable", variant: found } : null });
    }
    if (url === "/es-PE/in-store-sale/charge") return stubs.charge!();
    if (url.startsWith("/es-PE/in-store-sale/sales/")) return stubs.sale!();
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/es-PE/in-store-sale");
  const router = createMemoryRouter([
    { path: "/es-PE/in-store-sale", element: <InStoreSaleScreen register={{ kind: "open", shiftId: uuid(20) }} person={{ id: "ana", name: "Ana" }} currency="PEN"
      canConfigure={canConfigure} links={{ paymentSettings: "/settings/payments", invoicingSettings: "/settings/invoicing", orders: "/orders" }}
      people={[{ id: "ana", name: "Ana" }]} voucherOptions="unavailable" reloadOptions={() => {}}
      openRegisterForm={(handlers) => <OpenRegisterForm {...handlers} />} reloadRegister={async () => true} readPaymentMethods={readMethods} /> },
    { path: "/orders", element: <p>Lista de ventas</p> },
  ], { initialEntries: ["/es-PE/in-store-sale"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  return { router, fetchStub };
}

const text = () => document.body.textContent!.replace(/\s/g, " ");
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.replace(/\s/g, " ").startsWith(name));
const click = async (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
function press(key: string) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event;
}
/** What a reader does: the characters and Enter, all at once. */
async function scan(code: string) { await act(async () => { for (const key of [...code, "Enter"]) press(key); }); }
async function type(name: string, value: string) {
  const input = document.body.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); });
}
async function addPolo() {
  await scan("POLO");
  await vi.waitFor(() => expect(button("Cobrar S/")).toBeDefined());
}
async function openCharge() {
  await addPolo();
  await click(button("Cobrar S/"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
}
const quantity = () => document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Polo"]')?.value;

test("a scan with Cobrar open adds nothing and says why", async () => {
  await mount();
  await openCharge();
  await scan("GORRA");
  expect(text()).toContain("Cierra el cobro para agregar productos.");
  expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(1);
  expect(document.body.querySelector<HTMLInputElement>('input[name="amount"]')!.value).toBe("59.00");
});

test("Enter does not confirm the charge", async () => {
  const { fetchStub } = await mount();
  await openCharge();
  for (const element of [document.body.querySelector<HTMLInputElement>('input[name="received"]')!, button("Confirmar cobro")!]) {
    element.focus();
    let prevented = false;
    await act(async () => { prevented = press("Enter").defaultPrevented; });
    expect(prevented).toBe(true);
  }
  expect(fetchStub.mock.calls.some(([url]) => String(url).endsWith("/in-store-sale/charge"))).toBe(false);
});

test("the notice of missing cash tells a seller whom to ask", async () => {
  await mount({ methods: [walletless] }, false);
  await vi.waitFor(() => expect(text()).toContain("Para cobrar en efectivo, agrega Efectivo en Medios de cobro."));
  expect(text()).toContain("Pídeselo a quien administra la tienda.");
  expect(text()).not.toContain("Configurar medios de cobro");
});

test("a sale recorded by an earlier attempt shows its own number and no wrong change", async () => {
  await mount({ charge: async () => json({ error: { code: "ORDER_ALREADY_EXISTS" } }, 409), sale: () => json({ sale: { orderId: uuid(30), number: 1041, total: money(30) } }) });
  await openCharge();
  await type("received", "100");
  expect(text()).toContain("Vuelto: S/ 41.00");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1041 cobrada."));
  expect(text()).not.toContain("Vuelto");
});

test("the change stays on screen until the next product", async () => {
  await mount({ charge: async () => json({ sale: { orderId: uuid(30), number: 1042, total: money(59) } }, 201) });
  await openCharge();
  await type("received", "70");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada. Vuelto: S/ 11.00"));
  expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(0);
  await addPolo();
  expect(text()).not.toContain("Venta #1042");
  expect(quantity()).toBe("1");
});

test("a lost answer without a recorded sale says it was not recorded and keeps the sale", async () => {
  await mount({ charge: async () => { throw new TypeError("lost"); }, sale: () => json({ error: { code: "ORDER_NOT_FOUND" } }, 404) });
  await openCharge();
  vi.useFakeTimers();
  await click(button("Confirmar cobro"));
  expect(text()).toContain("No sabemos si la venta se registró. Verificando…");
  await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
  expect(text()).toContain("La venta no se registró. Cobra de nuevo.");
  expect(quantity()).toBe("1");
});

test("a changed total takes the new price and is charged again from one row", async () => {
  await mount({ charge: async () => json({ error: { code: "TOTAL_CHANGED", total: money(65), lines: [{ variantId: uuid(1), quantity: 1, unitPrice: money(65), subtotal: money(65) }] } }, 409) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("El total cambió a S/ 65.00. Revisa y cobra de nuevo."));
  await click(button("Cobrar S/ 65.00"));
  expect(document.body.querySelector<HTMLInputElement>('input[name="amount"]')!.value).toBe("65.00");
});

test("leaving with products asks first", async () => {
  const { router } = await mount();
  await addPolo();
  await act(async () => { void router.navigate("/orders"); });
  expect(text()).toContain("¿Descartar esta venta?");
  await click(button("Seguir vendiendo"));
  expect(router.state.location.pathname).toBe("/es-PE/in-store-sale");
  await act(async () => { void router.navigate("/orders"); });
  await click(button("Descartar venta"));
  await vi.waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
});

test("a scan leaves the focused quantity as it was, and Cobrar waits for every scan", async () => {
  await mount();
  await addPolo();
  const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Polo"]')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { set.call(input, "3"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  input.focus();
  await act(async () => {
    for (const code of ["GORRA", "GORRA", "GORRA"]) {
      for (const key of code) { press(key); set.call(input, input.value + key); input.dispatchEvent(new Event("input", { bubbles: true })); }
      press("Enter");
    }
    button("Cobrar S/")!.click();
  });
  await vi.waitFor(() => expect(text()).toContain("Cobrar S/ 267.00"));
  await vi.waitFor(() => expect(document.body.querySelector<HTMLInputElement>('input[name="amount"]')?.value).toBe("267.00"));
  expect(quantity()).toBe("3");
});

test("a register closed meanwhile shows the opening form over the intact sale", async () => {
  await mount({ charge: async () => json({ error: { code: "REGISTER_CLOSED" } }, 409) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("La caja se cerró. Ábrela para cobrar esta venta."));
  expect(button("Abrir caja")).toBeDefined();
  expect(quantity()).toBe("1");
});

test.each(["", "0"])("a numeric scan leaves an empty or invalid quantity as it was (%j)", async (left) => {
  await mount();
  await addPolo();
  await scan("POLO");
  await scan("POLO");
  await vi.waitFor(() => expect(text()).toContain("Cobrar S/ 177.00"));
  const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Polo"]')!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  const put = (value: string) => { set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
  async function typedScan(code: string) {
    for (const key of code) await act(async () => { press(key); put(input.value + key); });
    await act(async () => { press("Enter"); });
  }
  input.focus();
  await act(async () => put(left));

  await typedScan("7509999999999");
  await vi.waitFor(() => expect(text()).toContain("No existe un producto con el código 7509999999999."));
  expect(text()).toContain("Cobrar S/ 177.00");
  await act(async () => input.blur());
  expect(input.value).toBe("3");

  input.focus();
  await act(async () => put(left));
  await typedScan("7501234567890");
  await vi.waitFor(() => expect(text()).toContain("Cobrar S/ 207.00"));
  expect(input.value).toBe("3");
});

test.each([
  ["failed", () => json({}, 500), "No pudimos buscar el código XXXX1. Escanéalo de nuevo."],
  ["unknown", () => json({ match: null }), "No existe un producto con el código XXXX1."],
  ["deactivated", () => json({ match: { status: "deactivated", name: "Casaca" } }), "Casaca está desactivado y no se vende."],
])("Cobrar does not open when a pending scan added nothing (%s)", async (_, answer, said) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await mount({ lookup: (code) => code === "XXXX1" ? held.then(answer) : undefined });
  await addPolo();
  await scan("XXXX1");
  await click(button("Cobrar S/"));
  await act(async () => release());
  await vi.waitFor(() => expect(text()).toContain(said));
  expect(text()).not.toContain("Confirmar cobro");
  expect(button("Cobrar S/")!.disabled).toBe(false);
});

test("a scan that failed is still said after a good one that followed", async () => {
  await mount();
  await addPolo();
  await act(async () => { for (const key of [..."XXXX1", "Enter", ..."GORRA", "Enter"]) press(key); });
  await vi.waitFor(() => expect(text()).toContain("Cobrar S/ 89.00"));
  expect(text()).toContain("No existe un producto con el código XXXX1.");
});

test("a sale recorded while leaving is shown and never offered for discard", async () => {
  let answer = () => {};
  const charged = new Promise<Response>((resolve) => { answer = () => resolve(json({ sale: { orderId: uuid(30), number: 1043, total: money(59) } }, 201)); });
  const { router } = await mount({ charge: () => charged });
  await openCharge();
  await click(button("Confirmar cobro"));
  await act(async () => { void router.navigate("/orders"); });
  expect(text()).toContain("Si sales, revísalo en Ventas.");
  await act(async () => answer());
  await vi.waitFor(() => expect(text()).toContain("Venta #1043 cobrada."));
  expect(text()).not.toContain("Descartar");
  expect(text()).not.toContain("Si sales, revísalo en Ventas.");
  expect(router.state.location.pathname).toBe("/es-PE/in-store-sale");
});

test("removing every product forgets a Cobrar that was waiting for a scan", async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await mount({ lookup: (code) => code === "GORRA" ? held.then(() => json({ match: { status: "sellable", variant: catalog[1] } })) : undefined });
  await addPolo();
  await scan("GORRA");
  await click(button("Cobrar S/"));
  await click(document.body.querySelector('button[aria-label="Quitar Polo"]')!);
  await act(async () => release());
  await vi.waitFor(() => expect(text()).toContain("Cobrar S/ 30.00"));
  expect(text()).not.toContain("Confirmar cobro");
});

test("a unit past the maximum quantity is said, not dropped in silence", async () => {
  await mount();
  await addPolo();
  const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Polo"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "9999"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(text()).toContain("Máximo 9999 unidades por producto.");
  await scan("POLO");
  await vi.waitFor(() => expect(text()).toContain("No se agregó Polo: ya tiene el máximo de 9999 unidades."));
  expect(quantity()).toBe("9999");
});

test("a lost opening with the register still closed says nothing was saved", async () => {
  await mount({ charge: async () => json({ error: { code: "REGISTER_CLOSED" } }, 409) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(button("Abrir caja")).toBeDefined());
  const amount = document.body.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "50"); amount.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Abrir caja"));
  await vi.waitFor(() => expect(text()).toContain("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo."));
});
