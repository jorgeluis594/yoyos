// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { StockAdjustmentRequest } from "@shared/contracts/stock";
import { StockAdjustmentForm } from "@core/src/features/products/presentation/stock-adjustment-form";
import type { AdjustmentRow } from "@core/src/features/products/presentation/stock-adjustment-model";
import type { SendOutcome } from "@core/src/features/products/presentation/stock-client";
import { StockVariantCombobox, type VariantSearchModel } from "@core/src/features/products/presentation/stock-variant-combobox";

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

async function open(initialRows: readonly AdjustmentRow[], send: (request: StockAdjustmentRequest, signal: AbortSignal) => Promise<SendOutcome>, doubtAfterMs = 15_000) {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
  const router = createMemoryRouter([
    { path: `${base}/new`, element: <StockAdjustmentForm base={base} initialRows={initialRows} send={send} doubtAfterMs={doubtAfterMs} /> },
    { path: base, element: <Where /> },
    { path: "/es-PE/products", element: <Where /> },
  ], { initialEntries: [`${base}/new`] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  return router;
}
const text = () => document.body.textContent ?? "";
const button = (name: string) => [...document.querySelectorAll("button")].find((candidate) => candidate.textContent === name || candidate.getAttribute("aria-label") === name)!;
const input = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
const click = async (name: string) => { await act(async () => { button(name).click(); }); };
async function type(element: HTMLInputElement, value: string) {
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
}
const pending = () => { let resolve!: (outcome: SendOutcome) => void; const promise = new Promise<SendOutcome>((done) => { resolve = done; }); return { promise, resolve }; };
const saved = (count: number): SendOutcome => ({ kind: "saved", response: { id: "x", movements: Array.from({ length: count }, (_, index) => ({ variantId: `v${index}`, quantity: 1, resultingStock: 1 })) } });

test("the adjustment form shows «8 → 20» when typing 12 on stock 8", async () => {
  await open([medium, large], async () => saved(2));
  await type(input("Cantidad para M / Azul"), "12");
  await type(input("Cantidad para L / Azul"), "6");
  expect(text()).toContain("8 → 20");
  expect(text()).toContain("3 → 9");
  expect(text()).toContain("Stock actual 8");
  await click("Sumar 1 a M / Azul");
  expect(text()).toContain("8 → 21");
});

test("Guardar ajuste stays disabled until a row is added", async () => {
  await open([], async () => saved(0));
  expect(button("Guardar ajuste").hasAttribute("disabled")).toBe(true);
  expect(text()).toContain("Agrega al menos una variante");
});

test("saving sends the typed quantities and returns to the history", async () => {
  const sent: StockAdjustmentRequest[] = [];
  const router = await open([medium, large], async (request) => { sent.push(request); return saved(2); });
  await type(input("Cantidad para M / Azul"), "12");
  await type(input("Cantidad para L / Azul"), "6");
  await click("Guardar ajuste");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ lines: [{ variantId: "v1", quantity: 12 }, { variantId: "v2", quantity: 6 }], note: null });
  expect(router.state.location.pathname).toBe(base);
  expect(router.state.location.state).toEqual({ stockToast: { kind: "saved", count: 2 } });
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
  await open([medium, large], async () => ({ kind: "rejected", error: { code: "INSUFFICIENT_STOCK", error: "x", lines: [{ variantId: "v1", reason: "INSUFFICIENT_STOCK", available: 3 }] } }));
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
  const router = await open([medium], async () => saved(1));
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
  await open([medium], async () => ({ kind: "in_doubt" }));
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
  const answers: SendOutcome[] = [{ kind: "in_doubt" }, saved(1)];
  await open([medium], async (request) => { sent.push(structuredClone(request)); return answers.shift()!; });
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);
});

test("a 409 on Reintentar shows «Este ajuste ya estaba guardado.» and opens the history without filters", async () => {
  const answers: SendOutcome[] = [{ kind: "in_doubt" }, { kind: "already_recorded" }];
  const router = await open([medium], async () => answers.shift()!);
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(router.state.location.pathname).toBe(base);
  expect(router.state.location.search).toBe("");
  expect(router.state.location.state).toEqual({ stockToast: { kind: "already_recorded" } });
});

test("a retry the server rejects unlocks the form with the rows marked and everything typed", async () => {
  const answers: SendOutcome[] = [{ kind: "in_doubt" }, { kind: "rejected", error: { code: "INSUFFICIENT_STOCK", error: "x", lines: [{ variantId: "v1", reason: "INSUFFICIENT_STOCK", available: 1 }] } }];
  await open([medium], async () => answers.shift()!);
  await type(input("Cantidad para M / Azul"), "-4");
  await click("Guardar ajuste");
  await click("Reintentar");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
  expect(input("Cantidad para M / Azul").value).toBe("-4");
  expect(text()).toContain("Quedan 1");
  expect(button("Guardar ajuste")).toBeDefined();
});

test("a late response of an earlier attempt does not change the form", async () => {
  vi.useFakeTimers();
  const first = pending();
  const second = pending();
  const answers = [first, second];
  const router = await open([medium], () => answers.shift()!.promise, 1000);
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(text()).toContain("No sabemos si el ajuste se guardó.");
  await click("Reintentar");
  // The first attempt answers only now, while the second is the visible one.
  await act(async () => { first.resolve(saved(1)); });
  expect(router.state.location.pathname).toBe(`${base}/new`);
  expect(button("Guardar ajuste")).toBeUndefined();
  await act(async () => { second.resolve({ kind: "already_recorded" }); });
  expect(router.state.location.pathname).toBe(base);
});

test("offline before sending keeps the form editable and resends what is on screen", async () => {
  const sent: StockAdjustmentRequest[] = [];
  const answers: SendOutcome[] = [{ kind: "not_sent" }, saved(1)];
  await open([medium], async (request) => { sent.push(structuredClone(request)); return answers.shift()!; });
  await type(input("Cantidad para M / Azul"), "4");
  await click("Guardar ajuste");
  expect(text()).toContain("No se pudo guardar. Revisa tu conexión e inténtalo otra vez.");
  expect(input("Cantidad para M / Azul").readOnly).toBe(false);
  await type(input("Cantidad para M / Azul"), "7");
  await click("Guardar ajuste");
  expect(sent.map((request) => request.lines[0]!.quantity)).toEqual([4, 7]);
  expect(sent[1]!.id).toBe(sent[0]!.id);
});

function Combo({ pickedIds }: Readonly<{ pickedIds: ReadonlySet<string> }>) {
  const product = { id: "p1", name: "Polo básico", hidden: false, hasOptions: true, variants: [
    { id: "v1", optionValues: ["M", "Azul"], sku: null, stock: 8, status: "active" }, { id: "v2", optionValues: ["L", "Azul"], sku: null, stock: 3, status: "inactive" }] };
  const model: VariantSearchModel = { text: "polo", view: { kind: "results", entries: product.variants.map((variant) => ({ product, variant })) }, setText: () => undefined, retry: () => undefined, clear: () => undefined };
  return <StockVariantCombobox id="add" label="Agregar variante" mode="adjust" pickedIds={pickedIds} model={model} onPick={() => undefined} />;
}

test("the variant combobox marks variants already in the adjustment", async () => {
  const i18n = createInstance();
  await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><Combo pickedIds={new Set(["v1"])} /></I18nextProvider>); });
  await type(document.querySelector<HTMLInputElement>("#add")!, "pol");
  const options = [...document.querySelectorAll<HTMLElement>("[role=option]")];
  expect(options.map((option) => option.textContent)).toEqual(["Polo básicoM / Azul· 8 en stock· Ya está en el ajuste", "Polo básicoL / Azul· 3 en stock(Desactivada)"]);
  expect(options[0]!.getAttribute("aria-disabled")).toBe("true");
  expect(options[1]!.getAttribute("aria-disabled")).not.toBe("true");
});
