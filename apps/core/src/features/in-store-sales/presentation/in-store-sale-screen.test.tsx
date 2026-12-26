// @vitest-environment jsdom
import { act, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { OpenRegisterForm } from "@core/src/features/cash-register/presentation/open-register-form";
import { usePaymentMethods } from "@core/src/features/orders/presentation/use-payment-methods";
import type { VoucherOptions } from "@core/src/features/invoicing/application/voucher-check";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import { InStoreSaleScreen } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";
import { withQueries } from "@core/tests/render-with-queries";

const customers = vi.hoisted(() => vi.fn());

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); window.localStorage.clear(); document.body.innerHTML = ""; });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" });
const variant = (n: number, productName: string, price: number) => ({ variantId: uuid(n), productId: uuid(100 + n), productName, imageUrl: null, variantAttributes: {}, sku: productName.toUpperCase(),
  unitPrice: money(price), available: 20, volumePrices: [] });
const catalog = [variant(1, "Polo", 59), variant(2, "Gorra", 30), { ...variant(3, "Media", 30), sku: "7501234567890" }];
/** A part of the catalog with these products, each with a single variant. */
const catalogOf = (...variants: typeof catalog) => ({ next: null, categories: [],
  products: variants.map((item) => ({ productId: item.productId, name: item.productName, imageUrl: null, options: [], variants: [item] })) });
const cashMethod = { id: uuid(10), kind: "cash", name: "Efectivo", version: 1 };
const walletless = { id: uuid(11), kind: "card", name: "Tarjeta", version: 1 };

type Stubs = Readonly<{
  lookup?: (code: string) => Promise<Response> | undefined; methods?: unknown[]; methodsDown?: () => boolean; search?: (text: string) => Promise<Response>; charge?: () => Promise<Response>; sale?: () => Response;
  voucherOptions?: VoucherOptions; reloadOptions?: () => void; people?: typeof people; laterPeople?: typeof people; note?: (body: Record<string, string>) => Response;
}>;
const people = [{ id: "ana", name: "Ana" }, { id: "luis", name: "Luis" }];
const preview = { series: "NV01", issueDate: "2026-12-23", lines: [], total: 59, digest: "d".repeat(64) };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function mount(stubs: Stubs = {}, canConfigure = true) {
  Object.assign(URL, { createObjectURL: () => "blob:ticket", revokeObjectURL: () => {} });
  const fetchStub = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    // Only the page's own locale is answered: without the prefix the access guard would redirect.
    if (url.startsWith("/es-PE/orders/") && url.endsWith("/sales-note")) return stubs.note!(JSON.parse(String(init!.body)));
    if (url.startsWith("/es-PE/orders/") && url.endsWith("/ticket")) return new Response("%PDF-", { headers: { "Content-Type": "application/pdf" } });
    if (url.startsWith("/api/company/payment-methods")) return stubs.methodsDown?.() ? new Response("{}", { status: 503 }) : json({ methods: stubs.methods ?? [cashMethod, walletless], limit: 20 });
    if (url.startsWith("/es-PE/in-store-sale/variants")) {
      const asked = new URL(url, "http://test").searchParams;
      if (asked.has("text")) return stubs.search?.(asked.get("text")!) ?? json(catalogOf());
      const code = asked.get("code");
      const answer = stubs.lookup?.(code!);
      if (answer) return answer;
      const found = catalog.find((item) => item.sku === code);
      return json({ match: found ? { status: "sellable", variant: found } : null });
    }
    if (url === "/api/customers/search?include=favorite") {
      const answer = await customers();
      return answer ? json(answer) : new Response("{}", { status: 500 });
    }
    if (url === "/es-PE/in-store-sale/charge") return stubs.charge!();
    if (url.startsWith("/es-PE/in-store-sale/sales/")) return stubs.sale!();
    throw new Error(`Unexpected request ${url}`);
  });
  vi.stubGlobal("fetch", fetchStub);
  window.history.replaceState(null, "", "/es-PE/in-store-sale");
  /** `laterPeople` is what the next read of the options finds. */
  function Page() {
    const [team, setTeam] = useState(stubs.people ?? people);
    // What the route connects.
    const methods = usePaymentMethods();
    const queryClient = useQueryClient();
    const reloadMethods = useCallback(() => void queryClient.refetchQueries({ queryKey: ["payment-methods"] }), [queryClient]);
    const reload = useCallback(() => { if (stubs.laterPeople) setTeam(stubs.laterPeople); stubs.reloadOptions?.(); }, []);
    return <InStoreSaleScreen register={{ kind: "open", shiftId: uuid(20) }} person={{ id: "ana", name: "Ana" }} currency="PEN"
      canConfigure={canConfigure} links={{ paymentSettings: "/settings/payments", invoicingSettings: "/settings/invoicing", orders: "/orders", home: "/dashboard", cashRegister: "/cash-register" }}
      people={team} voucherOptions={stubs.voucherOptions ?? "unavailable"} reloadOptions={reload}
      openRegisterForm={(handlers) => <OpenRegisterForm {...handlers} />} reloadRegister={async () => true} methods={methods} reloadMethods={reloadMethods} />;
  }
  const router = createMemoryRouter([
    { path: "/es-PE/in-store-sale", element: <Page /> },
    { path: "/orders", element: <p>Lista de ventas</p> },
  ], { initialEntries: ["/es-PE/in-store-sale"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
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
  await vi.waitFor(() => expect(quantity()).toBeDefined());
}
async function openCharge() {
  await addPolo();
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
}
const quantity = () => document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Polo"]')?.value;

test("a scan with Cobrar open adds nothing and says why", async () => {
  await mount();
  await openCharge();
  await scan("GORRA");
  expect(text()).toContain("Vuelve a la venta para agregar productos.");
  expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(1);
  expect(field("received").placeholder).toBe("59.00");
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
  await openCharge();
  await vi.waitFor(() => expect(text()).toContain("Para cobrar en efectivo, agrega Efectivo en Medios de cobro."));
  expect(text()).toContain("Pídeselo a quien administra la tienda.");
  expect(text()).not.toContain("Configurar medios de cobro");
});

test("a sale recorded by an earlier attempt shows its own number and no wrong change", async () => {
  await mount({ charge: async () => json({ error: { code: "ORDER_ALREADY_EXISTS" } }, 409), sale: () => json({ sale: { orderId: uuid(30), number: 1041, total: money(30) } }) });
  await openCharge();
  await type("received", "100");
  expect(text()).toContain("Vuelto S/ 41.00");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1041 cobrada"));
  expect(text()).not.toContain("Vuelto");
});

test("the change stays on screen until the next product", async () => {
  await mount({ charge: async () => json({ sale: { orderId: uuid(30), number: 1042, total: money(59) } }, 201) });
  await openCharge();
  await type("received", "70");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Vuelto S/ 11.00"));
  expect(text()).toContain("Venta #1042 cobrada");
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
  await click(button("Cobrar"));
  expect(field("received").placeholder).toBe("65.00");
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
    button("Cobrar")!.click();
  });
  await vi.waitFor(() => expect(text()).toContain("Total S/ 267.00"));
  await vi.waitFor(() => expect(document.body.querySelector<HTMLInputElement>('input[name="received"]')?.placeholder).toBe("267.00"));
  expect(document.body.querySelector("li[data-variant]:last-child")!.textContent).toContain("3 unidades");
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
  await vi.waitFor(() => expect(text()).toContain("Total S/ 177.00"));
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
  expect(text()).toContain("Total S/ 177.00");
  await act(async () => input.blur());
  expect(input.value).toBe("3");

  input.focus();
  await act(async () => put(left));
  await typedScan("7501234567890");
  await vi.waitFor(() => expect(text()).toContain("Total S/ 207.00"));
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
  await click(button("Cobrar"));
  await act(async () => release());
  await vi.waitFor(() => expect(text()).toContain(said));
  expect(text()).not.toContain("Confirmar cobro");
  expect(button("Cobrar")!.disabled).toBe(false);
});

test("a scan that failed is still said after a good one that followed", async () => {
  await mount();
  await addPolo();
  await act(async () => { for (const key of [..."XXXX1", "Enter", ..."GORRA", "Enter"]) press(key); });
  await vi.waitFor(() => expect(text()).toContain("Total S/ 89.00"));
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
  await vi.waitFor(() => expect(text()).toContain("Venta #1043 cobrada"));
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
  await click(button("Cobrar"));
  await click(document.body.querySelector('button[aria-label="Quitar Polo"]')!);
  await act(async () => release());
  await vi.waitFor(() => expect(text()).toContain("Total S/ 30.00"));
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

const requested = (fetchStub: ReturnType<typeof vi.fn>, ending: string) => fetchStub.mock.calls.filter(([url]) => String(url).endsWith(ending));
const charged = async () => json({ sale: { orderId: uuid(30), number: 1042, total: money(59) } }, 201);
async function pick(label: string, option: string) {
  await click(document.body.querySelector(`[aria-label="${label}"]`)!);
  await click([...document.body.querySelectorAll('[role="option"]')].find((element) => element.textContent === option));
}
async function choose(label: string, option: string) {
  await click([...document.body.querySelectorAll(`[aria-label="${label}"] button`)].find((element) => element.textContent === option));
}
const field = (name: string) => document.body.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;

test("the seller returns to the person charging after a sale", async () => {
  const { fetchStub } = await mount({ charge: charged });
  await addPolo();
  await pick("Vendedor", "Luis");
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  expect(JSON.parse(String(requested(fetchStub, "/in-store-sale/charge")[0]![1].body))).toMatchObject({ sellerId: "luis", voucher: { kind: "none" } });
  await vi.waitFor(() => expect(requested(fetchStub, `/es-PE/orders/${uuid(30)}/ticket`)).toHaveLength(1));
  expect(document.body.querySelector('[aria-label="Vendedor"]')!.textContent).toContain("Ana");
});

test("a scan with Nuevo cliente open changes nothing", async () => {
  customers.mockResolvedValue(null);
  await mount();
  await addPolo();
  await click(button("Agregar cliente"));
  await click(button("Nuevo cliente"));
  const input = document.body.querySelector<HTMLInputElement>("[role=dialog] input:not([type=hidden])")!;
  input.focus();
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { for (const key of "GORRA") { press(key); set.call(input, input.value + key); input.dispatchEvent(new Event("input", { bubbles: true })); } press("Enter"); });
  expect(input.value).toBe("");
  expect(text()).toContain("Cierra esta ventana para agregar productos.");
  expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(1);
});

test("the voucher starts with the customer's billing data", async () => {
  customers.mockResolvedValue({ hasCustomers: true, truncated: false, customers: [{ id: uuid(40), name: "Carla Ríos", phone: "+51977909427", document: null,
    lastBilling: { documentType: "national_id", number: "45678912", name: "Carla Ríos Soto", address: null } }] });
  await mount({ voucherOptions: "all" });
  await addPolo();
  await click(button("Agregar cliente"));
  const search = document.body.querySelector<HTMLInputElement>("#customer-search")!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "977"); search.dispatchEvent(new Event("input", { bubbles: true })); });
  await vi.waitFor(() => expect(document.body.querySelector('[role="option"]')).not.toBeNull());
  await click(document.body.querySelector('[role="option"]')!);
  await click(button("Cobrar"));
  await choose("Comprobante", "Boleta");
  expect([field("documentNumber").value, field("name").value]).toEqual(["45678912", "Carla Ríos Soto"]);
});

test("the voucher field is hidden when invoicing is unavailable", async () => {
  await mount();
  await openCharge();
  expect(document.body.querySelector('[aria-label="Comprobante"]')).toBeNull();
});

test("a failed voucher keeps the sale and prints nothing", async () => {
  const { fetchStub } = await mount({ voucherOptions: "all", charge: charged,
    note: (body) => body.intent === "preview" ? json(preview) : json({ error: { code: "ORDER_CANCELLED", message: "" } }, 409) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("No se pudo emitir la nota de venta. Revísala en el pedido."));
  expect(text()).toContain("Venta #1042 cobrada");
  expect(document.body.querySelector(`a[href="/orders/${uuid(30)}"]`)).not.toBeNull();
  expect(requested(fetchStub, "/sales-note")).toHaveLength(2);
  expect(requested(fetchStub, "/ticket")).toHaveLength(0);
});

test("the voucher and its data stay when the total changed", async () => {
  await mount({ voucherOptions: "all", charge: async () => json({ error: { code: "TOTAL_CHANGED", total: money(65), lines: [{ variantId: uuid(1), quantity: 1, unitPrice: money(65), subtotal: money(65) }] } }, 409) });
  await openCharge();
  await choose("Comprobante", "Factura");
  await type("taxId", "20601234567");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("El total cambió a S/ 65.00."));
  await click(button("Cobrar"));
  expect(field("taxId").value).toBe("20601234567");
});

test("an invalid buyer marks the fields and keeps the charge open", async () => {
  await mount({ voucherOptions: "all", charge: async () => json({ error: { code: "INVALID_BUYER", issues: [{ field: "taxId", rule: "required" }] } }, 422) });
  await openCharge();
  await choose("Comprobante", "Factura");
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Completa este campo."));
  expect(field("taxId").getAttribute("aria-invalid")).toBe("true");
  await type("taxId", "20601234567");
  expect(field("taxId").getAttribute("aria-invalid")).toBeNull();
  expect(text()).not.toContain("Completa este campo.");
});

test("a sale charged with invoicing off does not decide the voucher proposed later", async () => {
  await mount({ charge: charged });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  act(() => root!.unmount());
  container.remove();
  await mount({ voucherOptions: "all" });
  await openCharge();
  expect(document.body.querySelector('[aria-label="Comprobante"] [data-state="on"]')!.textContent).toContain("Nota de venta");
});

const sellerSelect = () => document.body.querySelector('[aria-label="Vendedor"]')!;
const refusedSeller = async () => json({ error: { code: "SELLER_NOT_ACTIVE" } }, 422);

test("a seller who is no longer active is named and another can be chosen", async () => {
  const answers = [refusedSeller, charged];
  const { fetchStub } = await mount({ people: [...people, { id: "eva", name: "Eva" }], charge: () => answers.shift()!() });
  await addPolo();
  await pick("Vendedor", "Luis");
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Luis ya no está activo. Elige otro vendedor."));
  expect(button("Confirmar cobro")).toBeUndefined();
  expect(quantity()).toBe("1");
  expect(sellerSelect().textContent).toContain("Ana");
  await pick("Vendedor", "Eva");
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  expect(JSON.parse(String(requested(fetchStub, "/in-store-sale/charge")[1]![1].body))).toMatchObject({ sellerId: "eva" });
});

test("a chosen seller missing from a later read keeps their name until the charge is refused", async () => {
  await mount({ laterPeople: [people[0]!], charge: refusedSeller });
  await addPolo();
  await pick("Vendedor", "Luis");
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(sellerSelect().textContent).toContain("Luis");
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Luis ya no está activo. Elige otro vendedor."));
  expect(sellerSelect().textContent).toContain("Ana");
});

test("the options are read again when the window regains focus", async () => {
  const reloadOptions = vi.fn();
  await mount({ reloadOptions });
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(reloadOptions).toHaveBeenCalled();
});

test("a charge refused by the session keeps the sale and says why", async () => {
  await mount({ charge: async () => json({ code: "UNAUTHENTICATED", error: "x" }, 401) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Tu sesión venció."));
  expect(button("Confirmar cobro")?.disabled).toBe(false);
  expect(document.body.querySelector("li[data-variant]:last-child")!.textContent).toContain("1 unidad");
});

const chargedSale = (number: number) => json({ sale: { orderId: uuid(30), number, total: money(59) } }, 201);
const missing = () => json({ error: { code: "ORDER_NOT_FOUND" } }, 404);
const requestsTo = (fetchStub: Awaited<ReturnType<typeof mount>>["fetchStub"], path: string) => fetchStub.mock.calls.filter(([url]) => String(url).includes(path));
const sentCharges = (fetchStub: Awaited<ReturnType<typeof mount>>["fetchStub"]) => requestsTo(fetchStub, "/in-store-sale/charge").map(([, init]) => JSON.parse(String(init!.body)) as { orderId: string });

test("a charge without an answer is sent once and verified with its id", async () => {
  let reads = 0;
  const { fetchStub } = await mount({ charge: async () => { throw new TypeError("lost"); }, sale: () => reads++ === 0 ? missing() : chargedSale(1042) });
  await openCharge();
  vi.useFakeTimers();
  await click(button("Confirmar cobro"));
  expect(text()).toContain("Verificando…");
  await act(async () => { await vi.advanceTimersByTimeAsync(2_500); });
  expect(text()).toContain("Venta #1042 cobrada");
  const [sent] = sentCharges(fetchStub);
  expect(sentCharges(fetchStub)).toHaveLength(1);
  expect(requestsTo(fetchStub, `/in-store-sale/sales/${sent!.orderId}`)).toHaveLength(2);
});

test("a charge that is missing until the time ends is not recorded and can be charged with the same ids", async () => {
  let charges = 0;
  const { fetchStub } = await mount({ charge: async () => { if (charges++ === 0) throw new TypeError("lost"); return chargedSale(1042); }, sale: missing });
  await openCharge();
  vi.useFakeTimers();
  await click(button("Confirmar cobro"));
  await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
  expect(text()).toContain("Verificando…");
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(text()).toContain("La venta no se registró. Cobra de nuevo.");
  expect(requestsTo(fetchStub, "/in-store-sale/sales/")).toHaveLength(6);
  vi.useRealTimers();
  await click(button("Cobrar"));
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  const [first, second] = sentCharges(fetchStub);
  expect(second).toEqual(first);
});

test("a verification refused by the session stops at once and says why", async () => {
  const { fetchStub } = await mount({ charge: async () => { throw new TypeError("lost"); }, sale: () => json({ code: "UNAUTHENTICATED", error: "x" }, 401) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Tu sesión venció."));
  expect(requestsTo(fetchStub, "/in-store-sale/sales/")).toHaveLength(1);
  expect(document.body.querySelector("li[data-variant]:last-child")!.textContent).toContain("1 unidad");
});

test("pressing Cobrar twice sends one charge", async () => {
  const { fetchStub } = await mount({ charge: () => new Promise<Response>(() => {}) });
  await openCharge();
  const confirm = button("Confirmar cobro")!;
  await click(confirm);
  await click(confirm);
  expect(sentCharges(fetchStub)).toHaveLength(1);
});

const focus = () => act(async () => { window.dispatchEvent(new Event("focus")); });

test("the payment methods of the sale are read again when the window regains focus", async () => {
  const methods: unknown[] = [cashMethod];
  const { fetchStub } = await mount({ methods });
  await openCharge();
  methods.splice(0, 1, walletless);
  await focus();
  await vi.waitFor(() => expect(text()).toContain("Para cobrar en efectivo, agrega Efectivo"));
  expect(requestsTo(fetchStub, "payment-methods")).toHaveLength(2);
});

test("a failed re-read on focus keeps the payment methods that were there", async () => {
  let down = false;
  const { fetchStub } = await mount({ methodsDown: () => down });
  await openCharge();
  down = true;
  await focus();
  await vi.waitFor(() => expect(requestsTo(fetchStub, "payment-methods")).toHaveLength(2));
  expect(button("Confirmar cobro")!.disabled).toBe(false);
  expect(text()).not.toContain("No pudimos cargar");
});

test("typing fast leaves the results of the last text in the in-store search", async () => {
  const answers = new Map<string, (name: string) => void>();
  await mount({ search: (query) => query === "" ? Promise.resolve(json(catalogOf())) : new Promise<Response>((resolve) => answers.set(query, (name) => resolve(json(catalogOf(variant(4, name, 10)))))) });
  await vi.waitFor(() => expect(text()).toContain("Escanea un producto"));
  const search = document.body.querySelector<HTMLInputElement>("#in-store-search")!;
  const write = (value: string) => act(async () => { search.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value); search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" })); });
  await write("pol");
  await vi.waitFor(() => expect(answers.has("pol")).toBe(true));
  await write("polo");
  await vi.waitFor(() => expect(answers.has("polo")).toBe(true));
  await act(async () => answers.get("polo")!("Polo nuevo"));
  await act(async () => answers.get("pol")!("Polo viejo"));
  await vi.waitFor(() => expect(text()).toContain("Polo nuevo"));
  expect(text()).not.toContain("Polo viejo");
});

test("two codes scanned one after the other enter in that order, the last one on top", async () => {
  let release: () => void = () => {};
  await mount({ lookup: (code) => code === "POLO" ? new Promise<Response>((resolve) => { release = () => resolve(json({ match: { status: "sellable", variant: catalog[0] } })); }) : undefined });
  await vi.waitFor(() => expect(text()).toContain("Escanea un producto"));
  await scan("POLO");
  await scan("GORRA");
  expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(0);
  await act(async () => release());
  await vi.waitFor(() => expect(document.body.querySelectorAll("li[data-variant]")).toHaveLength(2));
  expect([...document.body.querySelectorAll<HTMLElement>("li[data-variant]")].map((line) => line.dataset.variant)).toEqual([uuid(2), uuid(1)]);
});

test("Reintentar reads payment methods that never loaded", async () => {
  let down = true;
  await mount({ methodsDown: () => down });
  await addPolo();
  await click(button("Cobrar"));
  await vi.waitFor(() => expect(text()).toContain("No pudimos cargar"));
  expect(button("Confirmar cobro")!.disabled).toBe(true);
  down = false;
  await click(button("Reintentar"));
  await vi.waitFor(() => expect(button("Confirmar cobro")!.disabled).toBe(false));
});


const card = (n: number) => document.body.querySelector<HTMLButtonElement>(`[data-product="${uuid(100 + n)}"]`)!;

test("a tap on a product without options adds it, and its card counts the units of the sale", async () => {
  await mount({ search: async () => json(catalogOf(catalog[0]!, { ...catalog[1]!, available: 0 })) });
  await vi.waitFor(() => expect(card(1)).not.toBeNull());
  expect(card(2).disabled).toBe(true);
  expect(card(2).textContent).toContain("Agotado");
  await click(card(1));
  await click(card(1));
  expect(quantity()).toBe("2");
  expect(card(1).textContent).toContain("2 en la venta");
});

test("a product with options opens its combinations and one tap adds one", async () => {
  const size = (n: number, Talla: string, available: number) => ({ ...variant(n, "Polo", 59), productId: uuid(101), variantAttributes: { Talla }, available });
  await mount({ search: async () => json({ next: null, categories: [], products: [{ productId: uuid(101), name: "Polo", imageUrl: null,
    options: [{ name: "Talla", values: ["S", "M"] }], variants: [size(1, "S", 0), size(2, "M", 4)] }] }) });
  await vi.waitFor(() => expect(card(1)).not.toBeNull());
  await click(card(1));
  const cell = (name: string) => document.body.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  await vi.waitFor(() => expect(cell("M: 4 en stock")).not.toBeNull());
  expect(cell("S: Agotado")!.disabled).toBe(true);
  await click(cell("M: 4 en stock")!);
  expect([...document.body.querySelectorAll<HTMLElement>("li[data-variant]")].map((line) => line.dataset.variant)).toEqual([uuid(2)]);
  expect(document.querySelector("[data-variant-cell]")).toBeNull();
});

const amounts = () => [...document.body.querySelectorAll<HTMLInputElement>('input[name="amount"]')].map((input) => input.value);
const chosenMethods = () => [...document.body.querySelectorAll('[data-row] [role="radio"][aria-checked="true"]')].map((element) => element.textContent);
const backToSale = () => click(button("Volver a la venta"));

test("Volver a la venta loses nothing", async () => {
  await mount();
  await openCharge();
  await type("received", "100");
  await backToSale();
  expect(button("Confirmar cobro")).toBeUndefined();
  expect(quantity()).toBe("1");
  await click(button("Cobrar"));
  expect(field("received").value).toBe("100");
  expect(text()).toContain("Vuelto S/ 41.00");

  await click(button("Agregar otro medio"));
  await type("amount", "20");
  await backToSale();
  await click(button("Cobrar"));
  expect(amounts()).toEqual(["20", "39.00"]);
  expect(chosenMethods()).toEqual(["Efectivo", "Tarjeta"]);
  expect(field("received").value).toBe("100");
  expect(button("Confirmar cobro")!.disabled).toBe(false);
});

test("a single payment follows the total changed in the sale, and what was received stays", async () => {
  await mount();
  await openCharge();
  await click(document.body.querySelectorAll('[role="radio"]')[1]);
  await backToSale();
  await scan("GORRA");
  await vi.waitFor(() => expect(lineIds()).toHaveLength(2));
  await click(button("Cobrar"));
  expect(chosenMethods()).toEqual(["Tarjeta"]);
  expect(button("Confirmar cobro")!.disabled).toBe(false);

  await click(document.body.querySelectorAll('[role="radio"]')[0]);
  expect(field("received").placeholder).toBe("89.00");
  await type("received", "100");
  await backToSale();
  await scan("GORRA");
  await vi.waitFor(() => expect(document.body.querySelector<HTMLInputElement>('input[aria-label="Cantidad de Gorra"]')?.value).toBe("2"));
  await click(button("Cobrar"));
  expect(field("received").value).toBe("100");
  expect(field("received").placeholder).toBe("119.00");
  expect(button("Confirmar cobro")!.disabled).toBe(true);
});

test("a split typed by hand stays when the total changes, and says what is missing", async () => {
  await mount();
  await openCharge();
  await click(button("Agregar otro medio"));
  await type("amount", "20");
  await act(async () => {
    const second = document.body.querySelectorAll<HTMLInputElement>('input[name="amount"]')[1]!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(second, "39");
    second.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await backToSale();
  await scan("GORRA");
  await vi.waitFor(() => expect(lineIds()).toHaveLength(2));
  await click(button("Cobrar"));
  expect(amounts()).toEqual(["20", "39"]);
  expect(text()).toContain("Faltan S/ 30.00");
  expect(button("Confirmar cobro")!.disabled).toBe(true);
});

test("the payments of a sale never reach the next one", async () => {
  await mount({ charge: charged });
  const typeSplit = async () => {
    await type("received", "100");
    await click(button("Agregar otro medio"));
    await type("amount", "20");
  };
  const expectClean = () => {
    expect(amounts()).toEqual([]);
    expect(field("received").value).toBe("");
    expect(field("received").placeholder).toBe("59.00");
  };
  await openCharge();
  await typeSplit();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  await openCharge();
  expectClean();

  // The same with a sale that was emptied by hand.
  await typeSplit();
  await backToSale();
  await click(document.body.querySelector('button[aria-label^="Quitar"]')!);
  expect(lineIds()).toEqual([]);
  await openCharge();
  expectClean();
});

test("a quick amount fills what was received and shows the change", async () => {
  await mount();
  await openCharge();
  expect(button("Exacto")!.getAttribute("aria-pressed")).toBe("true");
  await click(button("S/ 100"));
  expect(field("received").value).toBe("100.00");
  expect(text()).toContain("Vuelto S/ 41.00");
});

test("a sale split in two takes the rest in the second payment, and going back to one pays the whole total", async () => {
  await mount();
  await openCharge();
  await click(button("Agregar otro medio"));
  await type("amount", "20");
  expect([...document.body.querySelectorAll<HTMLInputElement>('input[name="amount"]')].map((input) => input.value)).toEqual(["20", "39.00"]);
  await click(document.body.querySelector('[data-row="1"] button[aria-label="Quitar este pago"]')!);
  expect(document.body.querySelector('input[name="amount"]')).toBeNull();
  expect(button("Confirmar cobro")!.disabled).toBe(false);
});

test("without any payment method the sale says so and cannot be charged", async () => {
  await mount({ methods: [] });
  await addPolo();
  await vi.waitFor(() => expect(text()).toContain("Agrega tus medios de cobro para vender en tienda."));
  expect(button("Cobrar")!.disabled).toBe(true);
});

test("Nueva venta goes back to the catalog", async () => {
  await mount({ charge: charged, search: async () => json(catalogOf(catalog[0]!)) });
  await openCharge();
  await click(button("Confirmar cobro"));
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada"));
  await click(button("Nueva venta"));
  expect(text()).not.toContain("Venta #1042 cobrada");
  await vi.waitFor(() => expect(card(1)).not.toBeNull());
});

test("a second payment left empty by the first says what is missing to confirm", async () => {
  await mount();
  await openCharge();
  await click(button("Agregar otro medio"));
  expect(button("Confirmar cobro")!.disabled).toBe(true);
  expect(text()).toContain("Escribe el monto de cada pago.");
  await type("amount", "20");
  expect(text()).not.toContain("Escribe el monto de cada pago.");
  expect(button("Confirmar cobro")!.disabled).toBe(false);
});

test("in Portuguese the amounts are written with a comma, and a typed comma counts", async () => {
  await mount();
  await openCharge();
  await act(async () => { await i18n.changeLanguage("pt"); });
  try {
    expect(field("received").placeholder).toBe("59,00");
    await type("received", "100,50");
    expect(text()).toContain("Troco PEN 41,50");
    await click(button("PEN 100"));
    expect(field("received").value).toBe("100,00");
    await click(button("Adicionar outro meio"));
    await type("amount", "20,5");
    expect([...document.body.querySelectorAll<HTMLInputElement>('input[name="amount"]')].map((input) => input.value)).toEqual(["20,5", "38,50"]);
  } finally { await act(async () => { await i18n.changeLanguage("es"); }); }
});

const lineIds = () => [...document.body.querySelectorAll<HTMLElement>("li[data-variant]")].map((line) => line.dataset.variant);

test("a scan with the options box open adds its product and closes the box", async () => {
  const size = (n: number, Talla: string) => ({ ...variant(n, "Polo", 59), productId: uuid(101), variantAttributes: { Talla } });
  await mount({ search: async () => json({ next: null, categories: [], products: [{ productId: uuid(101), name: "Polo", imageUrl: null,
    options: [{ name: "Talla", values: ["S", "M"] }], variants: [size(1, "S"), size(4, "M")] }] }) });
  await vi.waitFor(() => expect(card(1)).not.toBeNull());
  await click(card(1));
  await vi.waitFor(() => expect(document.querySelector("[data-variant-cell]")).not.toBeNull());
  await scan("GORRA");
  await vi.waitFor(() => expect(lineIds()).toEqual([uuid(2)]));
  expect(document.querySelector("[data-variant-cell]")).toBeNull();
});

test("a scan with the sale opened on a phone adds its product on top and leaves the sale open", async () => {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: !query.includes("min-width"), media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  await mount();
  await scan("POLO");
  await vi.waitFor(() => expect(text()).toContain("1 producto"));
  await click(button("1 producto"));
  await vi.waitFor(() => expect(lineIds()).toEqual([uuid(1)]));
  await scan("GORRA");
  await vi.waitFor(() => expect(lineIds()).toEqual([uuid(2), uuid(1)]));
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await scan("XXXX1");
  await vi.waitFor(() => expect(text()).toContain("No existe un producto con el código XXXX1."));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("a sale card and a sale line whose small photo fails show the original, and the initial when it fails too", async () => {
  const original = "https://img.test/polo";
  const polo = { ...variant(1, "Polo", 59), imageUrl: sizedPhotoUrl(original, "small") as unknown as null };
  await mount({ lookup: () => Promise.resolve(json({ match: { status: "sellable", variant: polo } })), search: async () => { const part = catalogOf(polo); return json({ ...part, products: part.products.map((product) => ({ ...product, imageUrl: polo.imageUrl })) }); } });
  const photos = () => [...document.body.querySelectorAll("img")].map((image) => image.getAttribute("src"));
  const failAll = () => act(async () => { for (const image of document.body.querySelectorAll("img")) image.dispatchEvent(new Event("error")); });
  await scan("POLO");
  await vi.waitFor(() => expect(photos()).toHaveLength(2));
  await failAll();
  expect(photos()).toEqual([original, original]);
  await failAll();
  expect(photos()).toEqual([]);
});
