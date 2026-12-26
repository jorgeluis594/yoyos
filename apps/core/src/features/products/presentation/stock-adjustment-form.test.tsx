// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { StockAdjustmentRequest } from "@shared/contracts/stock";
import { StockAdjustmentForm } from "@core/src/features/products/presentation/stock-adjustment-form";
import type { AdjustmentRow } from "@core/src/features/products/presentation/stock-adjustment-model";
import { StockVariantCombobox } from "@core/src/features/products/presentation/stock-variant-combobox";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const base = "/es-PE/products/stock-movements";
const row = (variantId: string, label: string[], stock: number): AdjustmentRow =>
  ({ variantId, productId: "p1", productName: "Polo básico", optionValues: label, hasOptions: true, stock, status: "active", hidden: false, quantity: "", touched: false });
const medium = row("v1", ["M", "Azul"], 8);
const large = row("v2", ["L", "Azul"], 3);

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

function Where() { const location = useLocation(); return <p data-testid="where">{location.pathname}{location.search}</p>; }

/** What core answers to each save; `lost` is a connection that drops. */
type Send = (request: StockAdjustmentRequest) => Response | Promise<Response>;
async function open(initialRows: readonly AdjustmentRow[], send: Send, places: Pick<ComponentProps<typeof StockAdjustmentForm>, "warehouses" | "initialWarehouseId"> = {}) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => send(JSON.parse(String(init.body)) as StockAdjustmentRequest)));
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
  const router = createMemoryRouter([
    { path: `${base}/new`, element: <StockAdjustmentForm base={base} initialRows={initialRows} {...places} /> },
    { path: base, element: <Where /> },
    { path: "/es-PE/products", element: <Where /> },
  ], { initialEntries: [`${base}/new`] });
  await renderWithQueries(root, <I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>);
  return router;
}
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name)!;
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
// The library tells the screen a save ended a few turns later.
const settle = () => act(async () => { for (let turn = 0; turn < 5; turn += 1) await Promise.resolve(); });
const click = async (name: string) => { await act(async () => { button(name).click(); }); await settle(); };
async function type(element: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
}
const pending = () => { let resolve!: (response: Response) => void; const promise = new Promise<Response>((done) => { resolve = done; }); return { promise, resolve }; };
const saved = (count: number) => Response.json({ id: crypto.randomUUID(), movements: Array.from({ length: count }, () => ({ variantId: crypto.randomUUID(), quantity: 1, resultingStock: 1 })) }, { status: 201 });
const lost = () => Promise.reject(new TypeError("Failed to fetch"));
const recorded = () => Response.json({ code: "ADJUSTMENT_ALREADY_RECORDED", error: "x" }, { status: 409 });
const short = (available: number) => Response.json({ code: "INSUFFICIENT_STOCK", error: "x", lines: [{ variantId: "v1", reason: "INSUFFICIENT_STOCK", available }] }, { status: 422 });
const answering = (...answers: (() => Response | Promise<Response>)[]) => () => answers.shift()!();

test("the adjustment form shows «8 → 20» when typing 12 on stock 8", async () => {
  await open([medium, large], () => saved(2));
  await type(input("Cantidad para M / Azul"), "12");
  await type(input("Cantidad para L / Azul"), "6");
  expect(text()).toContain("8 → 20");
  expect(text()).toContain("3 → 9");
  expect(text()).toContain("Stock actual 8");
  await click("Sumar 1 a M / Azul");
  expect(text()).toContain("8 → 21");
});

test("Guardar ajuste stays disabled until a row is added", async () => {
  await open([], () => saved(0));
  expect(button("Guardar ajuste").hasAttribute("disabled")).toBe(true);
  expect(text()).toContain("Agrega al menos una variante");
});

test("saving sends the typed quantities and returns to the history", async () => {
  const sent: StockAdjustmentRequest[] = [];
  const router = await open([medium, large], (request) => { sent.push(request); return saved(2); });
  await type(input("Cantidad para M / Azul"), "12");
  await type(input("Cantidad para L / Azul"), "6");
  await click("Guardar ajuste");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ lines: [{ variantId: "v1", quantity: 12 }, { variantId: "v2", quantity: 6 }], note: null });
  expect(router.state.location.pathname).toBe(base);
  expect(router.state.location.state).toEqual({ stockToast: { kind: "saved", count: 2 } });
});

test("a person with one warehouse is not asked for it, and the adjustment names it", async () => {
  const sent: StockAdjustmentRequest[] = [];
  await open([medium], (request) => { sent.push(request); return saved(1); }, { warehouses: [{ id: "w1", name: "Surco" }], initialWarehouseId: "w1" });
  expect(document.querySelector("#stock-warehouse")).toBeNull();
  await type(input("Cantidad para M / Azul"), "2");
  await click("Guardar ajuste");
  expect(sent[0]).toMatchObject({ warehouseId: "w1" });
});

test("a person with several warehouses chooses one before adding variants", async () => {
  await open([], () => saved(0), { warehouses: [{ id: "w1", name: "Surco" }, { id: "w2", name: "Principal" }] });
  expect(document.querySelector("#stock-warehouse")).not.toBeNull();
  expect(text()).toContain("Elige el almacén para agregar variantes.");
});

test("an invalid row is marked and nothing is sent", async () => {
  const send = vi.fn();
  await open([medium], send);
  await type(input("Cantidad para M / Azul"), "-9");
  expect(text()).toContain("Quedan 8. No puedes restar 9.");
  await click("Guardar ajuste");
  expect(send).not.toHaveBeenCalled();
  expect(text()).toContain("Revisa las filas marcadas.");
});

test("a rejected −5 on stock 3 marks the row «Quedan 3», keeps every value and names the variant in the toast", async () => {
  await open([medium, large], () => short(3));
  await type(input("Cantidad para M / Azul"), "-5");
  await type(input("Cantidad para L / Azul"), "2");
  await type(input("Cantidad para M / Azul"), "-5");
  await click("Guardar ajuste");
  expect(text()).toContain("Quedan 3");
  expect(text()).toContain("No se guardó el ajuste: «Polo básico · M / Azul» tiene 3 y no puedes restar 5.");
  expect(input("Cantidad para M / Azul").value).toBe("-5");
  expect(input("Cantidad para L / Azul").value).toBe("2");
  expect(button("Guardar ajuste").hasAttribute("disabled")).toBe(false);
});

test("leaving with rows asks «¿Descartar ajuste?»", async () => {
  const router = await open([medium], () => saved(1));
  await act(async () => { void router.navigate(base); });
  expect(text()).toContain("¿Descartar ajuste?");
  expect(text()).toContain("Se perderán las variantes y cantidades que agregaste.");
  await click("Seguir editando");
  expect(router.state.location.pathname).toBe(`${base}/new`);
  await act(async () => { void router.navigate(base); });
  await click("Descartar");
  expect(router.state.location.pathname).toBe(base);
});

test("leaving while the save is on its way warns «Puede que ya se haya guardado.» instead of losing the rows", async () => {
  const router = await open([medium], () => pending().promise);
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await act(async () => { void router.navigate(base); });
  expect(text()).toContain("¿Descartar ajuste?");
  expect(text()).toContain("Puede que ya se haya guardado. Revisa «Movimientos de stock» antes de registrarlo otra vez.");
  expect(text()).not.toContain("Se perderán");
  await click("Descartar");
  expect(router.state.location.pathname).toBe(base);
});

test("a lost response locks the form with the alert and Reintentar, which stays after the toast closes", async () => {
  await open([medium], lost);
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  expect(text()).toContain("No sabemos si el ajuste se guardó. Toca «Reintentar»: si ya se guardó, no se registra dos veces.");
  expect(button("Reintentar")).toBeDefined();
  expect(button("Guardar ajuste")).toBeUndefined();
  expect(input("Cantidad para M / Azul").readOnly).toBe(true);
  expect(button("Sumar 1 a M / Azul").hasAttribute("disabled")).toBe(true);
  expect(document.activeElement?.getAttribute("role")).toBe("status");
  await act(async () => { document.querySelector<HTMLButtonElement>("[data-slot=toast] button")?.click(); });
  expect(button("Reintentar")).toBeDefined();
});

test("Reintentar after in doubt resends the same id and body", async () => {
  const sent: StockAdjustmentRequest[] = [];
  const answer = answering(lost, () => saved(1));
  await open([medium], (request) => { sent.push(request); return answer(); });
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test("a 409 on Reintentar shows «Este ajuste ya estaba guardado.» and opens the history without filters", async () => {
  const router = await open([medium], answering(lost, recorded));
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(router.state.location.pathname).toBe(base);
  expect(router.state.location.search).toBe("");
  expect(router.state.location.state).toEqual({ stockToast: { kind: "already_recorded" } });
});

test("a retry the server rejects unlocks the form with the rows marked and everything typed", async () => {
  await open([medium], answering(lost, () => short(1)));
  await type(input("Cantidad para M / Azul"), "-4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
  expect(input("Cantidad para M / Azul").value).toBe("-4");
  expect(text()).toContain("Quedan 1");
  expect(button("Guardar ajuste")).toBeDefined();
});

test("a save without an answer in 15 seconds locks the form", async () => {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { const limit = new AbortController(); setTimeout(() => limit.abort(), ms); return limit.signal; });
  await open([medium], () => pending().promise);
  vi.mocked(fetch).mockImplementation((_url, init) => new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason))));
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await act(async () => { await vi.advanceTimersByTimeAsync(14_999); });
  expect(button("Guardar ajuste")).toBeUndefined();
  expect(text()).not.toContain("No sabemos si el ajuste se guardó.");
  await act(async () => { await vi.advanceTimersByTimeAsync(2); });
  expect(text()).toContain("No sabemos si el ajuste se guardó.");
  vi.restoreAllMocks();
});

test("going offline after sending, only a fetch that failed leaves the form editable", async () => {
  const offline = () => vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const send = async (answer: () => Response | Promise<Response>) => {
    await open([medium], () => { offline(); return answer(); });
    await type(input("Cantidad para M / Azul"), "4");
    await click("Guardar ajuste");
    await settle();
  };
  const again = () => { vi.restoreAllMocks(); act(() => root.unmount()); document.body.innerHTML = ""; container = document.body.appendChild(document.createElement("div")); root = createRoot(container); };

  await send(() => new Response(new ReadableStream({ start: (stream) => stream.error(new TypeError("network error")) }), { status: 201 }));
  expect(text()).toContain("No sabemos si el ajuste se guardó.");
  expect(input("Cantidad para M / Azul").readOnly).toBe(true);
  again();

  await send(() => Promise.reject(new DOMException("timed out", "TimeoutError")));
  expect(input("Cantidad para M / Azul").readOnly).toBe(true);
  again();

  await send(lost);
  expect(text()).not.toContain("No sabemos si el ajuste se guardó.");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
  vi.restoreAllMocks();
});

test("leaving the stock adjustment while it saves does not open the history or show its notice", async () => {
  const first = pending();
  const router = await open([medium], () => first.promise);
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await act(async () => { void router.navigate("/es-PE/products"); });
  await click("Descartar");
  await act(async () => { first.resolve(saved(1)); });
  await settle();
  expect(router.state.location.pathname).toBe("/es-PE/products");
  expect(router.state.location.state).toBeNull();
});

test("a save refused to the session says it was not saved, never in doubt", async () => {
  await open([medium], () => Response.json({ code: "UNAUTHENTICATED", error: "x" }, { status: 401 }));
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  expect(text()).not.toContain("No sabemos si el ajuste se guardó.");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
});

test("offline before sending keeps the form editable and resends what is on screen", async () => {
  const sent: StockAdjustmentRequest[] = [];
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await open([medium], (request) => { sent.push(request); return saved(1); });
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  expect(text()).toContain("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
  expect(sent).toHaveLength(0);
  online.mockRestore();
  await type(input("Cantidad para M / Azul"), "7");
  await click("Guardar ajuste");
  expect(sent.map((request) => request.lines[0]!.quantity)).toEqual([7]);
});

test("the variant combobox marks variants already in the adjustment", async () => {
  const product = { id: crypto.randomUUID(), name: "Polo básico", hidden: false, hasOptions: true, variants: [
    { id: crypto.randomUUID(), optionValues: ["M", "Azul"], sku: null, stock: 8, status: "active" }, { id: crypto.randomUUID(), optionValues: ["L", "Azul"], sku: null, stock: 3, status: "inactive" }] };
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ products: [product] })));
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
  await renderWithQueries(root, <I18nextProvider i18n={i18n}>
    <StockVariantCombobox id="add" label="Agregar variante" mode="adjust" pickedIds={new Set([product.variants[0]!.id])} onPick={() => undefined} />
  </I18nextProvider>);
  await type(document.querySelector<HTMLInputElement>("#add")!, "pol");
  await act(async () => { await vi.advanceTimersByTimeAsync(300); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
  expect(options.map((option) => option.textContent)).toEqual(["Polo básicoM / Azul· 8 en stock· Ya está en el ajuste", "Polo básicoL / Azul· 3 en stock(Desactivada)"]);
  expect(options[0]!.getAttribute("aria-disabled")).toBe("true");
  expect(options[1]!.getAttribute("aria-disabled")).not.toBe("true");
});
