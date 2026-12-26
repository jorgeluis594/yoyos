// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Outlet, RouterProvider, UNSAFE_ErrorResponseImpl } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import InStoreSale, { clientLoader } from "@core/app/routes/in-store-sale";
import type { VoucherOptions } from "@core/src/features/invoicing/application/voucher-check";
import { withQueries } from "@core/tests/render-with-queries";
import type { RegisterState } from "@core/src/features/in-store-sales/presentation/in-store-sale-screen";

// The server loader is stubbed: the route's server composition is not loaded.
vi.mock("@core/src/features/cash-register/composition", () => ({ cashRegister: {} }));
vi.mock("@core/src/features/in-store-sales/composition", () => ({ inStoreSales: {} }));
vi.mock("@core/app/private-access", () => ({ middleware: [] }));
vi.mock("@core/app/private-user-context", () => ({ privateUserContext: {} }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); window.localStorage.clear(); });

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" });
const polo = { variantId: uuid(1), productName: "Polo", variantAttributes: {}, sku: "POLO", unitPrice: money(59), available: 20, volumePrices: [] };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const openAnswer = (shiftId: string) => json({ status: "open", shift: { id: shiftId, openingAmount: money(50), openedAt: "2026-12-23T13:00:00.000Z", openedByName: "Ana" },
  summary: { salesCount: 0, soldAmount: money(0), byMethod: [], bySeller: [], expenses: [], cash: { opening: money(50), received: money(0), expenses: money(0), expected: money(50) } } });
const closed = () => json({ status: "closed" });
/** The lost opening was saved after all: a shift other than the one the charge found closed. */
const reopened = () => openAnswer(uuid(21));
const lost = (): never => { throw new TypeError("Failed to fetch"); };

/**
 * The page where it lives: root (with its error boundary) > private layout (no boundary) > the real route, with its real clientLoader.
 * The page finds the register open; each later read of it takes the next of `rereads`. The first charge is refused because the
 * register was closed, and no opening gets its answer back.
 */
async function mount(rereads: (() => Response)[], optionReads: (() => VoucherOptions | null)[] = [], loaderRegisters: RegisterState[] = [],
  { branches = () => ({ kind: "off" }), refusal = "REGISTER_CLOSED" }: Readonly<{ branches?: () => object; refusal?: string }> = {}) {
  let charges = 0;
  let voucherOptions: VoucherOptions | null = "unavailable";
  const serverLoader = async () => {
    // The page's first load and each read of the options take the next of `optionReads`.
    voucherOptions = optionReads.length > 0 ? optionReads.shift()!() : voucherOptions;
    return { saleBranch: branches(), register: loaderRegisters.shift() ?? { kind: "open", shiftId: uuid(20) } satisfies RegisterState, person: { id: "ana", name: "Ana" }, people: [{ id: "ana", name: "Ana" }], voucherOptions,
      currency: "PEN", canConfigure: true, links: { paymentSettings: "/settings/payments", invoicingSettings: "/settings/invoicing", orders: "/orders" } };
  };
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("/es-PE/cash-register/data") && !init?.method) return (rereads.shift() ?? lost)();
    if (url.startsWith("/api/company/payment-methods")) return json({ methods: [{ id: uuid(10), kind: "cash", name: "Efectivo", version: 1 }], limit: 20 });
    if (url.startsWith("/es-PE/in-store-sale/variants")) return json({ match: { status: "sellable", variant: polo } });
    if (url === "/es-PE/in-store-sale/charge") return charges++ === 0 ? json({ error: { code: refusal } }, 409)
      : json({ sale: { orderId: uuid(30), number: 1042, total: money(59) } }, 201);
    return lost();
  }));
  window.history.replaceState(null, "", "/es-PE/in-store-sale");
  const router = createMemoryRouter([{ path: "/", ErrorBoundary: () => <p>ROOT_BOUNDARY</p>, children: [{ Component: Outlet,
    children: [{ path: "es-PE/in-store-sale", Component: InStoreSale, loader: (args) => clientLoader({ ...args, serverLoader } as never) }] }] }],
  { initialEntries: ["/es-PE/in-store-sale"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  return router;
}

const text = () => document.body.textContent!.replace(/\s/g, " ");
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((element) => element.textContent?.replace(/\s/g, " ").startsWith(name));
const click = async (name: string) => act(async () => { button(name)!.click(); });
const lines = () => document.body.querySelectorAll("li[data-variant]");

/** A sale of one Polo whose charge finds the register closed. */
async function chargeOnClosedRegister() {
  await vi.waitFor(() => expect(text()).toContain("Escanea un producto"));
  await act(async () => { for (const key of ["P", "O", "L", "O", "Enter"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(button("Cobrar S/")).toBeDefined());
  await click("Cobrar S/");
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click("Confirmar cobro");
}
async function loseTheOpening() {
  await vi.waitFor(() => expect(button("Abrir caja")).toBeDefined());
  const amount = document.body.querySelector<HTMLInputElement>('[role=dialog] input[inputmode="decimal"]')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(amount, "50"); amount.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Abrir caja");
}
function expectTheSaleUnread() {
  expect(text()).toContain("No pudimos revisar la caja.");
  expect(text()).not.toContain("ROOT_BOUNDARY");
  expect(lines()).toHaveLength(1);
}

test("a lost opening whose register cannot be read keeps the sale and says so", async () => {
  await mount([closed, lost]);
  await chargeOnClosedRegister();
  await loseTheOpening();
  await vi.waitFor(() => expectTheSaleUnread());
});

test("Reintentar reads the register again and the same sale can be charged", async () => {
  await mount([closed, lost, reopened]);
  await chargeOnClosedRegister();
  await loseTheOpening();
  await vi.waitFor(() => expectTheSaleUnread());
  await click("Reintentar");
  await vi.waitFor(() => expect(button("Cobrar S/")?.disabled).toBe(false));
  await click("Cobrar S/");
  await vi.waitFor(() => expect(button("Confirmar cobro")?.disabled).toBe(false));
  await click("Confirmar cobro");
  await vi.waitFor(() => expect(text()).toContain("Venta #1042 cobrada."));
});

test("a lost opening read as closed says nothing was saved", async () => {
  await mount([closed, closed]);
  await chargeOnClosedRegister();
  await loseTheOpening();
  await vi.waitFor(() => expect(text()).toContain("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo."));
  expect(lines()).toHaveLength(1);
});

test("a register closed meanwhile that cannot be read again keeps the sale", async () => {
  await mount([lost]);
  await chargeOnClosedRegister();
  await vi.waitFor(() => expectTheSaleUnread());
});

/** The window regains focus and the options read it starts has arrived. */
async function refocus(reads: ReturnType<typeof vi.fn>) {
  const before = reads.mock.calls.length;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  await vi.waitFor(() => expect(reads.mock.calls.length).toBeGreaterThan(before));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
}
/** Every answer is the same spy, so a test knows when a read was made. */
const answers = (...next: (() => VoucherOptions | null)[]) => {
  const read = vi.fn(() => next.shift()!());
  return { read, reads: next.map(() => read) };
};
async function openChargeOfAPolo() {
  await vi.waitFor(() => expect(text()).toContain("Escanea un producto"));
  await act(async () => { for (const key of ["P", "O", "L", "O", "Enter"]) document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await vi.waitFor(() => expect(button("Cobrar S/")).toBeDefined());
  await click("Cobrar S/");
}
const voucherSelect = () => document.body.querySelector<HTMLElement>('[aria-label="Comprobante"]')!;

test("a failed re-read keeps the voucher options and the chosen voucher", async () => {
  const { read, reads } = answers(() => "sales_note_only", () => "all", lost, () => null);
  await mount([], reads);
  await openChargeOfAPolo();
  await refocus(read);
  await act(async () => voucherSelect().click());
  await act(async () => [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent === "Boleta")!.click());
  for (let failed = 0; failed < 2; failed++) {
    await refocus(read);
    expect(voucherSelect().textContent).toContain("Boleta");
    expect(document.body.querySelector('input[name="documentNumber"]')).not.toBeNull();
    expect(lines()).toHaveLength(1);
  }
});

test("a charge unblocked by a re-read stays unblocked when the next one fails", async () => {
  const { read, reads } = answers(() => null, () => "all", lost);
  await mount([], reads);
  await openChargeOfAPolo();
  await vi.waitFor(() => expect(text()).toContain("Reintentar"));
  expect(button("Confirmar cobro")!.disabled).toBe(true);
  await refocus(read);
  await vi.waitFor(() => expect(button("Confirmar cobro")!.disabled).toBe(false));
  await refocus(read);
  expect(button("Confirmar cobro")!.disabled).toBe(false);
});

const miraflores = { id: uuid(40), name: "Miraflores" };
const surco = { id: uuid(41), name: "Surco" };
const sellingIn = (chosen: typeof miraflores, ...options: (typeof miraflores)[]) => ({ kind: "branches", userId: "ana", options, chosenId: chosen.id });

test("a re-read on focus with another tab's branch changes nothing", async () => {
  const branches = vi.fn().mockReturnValueOnce(sellingIn(miraflores, miraflores, surco)).mockReturnValue(sellingIn(surco, miraflores, surco));
  await mount([], [], [], { branches });
  await openChargeOfAPolo();
  await refocus(branches);
  expect(text()).toContain("Sucursal: Miraflores");
  expect(text()).toContain("Cobrar en Miraflores");
  expect(lines()).toHaveLength(1);
});

test("a charge refused for the branch keeps the notice until another one is chosen, also with only one left", async () => {
  const branches = vi.fn().mockReturnValueOnce(sellingIn(miraflores, miraflores, surco)).mockReturnValue(sellingIn(surco, surco));
  await mount([() => openAnswer(uuid(22))], [], [], { branches, refusal: "BRANCH_NOT_ALLOWED" });
  await chargeOnClosedRegister();
  await vi.waitFor(() => expect(text()).toContain("Ya no vendes en Miraflores. Elige otra sucursal."));
  await vi.waitFor(() => expect(button("Cambiar")).toBeDefined());
  expect(text()).toContain("Sucursal: Miraflores");
  await click("Cambiar");
  await click("Surco");
  await vi.waitFor(() => expect(text()).toContain("Sucursal: Surco"));
  expect(text()).not.toContain("Ya no vendes en Miraflores");
  expect(lines()).toHaveLength(1);
});

test("an opening refused for the branch over a sale leaves the branch choice within reach", async () => {
  const branches = vi.fn().mockReturnValueOnce(sellingIn(miraflores, miraflores, surco)).mockReturnValue(sellingIn(surco, surco));
  await mount([closed], [], [], { branches });
  const served = globalThis.fetch;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === "/es-PE/cash-register/data" && init?.method === "POST" ? json({ error: { code: "BRANCH_NOT_ALLOWED" } }, 409) : served(input, init)));
  await chargeOnClosedRegister();
  await loseTheOpening();
  await vi.waitFor(() => expect(text()).toContain("Ya no vendes en Miraflores. Elige otra sucursal."));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(button("Cambiar")).toBeDefined();
  expect(branches.mock.calls.length).toBeGreaterThan(1);
  expect(lines()).toHaveLength(1);
});

test("only a lost or refused re-read of the options is answered without them", async () => {
  const run = (path: string, cause: unknown) => clientLoader({ request: new Request(`http://test${path}`), serverLoader: async () => { throw cause; } } as never);
  const without = { voucherOptions: null };
  await expect(run("/es-PE/in-store-sale?options=1", new TypeError("Failed to fetch"))).resolves.toMatchObject(without);
  await expect(run("/es-PE/in-store-sale?options=1", new Response("", { status: 502 }))).resolves.toMatchObject(without);
  await expect(run("/es-PE/in-store-sale?options=1", new Response(null, { status: 302 }))).resolves.toMatchObject(without);
  await expect(run("/es-PE/in-store-sale?options=1", new UNSAFE_ErrorResponseImpl(403, "Forbidden", { reason: "feature_off" }))).resolves.toMatchObject(without);
  await expect(run("/es-PE/in-store-sale?options=1", new Response("", { status: 404 }))).rejects.toMatchObject({ status: 404 });
  await expect(run("/es-PE/in-store-sale", new TypeError("Failed to fetch"))).rejects.toThrow("Failed to fetch");
});

test.each([
  ["an expired session", () => json({ code: "UNAUTHENTICATED", error: "x" }, 401), "Tu sesión venció."],
  ["a feature switched off", () => json({ code: "FEATURE_OFF", error: "x" }, 403), "Esta función no está activada en tu negocio."],
] as const)("a register that cannot be read again for %s is unavailable with its reason, never open or closed", async (_name, refused, said) => {
  await mount([closed, refused]);
  await chargeOnClosedRegister();
  await loseTheOpening();
  await vi.waitFor(() => expect(text()).toContain(said));
  expect(button("Cobrar S/")!.disabled).toBe(true);
  expect(button("Abrir caja")).toBeUndefined();
  expect(text()).not.toContain("ROOT_BOUNDARY");
  expect(lines()).toHaveLength(1);
});

test.each([
  ["closed", { kind: "closed" }, "Abrir caja"],
  ["unreadable", { kind: "unavailable" }, "No pudimos revisar la caja."],
] as const)("a register the loader found %s follows the next loader run while the sale has not read it", async (_name, first, said) => {
  const router = await mount([], [], [first]);
  await vi.waitFor(() => expect(text()).toContain(said));
  await act(async () => router.navigate("/es-PE/in-store-sale"));
  await vi.waitFor(() => expect(text()).toContain("Escanea un producto"));
});

