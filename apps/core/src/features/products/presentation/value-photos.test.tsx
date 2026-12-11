// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { draftFromProduct } from "@shared/product-variants";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { err, ok } from "@shared/functional";
import { ProductForm, type ProductFormProps, type ProductFormSubmission } from "@core/src/features/products/presentation/product-form";

type Upload = { file: File; signal: AbortSignal | undefined; resolve: (result: unknown) => void };
const uploads = vi.hoisted((): Upload[] => []);
vi.mock("@core/src/shared/images/presentation/client", () => ({
  uploadImageFile: vi.fn((file: File, options?: { signal?: AbortSignal }) => new Promise((resolve) => { uploads.push({ file, signal: options?.signal, resolve }); })),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const color = id(1), rojo = id(2), azul = id(3), talla = id(5), s = id(6), m = id(7);
const photo = (n: number) => ({ id: id(200 + n), url: `https://img.test/${n}.png` });

/** Color (Rojo, Azul) and Talla (S, M): four variants, as a saved product. */
function sample(azulPhotos: number = 0): ProductDetailResponse["product"] {
  const combos = [[rojo, s], [rojo, m], [azul, s], [azul, m]];
  return {
    id: id(50), name: "Blusa", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
    options: [
      { id: color, name: "Color", values: [{ id: rojo, name: "Rojo", photos: [] }, { id: azul, name: "Azul", photos: Array.from({ length: azulPhotos }, (_, n) => photo(n)) }] },
      { id: talla, name: "Talla", values: [{ id: s, name: "S", photos: [] }, { id: m, name: "M", photos: [] }] },
    ],
    variants: combos.map(([c, size], index) => ({
      id: id(60 + index), combination: [{ optionId: color, valueId: c }, { optionId: talla, valueId: size }], sku: null, salePrice: money(10), purchasePrice: null, volumePrices: [],
      qrCode: id(70 + index), status: "active" as const, stock: 0, hasOrders: false,
    })),
  };
}

let container: HTMLDivElement;
let root: Root;
let saves: ProductFormSubmission[];
beforeEach(() => {
  uploads.length = 0; saves = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

function mountSaved(detail: ProductDetailResponse["product"], props: Partial<ProductFormProps> = {}) {
  const router = createMemoryRouter([
    { path: "/products/new", element: <><ProductForm currency="PEN" cancelTo="/products" pending={false} onSave={(submission) => saves.push(submission)} {...props}
      draft={draftFromProduct(detail)} detailOptions={detail.options} values={{ name: detail.name, description: "", sku: "", salePrice: "", purchasePrice: "", initialStock: "" }} /><Link to="/products">Salir</Link></> },
    { path: "/products", element: <p>Lista</p> },
  ], { initialEntries: ["/products/new"] });
  act(() => root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  return router;
}
const button = (name: string | RegExp, scope: ParentNode = document) => [...scope.querySelectorAll("button")].find((candidate) => name instanceof RegExp ? name.test(candidate.textContent ?? "") || name.test(candidate.getAttribute("aria-label") ?? "") : candidate.textContent?.trim() === name || candidate.getAttribute("aria-label") === name)!;
const click = (element: Element | undefined) => act(() => (element as HTMLElement).click());
const photoButton = (valueId: string) => document.querySelector<HTMLButtonElement>(`[data-value-photo="${valueId}"]`)!;
const answer = async (index: number, result: unknown) => { await act(async () => { uploads[index]!.resolve(result); }); };
const uploaded = (n: number) => ok({ id: id(300 + n), url: `https://img.test/new-${n}.png` });
const file = (name: string) => new File(["x"], name, { type: "image/png" });
function choose(...files: File[]) {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]')!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  act(() => { input.dispatchEvent(new Event("change", { bubbles: true })); });
}
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? "";
const editColor = () => click(button("Editar Color"));
const editTalla = () => click(button("Editar Talla"));
const page = () => container.textContent ?? "";
const rowText = (valueId: string) => photoButton(valueId).closest("li")?.textContent ?? "";
const closeDialog = () => click(button("Cerrar", document.querySelector('[role="dialog"]')!));
const listo = () => click(button("Listo", container));
const leave = () => click([...container.querySelectorAll("a")].find((link) => link.textContent === "Salir")!);
const asksToDiscard = () => document.body.textContent?.includes("¿Descartar cambios?") ?? false;

test("the option's Listo applies nothing and focuses Rojo's photo button while a Rojo photo uploads", async () => {
  mountSaved(sample());
  editColor();
  click(photoButton(rojo));
  choose(file("rojo.jpg"));
  closeDialog();
  expect(photoButton(rojo).getAttribute("aria-label")).toBe("Fotos de Rojo, 1 foto, subiendo");
  listo();
  expect(rowText(rojo)).toContain("Espera a que terminen de subir las fotos de Rojo.");
  expect(document.activeElement).toBe(photoButton(rojo));
  expect(button("Listo", container)).toBeDefined();
  expect(page()).toContain("Pulsa «Listo» en la opción");
  await answer(0, uploaded(0));
  expect(rowText(rojo)).not.toContain("Espera a que terminen");
  listo();
  expect(page()).not.toContain("Pulsa «Listo» en la opción");
});

test("a failed Rojo photo shows the failure line and Listo says to retry or remove it", async () => {
  mountSaved(sample());
  editColor();
  click(photoButton(rojo));
  choose(file("rojo.jpg"));
  closeDialog();
  await answer(0, err({ code: "INVALID_IMAGE", message: "x", status: 400 }));
  expect(rowText(rojo)).toContain("1 foto no se subió. Ábrela para ver por qué.");
  expect(photoButton(rojo).getAttribute("aria-label")).toBe("Fotos de Rojo, 1 foto no se subió");
  listo();
  expect(rowText(rojo)).toContain("Reintenta o quita las fotos de Rojo que no se subieron.");
});

test("the dialog is titled «Fotos de Rojo», has no Listo and says whose photos the hint talks about", () => {
  mountSaved(sample());
  editColor();
  click(photoButton(rojo));
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Fotos de Rojo");
  expect(dialogText()).toContain("Hasta 8 fotos de Rojo. La primera es la principal de Rojo.");
  expect(button("Listo", document.querySelector('[role="dialog"]')!)).toBeUndefined();
});

test("the dialog is titled «Fotos de este valor» when the value name is empty and keeps the photos", () => {
  mountSaved(sample(1));
  editColor();
  const input = [...container.querySelectorAll<HTMLInputElement>("fieldset input")].find((candidate) => candidate.value === "Azul")!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(photoButton(azul).getAttribute("aria-label")).toBe("Fotos de este valor, 1 foto");
  click(photoButton(azul));
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("Fotos de este valor");
});

test("Listo applies the photos to the form, the product counts them as unsaved changes and saving sends only that value", async () => {
  mountSaved(sample());
  editColor();
  click(photoButton(rojo));
  choose(file("a.jpg"), file("b.jpg"));
  closeDialog();
  await answer(0, uploaded(0));
  await answer(1, uploaded(1));
  listo();
  expect(photoButton(rojo)).toBeNull();
  leave();
  expect(asksToDiscard()).toBe(true);
  click(button("Seguir editando"));
  click(button("Guardar producto"));
  expect(saves[0]!.valuePhotos[rojo]).toEqual({ kind: "set", photoIds: [id(300), id(301)] });
  expect(saves[0]!.valuePhotos[azul]).toEqual({ kind: "untouched" });
  editColor();
  expect(photoButton(rojo).getAttribute("aria-label")).toBe("Fotos de Rojo, 2 fotos");
  expect(photoButton(rojo).textContent).toContain("2");
});

test("Eliminar on a new option with a value photo asks to discard and cancels its upload", () => {
  mountSaved(sample());
  click(button("Agregar otra opción"));
  const name = container.querySelector<HTMLInputElement>('input[id^="option-name-"]')!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Marca"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  const pending = container.querySelector<HTMLInputElement>("[data-pending-value]")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(pending, "Zara"); pending.dispatchEvent(new Event("input", { bubbles: true })); });
  click([...document.querySelectorAll<HTMLButtonElement>("[data-value-photo]")].at(-1));
  choose(file("zara.jpg"));
  closeDialog();
  click(button("Eliminar", container));
  expect(asksToDiscard()).toBe(true);
  click(button("Seguir editando"));
  expect(container.querySelector('input[id^="option-name-"]')).not.toBeNull();
  expect(uploads[0]!.signal?.aborted).toBe(false);
  click(button("Eliminar", container));
  click(button("Descartar"));
  expect(container.querySelector('input[id^="option-name-"]')).toBeNull();
  expect(uploads[0]!.signal?.aborted).toBe(true);
});

test("Editar on another option with value photo changes asks to discard", () => {
  mountSaved(sample());
  editColor();
  click(photoButton(rojo));
  choose(file("rojo.jpg"));
  closeDialog();
  editTalla();
  expect(asksToDiscard()).toBe(true);
  click(button("Seguir editando"));
  expect(photoButton(rojo)).not.toBeNull();
  editTalla();
  click(button("Descartar"));
  expect(photoButton(rojo)).toBeNull();
  expect(photoButton(s)).not.toBeNull();
  expect(uploads[0]!.signal?.aborted).toBe(true);
});

test("Editar on another option without value photo changes opens it at once", () => {
  mountSaved(sample());
  editColor();
  editTalla();
  expect(asksToDiscard()).toBe(false);
  expect(photoButton(s)).not.toBeNull();
});

test("marking Azul with its trash icon while Color is open marks its photos in the form and Deshacer restores them without Listo", () => {
  mountSaved(sample(1));
  editColor();
  click(button("Quitar «Azul»"));
  expect(rowText(azul)).toContain("Azul se eliminará al guardar con 2 variantes y sus QR. También sus fotos.");
  expect(photoButton(azul).disabled).toBe(true);
  click(button("Deshacer", container));
  expect(photoButton(azul).disabled).toBe(false);
  expect(photoButton(azul).getAttribute("aria-label")).toBe("Fotos de Azul, 1 foto");
});

test("the value removal line adds «También sus fotos.» only when Azul has photos", () => {
  mountSaved(sample());
  editColor();
  click(button("Quitar «Azul»"));
  expect(rowText(azul)).not.toContain("También sus fotos.");
});

/** Color has only Rojo, so its removal is allowed; Rojo has one photo when asked. */
function oneColor(withPhoto: boolean): ProductDetailResponse["product"] {
  const base = sample();
  return { ...base, options: [{ id: color, name: "Color", values: [{ id: rojo, name: "Rojo", photos: withPhoto ? [photo(0)] : [] }] }, base.options[1]!],
    variants: [s, m].map((size, index) => ({ ...base.variants[0]!, id: id(60 + index), qrCode: id(70 + index), combination: [{ optionId: color, valueId: rojo }, { optionId: talla, valueId: size }] })) };
}

test("the option removal line mentions the photos of its values only when they have photos", () => {
  mountSaved(oneColor(true));
  editColor();
  click(button("Eliminar", container));
  expect(page()).toContain("Color se eliminará al guardar. Las variantes pierden «Rojo» y conservan todo lo demás, salvo las fotos de sus valores.");
});

test("the option removal line is as before when its values have no photos", () => {
  mountSaved(oneColor(false));
  editColor();
  click(button("Eliminar", container));
  expect(page()).toContain("Color se eliminará al guardar. Las variantes pierden «Rojo» y conservan todo lo demás.");
  expect(page()).not.toContain("fotos de sus valores");
});

test("leaving after applying a marked Azul photo asks to discard", () => {
  mountSaved(sample(2));
  editColor();
  click(photoButton(azul));
  click(button("Quitar la foto 1 de 2", document.querySelector('[role="dialog"]')!));
  closeDialog();
  listo();
  leave();
  expect(asksToDiscard()).toBe(true);
});

test("marking an Azul photo and then Deshacer leaves without asking", () => {
  mountSaved(sample(2));
  editColor();
  click(photoButton(azul));
  const dialog = document.querySelector('[role="dialog"]')!;
  click(button("Quitar la foto 1 de 2", dialog));
  click(button("Deshacer quitar la foto 1 de 2", dialog));
  closeDialog();
  listo();
  leave();
  expect(asksToDiscard()).toBe(false);
});

test("a save refused for a value photo opens its option on the photo button and says which value", () => {
  const detail = sample(1);
  const refused = { errors: {}, issues: [{ scope: "value" as const, field: "photoIds", reason: "PHOTO_NOT_FOUND", message: "x", valueId: azul, index: 0 }] };
  const props: Partial<ProductFormProps> = {};
  mountSaved(detail, props);
  click(button("Guardar producto"));
  expect(saves).toHaveLength(1);
  act(() => root.render(<I18nextProvider i18n={i18n}><RouterProvider router={createMemoryRouter([{ path: "/", element: <ProductForm currency="PEN" cancelTo="/products" pending={false} onSave={(submission) => saves.push(submission)} draft={draftFromProduct(detail)} detailOptions={detail.options} feedback={refused} /> }])} /></I18nextProvider>));
  expect(page()).toContain("No pudimos usar una foto de Azul. Quítala o súbela de nuevo.");
  expect(document.activeElement).toBe(photoButton(azul));
});

test("Listo counts a marked value's uploading photo and shows the hint on its removal line", async () => {
  mountSaved(sample());
  editColor();
  click(photoButton(azul));
  choose(file("azul.jpg"));
  closeDialog();
  click(button("Quitar «Azul»"));
  listo();
  expect(page()).toContain("Pulsa «Listo» en la opción");
  expect(rowText(azul)).toContain("Espera a que terminen de subir las fotos de Azul.");
  await answer(0, uploaded(0));
  listo();
  expect(page()).not.toContain("Pulsa «Listo» en la opción");
});
