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
import { WarehouseStockProvider } from "@core/src/features/products/presentation/warehouse-stock";
import { blusa, click as clickOn, find, mountForm, photoId, unmount, type Mounted } from "@core/src/features/products/presentation/variant-photos-test-kit";
import { withQueries } from "@core/tests/render-with-queries";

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
  act(() => root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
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
const rowButton = (label: string) => [...container.querySelectorAll<HTMLButtonElement>("li button[aria-label]")].find((candidate) => candidate.getAttribute("aria-label")!.startsWith(`Editar ${label},`))!;
const openRow = (label: string) => click(rowButton(label));
const descriptionOf = (field: HTMLElement) => (field.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent).join(" ");
const panelField = (key: string) => container.querySelector<HTMLInputElement>(`#panel-${key}`)!;
const fieldOf = (input: HTMLInputElement) => input.closest("[data-slot=field]")!;
const stockTotalText = () => [...container.querySelectorAll("div")].find((element) => element.firstElementChild?.textContent === "Stock total")?.lastElementChild?.textContent;
const blur = (input: HTMLInputElement) => act(() => { input.dispatchEvent(new FocusEvent("focusout", { bubbles: true })); });
function addTalla(values: readonly string[]) {
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  for (const value of values) type(byLabel("Agregar otro valor"), value);
  click(button("Listo"));
}

test("the arrows on a value handle move it one place and announce the new position", () => {
  mount();
  click(button("Agregar opciones como talla o color"));
  type(byLabel("Nombre de la opción"), "Talla");
  type(byLabel("Agregar otro valor"), "S");
  type(byLabel("Agregar otro valor"), "M");
  press(button("Mover «S», posición 1 de 2"), "ArrowDown");
  expect([...container.querySelectorAll<HTMLInputElement>("fieldset input")].map((input) => input.value)).toEqual(["M", "S", ""]);
  expect(container.querySelector("section[aria-labelledby=price-stock-heading] [aria-live=polite]")?.textContent).toBe("«S» está en la posición 2 de 2.");
  press(button("Mover «S», posición 2 de 2"), "ArrowDown");
  expect([...container.querySelectorAll<HTMLInputElement>("fieldset input")].map((input) => input.value)).toEqual(["M", "S", ""]);
});

test("removing a value of a saved product marks it with its variants and Deshacer brings it back", () => {
  mount({ draft: draftFromProduct(product(false)) });
  click(button("Editar Color"));
  click(button("Quitar «Azul»"));
  expect(container.textContent).toContain("Azul se eliminará al guardar con 1 variante y su QR");
  expect(container.textContent).toContain("Se eliminará");
  expect(container.textContent).toContain("Todas las variantes · 1");
  click(button("Deshacer", container));
  expect(container.textContent).not.toContain("se eliminará al guardar");
  expect(container.textContent).toContain("Todas las variantes · 2");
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

test("Quitar variante marks a new combination «Se quitará» and its Deshacer brings it back, selectable and counted again", () => {
  mount();
  addTalla(["S", "M"]);
  expect(container.textContent).toContain("Todas las variantes · 2");
  expect(container.textContent).not.toContain("Nueva");
  openRow("S");
  click(button("Quitar variante"));
  const marked = container.querySelector("li[data-removal]")!;
  expect(marked.textContent).toContain("Se quitará");
  expect(button("Seleccionar S", marked).disabled).toBe(true);
  expect(container.textContent).toContain("Todas las variantes · 1");
  click(button("Deshacer", marked));
  expect(container.querySelector("li[data-removal]")).toBeNull();
  expect(container.textContent).toContain("Todas las variantes · 2");
  expect(button("Seleccionar S").disabled).toBe(false);
});


test("ticked saved variants share the panel: no Quitar variante, stock editable and SKU one per variant", () => {
  mount({ draft: draftFromProduct(product(false)) });
  click(button("Seleccionar Negro"));
  click(button("Seleccionar Azul"));
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Todas las variantes");
  expect(button("Quitar variante")).toBeUndefined();
  expect(panelField("stock").disabled).toBe(false);
  expect(panelField("sku").disabled).toBe(true);
  expect(panelField("sku").placeholder).toBe("Uno por variante");
  click(button("Seleccionar Azul"));
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Negro");
});

test("the «Precio y stock» card holds the options, the variant list and the panel, without the old table", () => {
  mount({ draft: draftFromProduct(product(false)) });
  const section = container.querySelector("section[aria-labelledby=price-stock-heading]")!;
  expect(section.textContent).toContain("Precio y stock");
  expect(section.textContent).toContain("Agregar otra opción");
  expect(section.textContent).toContain("Todas las variantes · 2");
  expect(section.textContent).toContain("Lo que escribas aquí se aplica a las 2.");
  expect(section.textContent).not.toContain("de 100 variantes");
  expect(section.querySelector("table")).toBeNull();
  expect(container.textContent).not.toContain("Variantes del producto");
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
  act(() => root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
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

test("a rejected stock opens that variant and marks its stock field, never its price", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(60), "stock", "INVALID_STOCK", "Stock no válido")] } });
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Negro");
  expect(panelField("stock").getAttribute("aria-invalid")).toBe("true");
  expect(panelField("salePrice").getAttribute("aria-invalid")).toBeNull();
  expect(fieldOf(panelField("stock")).textContent).toContain("Stock no válido");
  expect(fieldOf(panelField("salePrice")).textContent).not.toContain("Stock no válido");
});

test("a rejected price opens that variant and marks its price field", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(61), "salePrice", "INVALID_PRICE", "Precio no válido")] } });
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Azul");
  expect(panelField("salePrice").getAttribute("aria-invalid")).toBe("true");
  expect(panelField("stock").getAttribute("aria-invalid")).toBeNull();
  expect(fieldOf(panelField("salePrice")).textContent).toContain("Precio no válido");
});

test("a duplicate SKU opens the variant, marks its SKU field with the text and focuses it", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(61), "sku", "DUPLICATE_SKU", "Este SKU ya está en uso.")] } });
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Azul");
  expect(panelField("sku").getAttribute("aria-invalid")).toBe("true");
  expect(fieldOf(panelField("sku")).textContent).toContain("Este SKU ya está en uso.");
  expect(document.activeElement).toBe(panelField("sku"));
});

test("a rejected purchase price marks its field in the panel", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(60), "purchasePrice", "INVALID_PRICE", "Precio de compra no válido")] } });
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Negro");
  expect(panelField("purchasePrice").getAttribute("aria-invalid")).toBe("true");
  expect(fieldOf(panelField("purchasePrice")).textContent).toContain("Precio de compra no válido");
  expect(document.activeElement).toBe(panelField("purchasePrice"));
});

test("a row error moves focus to the failing field, so the general notice leads to the row", () => {
  mount({ draft: draftFromProduct(product(false)), feedback: { errors: {}, issues: [variantIssue(id(61), "stock", "INVALID_STOCK", "Stock no válido")] } });
  expect(container.textContent).toContain("Revisa 1 variante marcada.");
  expect(document.activeElement).toBe(panelField("stock"));
});

test("Stock total sums the active variants; an invalid stock is not applied and says why on leaving the field", () => {
  mount({ draft: draftFromProduct(product(true)) });
  expect(stockTotalText()).toBe("3");
  openRow("Negro");
  type(panelField("stock"), "-3");
  expect(stockTotalText()).toBe("3");
  blur(panelField("stock"));
  expect(fieldOf(panelField("stock")).textContent).toContain("Escribe un stock entero de 0 o más.");
  type(panelField("stock"), "4");
  expect(stockTotalText()).toBe("7");
  expect(rowButton("Negro").getAttribute("aria-label")).toContain("4 en stock");
});

test("saving with an invalid stock typed in the open variant does not save and focuses the stock", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(product(true)), onSave });
  openRow("Azul");
  // A type=number input reports "" for a lone «-», then the whole text once it is a number.
  type(panelField("stock"), "");
  type(panelField("stock"), "-3");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(panelField("stock").getAttribute("aria-invalid")).toBe("true");
  expect(fieldOf(panelField("stock")).textContent).toContain("Escribe un stock entero de 0 o más.");
  expect(document.activeElement).toBe(panelField("stock"));
  expect(document.body.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  type(panelField("stock"), "3");
  expect(document.body.textContent).not.toContain("No se guardó");
  type(panelField("stock"), "4");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("clearing the sale price of the open variant and saving does not save", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(product(false)), onSave });
  openRow("Negro");
  type(panelField("salePrice"), "");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(fieldOf(panelField("salePrice")).textContent).toContain("Escribe un precio mayor que 0.");
  expect(document.activeElement).toBe(panelField("salePrice"));
});

test("an invalid value typed for all the variants does not save", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(product(false)), onSave });
  type(panelField("stock"), "-3");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(fieldOf(panelField("stock")).textContent).toContain("Escribe un stock entero de 0 o más.");
  expect(document.activeElement).toBe(panelField("stock"));
});

test("the stock field lives with the prices in «Precio y stock», not in the product data or under the photos", () => {
  mount();
  const stock = byLabel("Stock");
  expect(stock.closest("section")?.getAttribute("aria-labelledby")).toBe("price-stock-heading");
  expect(container.querySelector("aside")?.contains(stock)).toBe(false);
});

test("a product with options has no stock field of its own: Stock total closes the variant list", () => {
  mount({ draft: draftFromProduct(product(false)) });
  expect(container.querySelector("input[aria-readonly=true]")).toBeNull();
  expect(stockTotalText()).toBe("0");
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
  addTalla(["S", "M"]);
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

// Volume price marks in the variant panel.
const withTier = (): ProductDetailResponse["product"] => {
  const base = product(false);
  return { ...base, variants: base.variants.map((variant, index) => index === 1 ? { ...variant, volumePrices: [{ minQuantity: 10, unitPrice: money(8) }] } : variant) };
};
const rowText = "Debe ser mayor que el precio desde 10 unidades (S/ 8.00).";
const tableText = "Tiene un precio por volumen de S/ 8.00 desde 10 unidades. Cambia el precio y los precios por volumen juntos desde la variante.";

test("a price typed for all variants below one's first tier stops the save and opens that variant with its price marked", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(panelField("salePrice"), "7");
  type(byLabel("Nombre"), "Polo nuevo");
  submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Azul");
  const price = panelField("salePrice");
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(plain(fieldOf(price).textContent)).toContain(rowText);
  expect(container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  expect(document.activeElement).toBe(price);
  expect(price.getAttribute("aria-describedby")).toBeTruthy();
});

test("ticked variants show «Varios» with their values, and a typed price replaces them with Deshacer", () => {
  const base = product(false);
  mount({ draft: draftFromProduct({ ...base, variants: [base.variants[0], { ...base.variants[1], salePrice: money(12) }] }) });
  expect(panelField("salePrice").value).toBe("");
  expect(panelField("salePrice").placeholder).toBe("Varios");
  expect(plain(fieldOf(panelField("salePrice")).textContent)).toContain("S/ 10.00 en Negro · S/ 12.00 en Azul");
  type(panelField("salePrice"), "15");
  expect(plain(fieldOf(panelField("salePrice")).textContent)).toContain("Reemplaza S/ 10.00 en Negro y S/ 12.00 en Azul.");
  expect(plain(rowButton("Azul").getAttribute("aria-label"))).toContain("S/ 15.00, antes S/ 12.00");
  click(button("Deshacer", fieldOf(panelField("salePrice"))));
  expect(plain(rowButton("Azul").getAttribute("aria-label"))).toContain("S/ 12.00");
  expect(plain(rowButton("Negro").getAttribute("aria-label"))).toContain("S/ 10.00");
  expect(panelField("salePrice").placeholder).toBe("Varios");
});

test("typing the price back clears the mark and saves the rest, nothing typed lost", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  type(panelField("salePrice"), "7");
  submit();
  type(panelField("salePrice"), "10");
  expect(panelField("salePrice").getAttribute("aria-invalid")).toBeNull();
  expect(container.textContent).not.toContain("No se guardó");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  const rows = onSave.mock.calls[0][0].draft.rows;
  expect(rows.map((row: { salePrice: number }) => row.salePrice)).toEqual([7, 10]);
});

test("a price equal to the first tier is marked and a price above it is not", () => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  openRow("Azul");
  type(panelField("salePrice"), "8");
  submit();
  expect(panelField("salePrice").getAttribute("aria-invalid")).toBe("true");
  type(panelField("salePrice"), "8.01");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("core's refusal of a variant price opens that variant with the same text under its price", () => {
  const refused = { code: "VALIDATION_ERROR" as const, message: "Invalid", issues: [{ scope: "variant" as const, variantId: id(61), field: "salePrice" as const, reason: "SALE_PRICE_NOT_ABOVE_VOLUME_PRICE" as const, minimum: 8, minQuantity: 10, message: "x" }] as const };
  const feedback = saveFeedback(refused, "es", "PEN");
  mount({ draft: draftFromProduct(withTier()), feedback });
  expect(container.querySelector("h3[tabindex]")?.textContent).toBe("Azul");
  const price = panelField("salePrice");
  expect(price.getAttribute("aria-invalid")).toBe("true");
  expect(plain(fieldOf(price).textContent)).toContain(tableText);
});

test("an open new variant edits its volume prices in the side panel and they are created with it", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  addTalla(["S", "M"]);
  type(byLabel("Nombre"), "Polo");
  openRow("S");
  type(panelField("salePrice"), "10");
  click(volumeLink()!);
  await settle();
  type(panelInput("Desde, tramo 1"), "10");
  type(panelInput("Precio por unidad, tramo 1"), "8");
  click(button("Listo", document.querySelector("[role=dialog]")!));
  await settle();
  expect(volumeLink()?.textContent).toBe("Precios por volumen · 1 tramo");
  submit();
  expect(onSave.mock.calls[0][0].draft.rows[0].volumePrices).toEqual([{ minQuantity: 10, unitPrice: 8 }]);
  expect(onSave.mock.calls[0][0].draft.rows[1].volumePrices).toEqual([]);
});

test.each(["", "0"])("a variant price cleared or typed as %j is not applied, says so and stops the save, never as a volume price conflict", (typed) => {
  const onSave = vi.fn();
  mount({ draft: draftFromProduct(withTier()), onSave });
  openRow("Azul");
  type(panelField("salePrice"), typed);
  blur(panelField("salePrice"));
  expect(fieldOf(panelField("salePrice")).textContent).toContain("Escribe un precio mayor que 0.");
  expect(plain(container.textContent)).not.toContain(rowText);
  submit();
  expect(onSave).not.toHaveBeenCalled();
  type(panelField("salePrice"), "10");
  submit();
  expect(onSave).toHaveBeenCalledTimes(1);
  expect(onSave.mock.calls[0][0].draft.rows[1].salePrice).toBe(10);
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
  await act(async () => { root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)); });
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
  const row = () => [...document.querySelectorAll("li button[aria-label]")].find((candidate) => candidate.getAttribute("aria-label")!.startsWith(`Editar ${label},`))!;
  clickOn(row());
  clickOn(find(/^(Elegir|Cambiar) foto$/));
  clickOn(find(photoNumber === "none" ? "Sin foto" : `Foto ${photoNumber} de ${total}${photoNumber === 1 ? ", principal" : ""}`));
  clickOn(find("Aplicar", document.querySelector("[role=dialog]")!));
  clickOn(row());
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
    const row = document.querySelector<HTMLElement>("li[data-row-error]")!;
    expect(row.textContent).toContain("La foto elegida ya no está en el producto. Recarga el producto para ver sus fotos actuales.");
    expect(container.textContent).toContain("Revisa 1 variante marcada.");
    clickOn(find("Recargar producto", row));
    expect(reloaded).toBe(1);
  });
});

const principalId = id(1001);
const surcoId = id(1002);
/** A saved product of «Principal» (3 of each) and «Surco» (5 of each), opened on `initial`, and what the form sends. */
async function mountWarehouses({ initial = principalId, names = ["Principal", "Surco"], simple = false, failing = false }: { initial?: string | null; names?: readonly string[]; simple?: boolean; failing?: boolean } = {}) {
  const base = simple ? { ...product(false), options: [], variants: [{ ...product(false).variants[0]!, combination: [] }] } : product(false);
  const warehouses = names.map((name, index) => ({ id: id(1001 + index), name }));
  const held = [3, 5];
  const shown = initial === null ? 8 : held[warehouses.findIndex((warehouse) => warehouse.id === initial)]!;
  const saved = { ...base, variants: base.variants.map((variant) => ({ ...variant, stock: shown })) };
  const server = { failing };
  vi.stubGlobal("fetch", vi.fn(async () => server.failing ? new Response("{}", { status: 500 }) : Response.json({ warehouses, variants: saved.variants.map((variant) => ({ variantId: variant.id,
    units: warehouses.map((warehouse, index) => ({ warehouseId: warehouse.id, quantity: held[index] ?? 0 })) })) })));
  const sent: ProductFormSubmission[] = [];
  const router = createMemoryRouter([{ path: "/", element: <WarehouseStockProvider productId={saved.id} revision="1">
    <ProductForm currency="PEN" cancelTo="/" pending={false} draft={draftFromProduct(saved)} values={simple ? { name: "Polo", description: "", sku: "", salePrice: "12", purchasePrice: "", initialStock: String(shown) } : undefined} warehouses={{ options: warehouses, initial }} onSave={(submission) => sent.push(submission)} />
  </WarehouseStockProvider> }]);
  await act(async () => root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { sent, server };
}
const warehouseOptions = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const openWarehouses = () => act(async () => container.querySelector<HTMLElement>("#product-warehouse")!.click());
async function choose(name: string) {
  await openWarehouses();
  await act(async () => warehouseOptions().find((option) => option.textContent!.startsWith(name))!.click());
}
const chosenWarehouse = () => container.querySelector("#product-warehouse")?.textContent;
const stocksOf = (submission: ProductFormSubmission) => submission.draft.rows.map((row) => row.stock);
/** The counts a save writes: the ones that differ from the saved. */
const countsToWrite = (submission: ProductFormSubmission) => submission.draft.rows.filter((row) => row.stock !== (row.original?.stock ?? 0)).map((row) => row.stock);

test("«Todos los almacenes» shows each sum read-only and says how to change it", async () => {
  await mountWarehouses({ initial: null });
  expect(chosenWarehouse()).toBe("Todos los almacenes");
  openRow("Negro");
  expect(panelField("stock").value).toBe("8");
  expect(panelField("stock").disabled).toBe(true);
  expect(container.textContent).toContain("Elige un almacén para cambiarlo");
  expect(descriptionOf(panelField("stock"))).toBe("Elige un almacén para cambiarlo");
});

test("saving from «Todos los almacenes» writes no count and names no warehouse", async () => {
  const { sent } = await mountWarehouses({ initial: null });
  type(panelField("salePrice"), "12");
  submit();
  expect(sent).toHaveLength(1);
  expect(sent[0]).not.toHaveProperty("warehouseId");
  expect(countsToWrite(sent[0]!)).toEqual([]);
});

test("choosing a warehouse shows its counts, editable, with what every warehouse adds up to", async () => {
  await mountWarehouses({ initial: null });
  await choose("Surco");
  openRow("Negro");
  expect(panelField("stock").value).toBe("5");
  expect(panelField("stock").disabled).toBe(false);
  expect(container.textContent).toContain("Stock en Surco");
  expect(container.textContent).toContain("8 en todos los almacenes");
});

test("the open selector shows the product's units in each warehouse and finds one by name", async () => {
  await mountWarehouses({ initial: null });
  await openWarehouses();
  expect(warehouseOptions().map((option) => option.textContent)).toEqual(["Todos los almacenes16", "Principal6", "Surco10"]);
  type(document.querySelector<HTMLInputElement>('input[placeholder="Buscar almacén"]')!, "sur");
  expect(warehouseOptions().map((option) => option.textContent)).toEqual(["Surco10"]);
});

test("a warehouse whose units could not be read is not shown as 0 and cannot be chosen until they are read again", async () => {
  const { server } = await mountWarehouses({ initial: null, failing: true });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(container.textContent).toContain("No pudimos cargar el stock por almacén.");
  await openWarehouses();
  expect(warehouseOptions().map((option) => option.textContent)).toEqual(["Todos los almacenes", "Principal", "Surco"]);
  expect(warehouseOptions().map((option) => option.getAttribute("aria-disabled"))).toEqual(["true", "true", "true"]);
  await openWarehouses();
  expect(warehouseOptions()).toEqual([]);
  server.failing = false;
  await act(async () => { button("Reintentar").click(); await new Promise((resolve) => setTimeout(resolve, 0)); });
  await choose("Surco");
  expect(chosenWarehouse()).toBe("Surco");
});

test("a person with one warehouse sees no selector and the save names it", async () => {
  const { sent } = await mountWarehouses({ names: ["Principal"] });
  expect(container.querySelector("#product-warehouse")).toBeNull();
  expect(container.textContent).not.toContain("Stock en Principal");
  openRow("Negro");
  type(panelField("stock"), "4");
  submit();
  expect(sent[0]!.warehouseId).toBe(principalId);
  expect(stocksOf(sent[0]!)).toEqual([4, 3]);
});

test("changing the warehouse with a typed count asks first, and keeping it saves it to its own warehouse", async () => {
  const { sent } = await mountWarehouses();
  openRow("Negro");
  type(panelField("stock"), "9");
  await choose("Surco");
  expect(document.body.textContent).toContain("El stock que escribiste para Principal no se guardó");
  click(button("Seguir editando"));
  expect(chosenWarehouse()).toBe("Principal");
  expect(panelField("stock").value).toBe("9");
  submit();
  expect(sent[0]!.warehouseId).toBe(principalId);
  expect(stocksOf(sent[0]!)).toEqual([9, 3]);
});

test("discarding a typed count never sends it to the warehouse chosen next", async () => {
  const { sent } = await mountWarehouses();
  openRow("Negro");
  type(panelField("salePrice"), "15");
  type(panelField("stock"), "9");
  await choose("Surco");
  click(button("Descartar y cambiar"));
  expect(panelField("stock").value).toBe("5");
  expect(panelField("salePrice").value).toBe("15");
  submit();
  expect(sent[0]!.warehouseId).toBe(surcoId);
  expect(countsToWrite(sent[0]!)).toEqual([]);
  expect(sent[0]!.draft.rows[0]!.salePrice).toBe(15);
});

test("a count of a product without variants is asked about too, and is not saved from «Todos los almacenes»", async () => {
  const { sent } = await mountWarehouses({ simple: true });
  const stock = () => container.querySelector<HTMLInputElement>("#initialStock")!;
  type(stock(), "9");
  await choose("Todos");
  click(button("Descartar y cambiar"));
  expect([stock().value, stock().disabled]).toEqual(["8", true]);
  submit();
  expect(sent[0]).not.toHaveProperty("warehouseId");
  expect(countsToWrite(sent[0]!)).toEqual([]);
});

test("choosing another warehouse shows its count in the open variant panel", async () => {
  await mountWarehouses();
  openRow("Negro");
  expect(panelField("stock").value).toBe("3");
  await choose("Surco");
  expect(panelField("stock").value).toBe("5");
});

test("a bulk count typed and cleared after choosing another warehouse saves that warehouse's counts", async () => {
  const { sent } = await mountWarehouses();
  type(panelField("stock"), "8");
  type(panelField("stock"), "");
  await choose("Surco");
  type(panelField("stock"), "9");
  type(panelField("stock"), "");
  submit();
  expect(sent[0]!.warehouseId).toBe(surcoId);
  expect(stocksOf(sent[0]!)).toEqual([5, 5]);
});

test("choosing another warehouse keeps an invalid price in the panel and the save stays blocked", async () => {
  const { sent } = await mountWarehouses();
  openRow("Negro");
  type(panelField("salePrice"), "-1");
  await choose("Surco");
  expect(panelField("salePrice").value).toBe("-1");
  submit();
  expect(sent).toEqual([]);
});

test("choosing another warehouse keeps the bulk price and its undo", async () => {
  await mountWarehouses();
  type(panelField("salePrice"), "12");
  await choose("Surco");
  expect(panelField("salePrice").value).toBe("12");
  expect(panelField("stock").value).toBe("5");
});

test("discarding for another warehouse drops an invalid count and the initial stock of a new variant", async () => {
  const { sent } = await mountWarehouses();
  click(button("Editar Color"));
  type(byLabel("Agregar otro valor"), "Rojo");
  click(button("Listo"));
  openRow("Rojo");
  type(panelField("stock"), "7");
  openRow("Negro");
  type(panelField("stock"), "-1");
  await choose("Surco");
  click(button("Descartar y cambiar"));
  expect(panelField("stock").value).toBe("5");
  openRow("Rojo");
  expect(panelField("stock").value).toBe("0");
  submit();
  expect(sent).toHaveLength(1);
  expect(stocksOf(sent[0]!)).toEqual([5, 5, 0]);
});
