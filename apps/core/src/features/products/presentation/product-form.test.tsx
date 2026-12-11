// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { createDraft, draftFromProduct } from "@shared/product-variants";
import { visibilityToSave } from "@shared/product-visibility";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { saveFeedback } from "@core/src/features/products/presentation/messages";
import { ProductForm, type ProductFormProps, type ProductFormSubmission } from "@core/src/features/products/presentation/product-form";
import { blusa, click as clickOn, find, mountForm, photoId, unmount, type Mounted } from "@core/src/features/products/presentation/variant-photos-test-kit";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const color = id(1), negro = id(2), azul = id(3);
const rojo = id(4);
const threeColors = (): ProductDetailResponse["product"] => {
  const base = product(false);
  return { ...base, options: [{ id: color, name: "Color", values: [{ id: negro, name: "Negro" }, { id: azul, name: "Azul" }, { id: rojo, name: "Rojo" }] }],
    variants: [negro, azul, rojo].map((value, index) => ({ ...base.variants[0], id: id(80 + index), qrCode: id(90 + index), combination: [{ optionId: color, valueId: value }] })) };
};
const product = (blocked: boolean): ProductDetailResponse["product"] => ({
  id: id(50), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
  options: [{ id: color, name: "Color", values: [{ id: negro, name: "Negro" }, { id: azul, name: "Azul" }] }],
  variants: [negro, azul].map((value, index) => ({
    id: id(60 + index), combination: [{ optionId: color, valueId: value }], sku: null, salePrice: money(10), purchasePrice: null, volumePrices: [], qrCode: id(70 + index), status: "active",
    stock: blocked && value === azul ? 3 : 0, hasOrders: false, photoId: null,
  })),
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

function mount(props: Partial<ProductFormProps> = {}) {
  const router = createMemoryRouter([
    { path: "/products/new", element: <><ProductForm currency="PEN" cancelTo="/products" pending={false} onSave={() => undefined} {...props} /><Link to="/products">Salir</Link></> },
    { path: "/products", element: <p>Lista</p> },
  ], { initialEntries: ["/products/new"] });
  act(() => root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  return router;
}
const byLabel = (label: string) => container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`) ?? [...container.querySelectorAll<HTMLInputElement>("input")].find((input) => container.querySelector(`label[for="${input.id}"]`)?.textContent?.startsWith(label))!;
const button = (name: string | RegExp, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find((candidate) => name instanceof RegExp ? name.test(candidate.textContent ?? "") || name.test(candidate.getAttribute("aria-label") ?? "") : candidate.textContent?.trim() === name || candidate.getAttribute("aria-label") === name)!;
const click = (element: Element) => act(() => (element as HTMLElement).click());
function type(input: HTMLInputElement, value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const press = (element: Element, key: string) => act(() => { element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });

test("the arrows on a value handle move it one place and announce the new position", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  type(byLabel("Agregar otro valor"), "M");
  press(button("Mover «S», posición 1 de 2"), "ArrowDown");
  expect([...container.querySelectorAll<HTMLInputElement>("fieldset input")].map((input) => input.value)).toEqual(["M", "S", ""]);
  expect(container.querySelector("[aria-live=polite]")?.textContent).toBe("«S» está en la posición 2 de 2.");
  press(button("Mover «S», posición 2 de 2"), "ArrowDown");
  expect([...container.querySelectorAll<HTMLInputElement>("fieldset input")].map((input) => input.value)).toEqual(["M", "S", ""]);
});

test("removing a value of a saved product marks it with its variants and Deshacer brings it back", () => {
  mount({ draft: draftFromProduct(product(false)) });
  click(button("Editar Color"));
  click(button("Quitar «Azul»"));
  expect(container.textContent).toContain("Azul se eliminará al guardar con 1 variante y su QR");
  expect(container.textContent).toContain("Se eliminará");
  expect(container.textContent).toContain("1 de 100 variantes");
  click(button("Deshacer", container));
  expect(container.textContent).not.toContain("se eliminará al guardar");
  expect(container.textContent).toContain("2 de 100 variantes");
});

test("a value whose variants have stock is not marked and says why", () => {
  mount({ draft: draftFromProduct(product(true)) });
  click(button("Editar Color"));
  click(button("Quitar «Azul»"));
  expect(container.textContent).toContain("No se puede eliminar «Azul»: 1 variante tiene pedidos o stock. Desactívala desde su detalle.");
  expect(container.textContent).not.toContain("se eliminará al guardar");
});

test("leaving a form with changes asks first and Seguir editando keeps what was typed", async () => {
  const router = mount();
  expect(container.textContent).not.toContain("¿Descartar cambios?");
  type(byLabel("Nombre"), "Cuaderno");
  await act(async () => { await router.navigate("/products"); });
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  expect(document.body.textContent).toContain("Se perderán los cambios que no guardaste.");
  click(button("Seguir editando"));
  expect(router.state.location.pathname).toBe("/products/new");
  expect(byLabel("Nombre").value).toBe("Cuaderno");
  await act(async () => { await router.navigate("/products"); });
  click(button("Descartar"));
  expect(router.state.location.pathname).toBe("/products");
});

test("a stale save shows the reload notice and Recargar producto asks before discarding edits", () => {
  let reloaded = 0;
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: { changed: "Este producto cambió desde que lo abriste. Recarga el producto para ver los cambios." }, issues: [] }, onReload: () => { reloaded++; } });
  expect(container.textContent).toContain("Este producto cambió desde que lo abriste.");
  click(button("Recargar producto"));
  expect(reloaded).toBe(1);
  type(byLabel("Nombre"), "Otro");
  click(button("Recargar producto"));
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  expect(reloaded).toBe(1);
  click(button("Descartar"));
  expect(reloaded).toBe(2);
});

const valueInputs = () => [...container.querySelectorAll<HTMLInputElement>("fieldset input")].map((input) => input.value);

test("focus returns to a handle once per keyboard move, so typing elsewhere keeps its focus", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  const name = byLabel("Nombre de la opción");
  type(name, "Talla");
  type(byLabel("Agregar otro valor"), "S");
  type(byLabel("Agregar otro valor"), "M");
  press(button("Mover «S», posición 1 de 2"), "ArrowDown");
  act(() => name.focus());
  type(name, "Tallas");
  expect(document.activeElement).toBe(name);
});

test("a keyboard move counts only the values that are not marked for removal", () => {
  mount({ draft: draftFromProduct(threeColors()) });
  click(button("Editar Color"));
  click(button("Quitar «Negro»"));
  press(button("Mover «Azul», posición 1 de 2"), "ArrowDown");
  expect(valueInputs()).toEqual(["Rojo", "Azul", ""]);
});

test("the selection bar removes the selected combinations that are not saved yet and hides Quitar for saved ones", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  type(byLabel("Agregar otro valor"), "M");
  click(button("Listo"));
  click(button("S", container.querySelector("[role=group]")!));
  click(button("Quitar", container.querySelector("[role=toolbar]")!));
  expect(container.textContent).toContain("Se quitará");
  expect(container.textContent).toContain("1 de 100 variantes");
  expect(container.querySelector("[role=toolbar]")).toBeNull();
});

test("Deshacer on a combination marked «Se quitará» brings the row back, selectable and counted again", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  type(byLabel("Agregar otro valor"), "M");
  click(button("Listo"));
  click(button("S", container.querySelector("[role=group]")!));
  click(button("Quitar", container.querySelector("[role=toolbar]")!));
  const marked = container.querySelector("tr[data-removal]")!;
  expect(marked.textContent).toContain("Se quitará");
  expect(marked.querySelector<HTMLInputElement>("input[type=checkbox]")!.disabled).toBe(true);
  expect(container.textContent).toContain("1 de 100 variantes");

  click(button("Deshacer", marked));
  expect(container.querySelector("tr[data-removal]")).toBeNull();
  expect(container.textContent).not.toContain("Se quitará");
  expect(container.textContent).toContain("2 de 100 variantes");
  expect(container.querySelectorAll<HTMLInputElement>("tbody input[type=checkbox]:not(:disabled)")).toHaveLength(2);
});

test("a selection of saved variants has no Quitar and can edit stock", () => {
  mount({ draft: draftFromProduct(product(false)) });
  click(button("Negro", container.querySelector("[role=group]")!));
  const toolbar = container.querySelector("[role=toolbar]")!;
  expect(button("Quitar", toolbar)).toBeUndefined();
  expect(button("Editar stock", toolbar).disabled).toBe(false);
});

test("the consolidated variants table has its own heading section, apart from the options and holding the selection chips and the counter", () => {
  mount({ draft: draftFromProduct(product(false)) });
  const heading = [...container.querySelectorAll("h4")].find((candidate) => candidate.textContent === "Variantes del producto")!;
  const section = heading.closest("section")!;
  expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
  expect(section.textContent).toContain("2 de 100 variantes");
  expect(section.querySelector("table")).not.toBeNull();
  expect(section.querySelector('[role="group"][aria-label="Seleccionar:"]')).not.toBeNull();
  expect(section.textContent).not.toContain("Agregar otra opción");
  expect(section.closest("[data-slot='card']")?.querySelector("[data-slot='card']")).toBeNull();
});

const hideSwitch = () => container.querySelector<HTMLButtonElement>('button[role="switch"]')!;
const lastSave = (saves: ProductFormSubmission[]) => saves[saves.length - 1];
const submitForm = () => click(button("Guardar producto")!);

test("the product form saves the hidden switch and omits it when toggled back", () => {
  const saves: ProductFormSubmission[] = [];
  mount({ hidden: false, onSave: (submission) => saves.push(submission) });
  type(byLabel("Nombre"), "Polo");
  type(byLabel("Precio de venta (PEN) *"), "10");
  click(hideSwitch());
  submitForm();
  expect(lastSave(saves)).toMatchObject({ hidden: true });
  expect(visibilityToSave(false, lastSave(saves).hidden)).toEqual({ kind: "set", hidden: true });
  click(hideSwitch());
  submitForm();
  expect(lastSave(saves).hidden).toBe(false);
  expect(visibilityToSave(false, lastSave(saves).hidden)).toEqual({ kind: "unchanged" });
});

test("a changed switch triggers the discard guard and the leave warning", async () => {
  const router = mount({ hidden: false });
  click(hideSwitch());
  await act(async () => { await router.navigate("/products"); });
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  click(button("Seguir editando"));
  const warning = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(warning);
  expect(warning.defaultPrevented).toBe(true);
  click(hideSwitch());
  const clean = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(clean);
  expect(clean.defaultPrevented).toBe(false);
});

test("Descartar restores the stored visibility", () => {
  let reloads = 0;
  const router = createMemoryRouter([{ path: "/", element: <Reloadable /> }]);
  function Reloadable() {
    const [version, setVersion] = useState(0);
    return <ProductForm key={version} currency="PEN" cancelTo="/products" pending={false} onSave={() => undefined} hidden={false} draft={draftFromProduct(product(false))}
      onReload={() => { reloads++; setVersion((current) => current + 1); }} feedback={{ errors: { changed: "Cambió." }, issues: [] }} />;
  }
  act(() => root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  click(hideSwitch());
  expect(hideSwitch().getAttribute("aria-checked")).toBe("true");
  click(button("Recargar producto"));
  click(button("Descartar"));
  expect(reloads).toBe(1);
  expect(hideSwitch().getAttribute("aria-checked")).toBe("false");
});

test("the label toggles the switch and no hint text is shown", () => {
  mount({ hidden: false });
  const label = container.querySelector<HTMLLabelElement>(`label[for="${hideSwitch().id}"]`)!;
  expect(label.textContent).toBe("Ocultar producto");
  click(label);
  expect(hideSwitch().getAttribute("aria-checked")).toBe("true");
  expect(hideSwitch().hasAttribute("aria-describedby")).toBe(false);
  expect(container.textContent).not.toContain("Si lo ocultas");
});

test("the switch is disabled while saving", () => {
  mount({ hidden: true, pending: true });
  expect(hideSwitch().disabled).toBe(true);
  expect(hideSwitch().getAttribute("aria-checked")).toBe("true");
});

const pressEnter = (element: Element) => {
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  act(() => { element.dispatchEvent(event); });
  return event;
};
const saveButton = () => button("Guardar producto")!;

test("Enter in a value field only adds the value: it is prevented and never saves the product", () => {
  const saves: ProductFormSubmission[] = [];
  mount({ onSave: (submission) => saves.push(submission) });
  type(byLabel("Nombre"), "Polo");
  type(byLabel("Precio de venta (PEN) *"), "10");
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  const first = container.querySelector<HTMLInputElement>("fieldset input")!;
  expect(pressEnter(first).defaultPrevented).toBe(true);
  expect(pressEnter(byLabel("Agregar otro valor")).defaultPrevented).toBe(true);
  expect(pressEnter(byLabel("Nombre de la opción")).defaultPrevented).toBe(true);
  expect(saves).toHaveLength(0);
  expect(valueInputs()).toEqual(["S", ""]);
});

test("Guardar is disabled while an option is being edited and the reason is visible until Listo", () => {
  mount();
  type(byLabel("Nombre"), "Polo");
  type(byLabel("Precio de venta (PEN) *"), "10");
  expect(saveButton().disabled).toBe(false);
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  expect(saveButton().disabled).toBe(true);
  expect(saveButton().getAttribute("aria-describedby")).toBe("save-blocked");
  expect(container.querySelector("#save-blocked")?.textContent).toBe("Pulsa «Listo» para aplicar la opción o «Eliminar» para descartarla antes de guardar el producto.");
  click(button("Listo"));
  expect(saveButton().disabled).toBe(false);
  expect(container.querySelector("#save-blocked")).toBeNull();
});

test("a new option opens without errors; they appear on leaving the name or on the first Listo", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  expect(container.textContent).not.toContain("Escribe el nombre de la opción.");
  expect(container.textContent).not.toContain("Agrega al menos un valor.");
  expect(button("Listo").disabled).toBe(false);
  click(button("Listo"));
  expect(container.textContent).toContain("Escribe el nombre de la opción.");
  expect(container.textContent).toContain("Agrega al menos un valor.");
});

test("leaving the empty option name shows its error without pressing Listo", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  const name = byLabel("Nombre de la opción");
  act(() => name.focus());
  expect(container.textContent).not.toContain("Escribe el nombre de la opción.");
  act(() => { name.blur(); name.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
  expect(container.textContent).toContain("Escribe el nombre de la opción.");
  expect(container.textContent).not.toContain("Agrega al menos un valor.");
});

const variantIssue = (variantId: string, field: string, reason: string, message: string) => ({ scope: "variant" as const, variantId, field, reason, message });
const cellOf = (input: HTMLInputElement) => input.closest("td")!;

test("a rejected stock marks the stock field of that variant, never its price, and the message sits in the stock cell", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(60), "stock", "INVALID_STOCK", "Stock no válido")] } });
  const stock = byLabel("Stock de Negro");
  expect(stock.getAttribute("aria-invalid")).toBe("true");
  expect(byLabel("Precio de venta de Negro").getAttribute("aria-invalid")).toBeNull();
  expect(cellOf(stock).textContent).toContain("Stock no válido");
  expect(cellOf(byLabel("Precio de venta de Negro")).textContent).not.toContain("Stock no válido");
  expect(byLabel("Stock de Azul").getAttribute("aria-invalid")).toBeNull();
});

test("a rejected price marks the price field and its message sits in the price cell", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(61), "salePrice", "INVALID_PRICE", "Precio no válido")] } });
  expect(byLabel("Precio de venta de Azul").getAttribute("aria-invalid")).toBe("true");
  expect(byLabel("Stock de Azul").getAttribute("aria-invalid")).toBeNull();
  expect(cellOf(byLabel("Precio de venta de Azul")).textContent).toContain("Precio no válido");
});

test("a row error moves focus to the failing field, so the general notice leads to the row", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(61), "stock", "INVALID_STOCK", "Stock no válido")] } });
  expect(container.textContent).toContain("Revisa 1 variante marcada.");
  expect(document.activeElement).toBe(byLabel("Stock de Azul"));
});

test("Stock total adds only valid stocks: an invalid one hides the figure until it is fixed", () => {
  mount({ draft: draftFromProduct(product(true)) });
  const total = () => container.querySelector("tfoot")!.textContent;
  expect(total()).toContain("3");
  type(byLabel("Stock de Negro"), "-3");
  expect(total()).not.toContain("0");
  expect(total()).toContain("—");
  expect((container.querySelector("input[aria-readonly=true]") as HTMLInputElement).value).toBe("—");
  type(byLabel("Stock de Negro"), "2.5");
  expect(total()).toContain("—");
  type(byLabel("Stock de Negro"), "4");
  expect(total()).toContain("7");
  expect(total()).not.toContain("—");
});

test("the stock field lives with the prices in the product data, not under the photos", () => {
  mount();
  const stock = byLabel("Stock inicial");
  expect(stock.closest("section")?.getAttribute("aria-labelledby")).toBe("product-data-heading");
  expect(container.querySelector("aside")?.contains(stock)).toBe(false);
});

test("the stock total of a product with options also lives in the product data", () => {
  mount({ draft: draftFromProduct(product(false)) });
  const total = container.querySelector<HTMLInputElement>("input[aria-readonly=true]")!;
  expect(total.closest("section")?.getAttribute("aria-labelledby")).toBe("product-data-heading");
});

test("editing a saved option keeps the Listo-only reason under the disabled Guardar", () => {
  mount({ draft: draftFromProduct(product(false)) });
  click(button("Editar Color"));
  expect(saveButton().disabled).toBe(true);
  expect(container.querySelector("#save-blocked")?.textContent).toBe("Pulsa «Listo» en la opción para aplicar tus cambios antes de guardar el producto.");
});

const noOptions = (tiers: ProductDetailResponse["product"]["variants"][number]["volumePrices"] = []): ProductDetailResponse["product"] => ({
  ...product(false), options: [], variants: [{ ...product(false).variants[0], combination: [], salePrice: money(10), volumePrices: tiers }],
});
const volumeLink = () => container.querySelector<HTMLButtonElement>("button[data-volume-prices-link]");
const panelInput = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const plain = (text: string | null | undefined) => (text ?? "").replace(/\u00a0/g, " ");
const submit = () => act(() => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });

test("only the grey link appears under Precio de venta, and a product with options shows none", () => {
  mount();
  const salePrice = byLabel("Precio de venta");
  expect(volumeLink()?.textContent).toBe("+ Precios por volumen");
  expect(salePrice.closest("[data-slot=field]")?.contains(volumeLink())).toBe(true);
  expect(container.textContent?.match(/volumen/gi)).toHaveLength(1);
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  click(button("Listo"));
  expect(volumeLink()).toBeNull();
});

test("the panel compares with the sale price as typed and Listo puts the count on the link", async () => {
  mount();
  type(byLabel("Precio de venta"), "10");
  click(volumeLink()!);
  await settle();
  expect(plain(document.body.textContent)).toContain("Precio de venta: S/ 10.00 por unidad");
  type(panelInput("Desde, tramo 1"), "10");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Listo", document.querySelector("[role=dialog]")!));
  await settle();
  expect(volumeLink()?.textContent).toBe("Precios por volumen · 1 tramo");
});

test("saving with a sale price below a tier sends nothing and marks the price and the link, even for a new product without options", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  type(byLabel("Nombre"), "Polo");
  click(volumeLink()!);
  await settle();
  expect(document.body.textContent).toContain("Escribe el precio de venta para compararlos.");
  type(panelInput("Desde, tramo 1"), "10");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Listo", document.querySelector("[role=dialog]")!));
  await settle();
  type(byLabel("Precio de venta"), "7");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(plain(container.textContent)).toContain("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).");
  expect(byLabel("Precio de venta").getAttribute("aria-invalid")).toBe("true");
  expect(volumeLink()?.textContent).toBe("Precios por volumen · revisa 1 tramo");
  expect(container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  type(byLabel("Precio de venta"), "9");
  expect(volumeLink()?.textContent).toBe("Precios por volumen · 1 tramo");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0].draft.base.volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
});

test("an empty sale price is left to the required-price check, not reported as a tier conflict", async () => {
  const onSave = vi.fn();
  mount({ onSave, draft: createDraft({ sku: null, salePrice: 0, purchasePrice: null, stock: 0, volumePrices: [{ minQuantity: 10, unitPrice: 8 }] }) });
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain("revisa");
});

test("a saved product without options sends the changed tiers in its single row", async () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(noOptions([{ minQuantity: 10, unitPrice: money(8) }])), values: { name: "Polo", description: "", sku: "", salePrice: "10", purchasePrice: "", initialStock: "0" }, onSave });
  expect(volumeLink()?.textContent).toBe("Precios por volumen · 1 tramo");
  click(volumeLink()!);
  await settle();
  type(panelInput("Desde, tramo 1"), "20");
  click(button("Listo", document.querySelector("[role=dialog]")!));
  await settle();
  submit();
  expect(onSave.mock.calls[0][0].draft.rows[0].volumePrices).toEqual([{ minQuantity: 20, unitPrice: 8 }]);
});

test("core's refusal of the sale price names the stored tier and marks the link", () => {
  const feedback = { errors: { salePrice: "Debe ser mayor que el precio desde 10 unidades (8.00)." }, issues: [
    { scope: "newVariant" as const, field: "salePrice", reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE", message: "x", index: 0, minQuantity: 10, minimum: 8 },
  ] };
  mount({ feedback });
  expect(plain(container.textContent)).toContain("Debe ser mayor que el precio desde 10 unidades (S/ 8.00).");
  expect(volumeLink()?.textContent).toBe("Precios por volumen · revisa 1 tramo");
});

// Variants table marks and the «Nueva» dialog's volume prices view.
const withTier = (): ProductDetailResponse["product"] => {
  const base = product(false);
  return { ...base, variants: base.variants.map((variant, index) => index === 1 ? { ...variant, volumePrices: [{ minQuantity: 10, unitPrice: money(8) }] } : variant) };
};
const tableText = "Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.";

test("a bulk price below a variant's first tier marks its cell and Guardar cambios sends nothing", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(byLabel("Precio de venta de Negro"), "7");
  type(byLabel("Precio de venta de Azul"), "7");
  type(byLabel("Nombre"), "Polo nuevo");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  const price = byLabel("Precio de venta de Azul");
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(plain(cellOf(price).textContent)).toContain(tableText);
  expect(byLabel("Precio de venta de Negro").getAttribute("aria-invalid")).toBeNull();
  expect(container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  expect(document.activeElement).toBe(price);
  expect(price.getAttribute("aria-describedby")).toBeTruthy();
});

test("closing the bulk Editar precio dialog with a price not above a first tier marks its cell right away", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  click(byLabel("Seleccionar Negro"));
  click(byLabel("Seleccionar Azul"));
  click(button("Editar precio"));
  type(document.querySelector<HTMLInputElement>("#bulk-value")!, "7");
  click(button(/Aplicar a 2 variantes/));
  const price = byLabel("Precio de venta de Azul");
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(plain(cellOf(price).textContent)).toContain(tableText);
  expect(byLabel("Precio de venta de Negro").getAttribute("aria-invalid")).toBeNull();
  expect(container.textContent).not.toContain("No se guardó");
  type(byLabel("Precio de venta de Azul"), "10");
  expect(byLabel("Precio de venta de Azul").getAttribute("aria-invalid")).toBeNull();
});

test("typing the price back clears the mark and saves the rest, nothing typed lost", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(byLabel("Precio de venta de Negro"), "7");
  type(byLabel("Precio de venta de Azul"), "7");
  submit();
  type(byLabel("Precio de venta de Azul"), "10");
  expect(byLabel("Precio de venta de Azul").getAttribute("aria-invalid")).toBeNull();
  expect(container.textContent).not.toContain("No se guardó");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  const rows = onSave.mock.calls[0][0].draft.rows;
  expect(rows.map((row: { salePrice: number }) => row.salePrice)).toEqual([7, 10]);
});

test("a price equal to the first tier is marked and a price above it is not", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(byLabel("Precio de venta de Azul"), "8");
  submit();
  expect(byLabel("Precio de venta de Azul").getAttribute("aria-invalid")).toBe("true");
  type(byLabel("Precio de venta de Azul"), "8.01");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("core's refusal of a table price marks the same cell with the same text", () => {
  const refused = { code: "VALIDATION_ERROR" as const, message: "Invalid", issues: [{ scope: "variant" as const, variantId: id(61), field: "salePrice" as const, reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" as const, minimum: 8, minQuantity: 10, message: "x" }] as const };
  const feedback = saveFeedback(refused, "es", "PEN");
  mount({ draft: draftFromProduct(withTier()), feedback });
  const price = byLabel("Precio de venta de Azul");
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(plain(cellOf(price).textContent)).toContain(tableText);
});

function openNewRow() {
  mount();
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  click(button("Listo"));
  click(button(/Editar S/, container));
  return () => document.querySelector<HTMLElement>("[role=dialog]")!;
}
const dialogLink = () => document.querySelector<HTMLButtonElement>("[role=dialog] button[data-volume-prices-link]");
const escape = () => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

test("the «Nueva» dialog switches to the volume prices view with Confirmar and Volver", async () => {
  const dialog = openNewRow();
  expect(dialogLink()?.textContent).toBe("+ Precios por volumen");
  type(document.getElementById("row-salePrice") as HTMLInputElement, "10");
  click(dialogLink()!);
  await settle();
  expect(dialog().textContent).toContain("Precios por volumen · S");
  expect(button("Confirmar", dialog())).toBeTruthy();
  expect(button("Volver", dialog())).toBeTruthy();
  expect(button("Listo", dialog())).toBeUndefined();
  expect(plain(dialog().textContent)).toContain("Precio de venta: S/ 10.00 por unidad");
  type(panelInput("Desde, tramo 1"), "10");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Confirmar", dialog()));
  await settle();
  expect(dialogLink()?.textContent).toBe("Precios por volumen · 1 tramo");
  expect(document.activeElement).toBe(dialogLink());
  expect(button("Listo", dialog())).toBeTruthy();
  click(button("Listo", dialog()));
  await settle();
});


test("Confirmar keeps the view open on an invalid row and Volver returns without applying", async () => {
  const dialog = openNewRow();
  click(dialogLink()!);
  await settle();
  type(panelInput("Desde, tramo 1"), "1");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Confirmar", dialog()));
  await settle();
  expect(dialog().textContent).toContain("Desde 2 unidades");
  click(button("Volver", dialog()));
  await settle();
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  click(button("Descartar", document.body));
  await settle();
  expect(dialogLink()?.textContent).toBe("+ Precios por volumen");
  expect(document.activeElement).toBe(dialogLink());
});

test("Esc in the volume prices view acts as Volver and asks to discard typed rows; Esc in the variant view cancels the dialog", async () => {
  const dialog = openNewRow();
  click(dialogLink()!);
  await settle();
  type(panelInput("Desde, tramo 1"), "10");
  escape();
  await settle();
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  click(button("Seguir editando", document.body));
  await settle();
  expect(panelInput("Desde, tramo 1").value).toBe("10");
  click(button("Volver", dialog()));
  await settle();
  click(button("Descartar", document.body));
  await settle();
  expect(dialogLink()).not.toBeNull();
  escape();
  await settle();
  expect(document.querySelector("[role=dialog]")).toBeNull();
});

test("Esc in the volume prices view without changes returns to the variant view", async () => {
  openNewRow();
  click(dialogLink()!);
  await settle();
  escape();
  await settle();
  expect(dialogLink()).not.toBeNull();
  expect(document.activeElement).toBe(dialogLink());
});

test("tiers confirmed in the dialog travel with the row and Cancelar discards them", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  click(button("Listo"));
  type(byLabel("Nombre"), "Polo");
  click(button(/Editar S/, container));
  type(document.getElementById("row-salePrice") as HTMLInputElement, "10");
  click(dialogLink()!);
  await settle();
  type(panelInput("Desde, tramo 1"), "10");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Confirmar", document.querySelector("[role=dialog]")!));
  await settle();
  click(button("Listo", document.querySelector("[role=dialog]")!));
  await settle();
  submit();
  expect(onSave.mock.calls[0][0].draft.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
});

test.each(["", "0"])("a table price cleared or typed as %j is core's invalid price, not a volume price conflict", (typed) => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(byLabel("Precio de venta de Azul"), typed);
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(plain(container.textContent)).not.toContain(tableText);
  expect(byLabel("Precio de venta de Azul").getAttribute("aria-invalid")).toBeNull();
  expect(container.textContent).not.toContain("No se guardó");
});

test("removing or adding a chip marks the form as changed and discarding restores the stored chips", async () => {
  const stored = [{ id: "c1", name: "Polos" }];
  const router = createMemoryRouter([
    { path: "/categories", loader: () => ({ categories: [{ id: "c1", name: "Polos", productCount: 1 }, { id: "c2", name: "Casacas", productCount: 0 }], failed: false }) },
    { path: "/", element: <Reloadable /> },
  ]);
  function Reloadable() {
    const [version, setVersion] = useState(0);
    return <ProductForm key={version} currency="PEN" cancelTo="/products" pending={false} onSave={() => undefined} categories={stored} categoriesHref="/categories?form=1"
      draft={draftFromProduct(product(false))} onReload={() => setVersion((current) => current + 1)} feedback={{ errors: { changed: "Cambió." }, issues: [] }} />;
  }
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  const chipNames = () => [...container.querySelectorAll("[data-testid=category-chip]")].map((chip) => chip.textContent);
  const prevented = () => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
  expect(chipNames()).toEqual(["Polos"]);
  expect(prevented()).toBe(false);
  click(button("Quitar Polos"));
  expect(chipNames()).toEqual([]);
  expect(prevented()).toBe(true);
  click(button("Recargar producto"));
  click(button("Descartar"));
  expect(chipNames()).toEqual(["Polos"]);
  expect(prevented()).toBe(false);
  await act(async () => { click(button("Agregar categoría")); });
  await vi.waitFor(() => expect([...container.querySelectorAll("[role=option]")].map((option) => option.textContent)).toContain("Casacas"));
  click([...container.querySelectorAll("[role=option]")].find((option) => option.textContent === "Casacas")!);
  expect(chipNames()).toEqual(["Polos", "Casacas"]);
  expect(prevented()).toBe(true);
  click(button("Recargar producto"));
  click(button("Descartar"));
  expect(chipNames()).toEqual(["Polos"]);
  expect(prevented()).toBe(false);
});

// Chosen photo per variant: pending edits of the form.

async function withVariantForm(product: ReturnType<typeof blusa>, props: Partial<ProductFormProps>, run: (mounted: Mounted) => Promise<void> | void) {
  const mounted = mountForm(props, product);
  try { await run(mounted); } finally { unmount(mounted); }
}
const chooseFor = (label: string, photoNumber: number | "none", total: number) => {
  clickOn(document.querySelector(`[aria-label="Seleccionar ${label}"]`)!);
  clickOn(find("Elegir foto"));
  clickOn(find(photoNumber === "none" ? "Sin foto" : `Foto ${photoNumber} de ${total}${photoNumber === 1 ? ", principal" : ""}`));
  clickOn(find("Aplicar", document.querySelector("[role=dialog]")!));
  clickOn(document.querySelector(`[aria-label="Seleccionar ${label}"]`)!);
};

test("asks to discard after a photo is applied to a variant", async () => {
  await withVariantForm(blusa(4), {}, async ({ router }) => {
    chooseFor("S / Rojo", 2, 4);
    await act(async () => { await router.navigate("/products"); });
    expect(document.body.textContent).toContain("¿Descartar cambios?");
  });
});

test("choosing a photo and then the original one again leaves without asking", async () => {
  await withVariantForm(blusa(4, { "S / Rojo": photoId(0) }), {}, async ({ router }) => {
    chooseFor("S / Rojo", 2, 4);
    chooseFor("S / Rojo", 1, 4);
    await act(async () => { await router.navigate("/products"); });
    expect(document.body.textContent).not.toContain("¿Descartar cambios?");
    expect(router.state.location.pathname).toBe("/products");
  });
});

test("marks the row with the reload message when the save rejects its chosen photo", async () => {
  const product = blusa(4, { "S / Rojo": photoId(1) });
  const variantId = product.variants.find((variant) => variant.photoId !== null)!.id;
  const feedback = saveFeedback({ code: "VALIDATION_ERROR", message: "x", issues: [{ scope: "variant", variantId, field: "photoId", reason: "PHOTO_NOT_FOUND", message: "gone" }] });
  let reloaded = 0;
  await withVariantForm(product, { feedback, onReload: () => { reloaded += 1; } }, ({ container }) => {
    const row = document.querySelector<HTMLElement>("tr[data-row-error]")!;
    expect(row.textContent).toContain("La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales.");
    expect(container.textContent).toContain("Revisa 1 variante marcada.");
    clickOn(find("Recargar producto", row));
    expect(reloaded).toBe(1);
  });
});
