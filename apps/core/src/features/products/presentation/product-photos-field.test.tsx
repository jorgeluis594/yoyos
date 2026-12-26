// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { draftFromProduct } from "@shared/product-variants";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { err, ok } from "@shared/functional";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import { ProductForm, type ProductFormProps } from "@core/src/features/products/presentation/product-form";
import { withQueries } from "@core/tests/render-with-queries";

type Upload = { file: File; signal: AbortSignal | undefined; resolve: (result: unknown) => void };
const uploads = vi.hoisted((): Upload[] => []);

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const i18nPt = createInstance();
await i18nPt.use(initReactI18next).init({ lng: "pt", resources });

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const savedPhotos = (count: number) => Array.from({ length: count }, (_, index) => ({ id: id(200 + index), url: `https://img.test/${index}.png` }));
const emptyProduct: ProductDetailResponse["product"] = {
  id: id(50), name: "Polo", description: null, hidden: false, photos: [], currency: "PEN", qrCode: id(51), createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
  options: [], variants: [{ id: id(60), combination: [], sku: null, salePrice: { amount: 10, currency: "PEN" }, purchasePrice: null, volumePrices: [], qrCode: id(70), status: "active", stock: 0, hasOrders: false, photoId: null }],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  uploads.length = 0;
  // Each upload is a request that answers when the test says, or never if it is cancelled first.
  vi.stubGlobal("fetch", vi.fn((_url: string, init: RequestInit) => new Promise<Response>((resolve, reject) => {
    const signal = init.signal!;
    signal.addEventListener("abort", () => reject(signal.reason));
    uploads.push({ file: (init.body as FormData).get("file") as File, signal, resolve: (result) => {
      const answer = result as ReturnType<typeof done> | ReturnType<typeof rejected>;
      resolve(answer.success ? Response.json(answer.data, { status: 201 }) : Response.json({ code: answer.error.code }, { status: answer.error.status ?? 500 }));
    } });
  })));
  // The request's time limit follows the test's clock.
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => { const limit = new AbortController(); setTimeout(() => limit.abort(), ms); return limit.signal; });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
  container = document.body.appendChild(document.createElement("div")); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const hostProps: { set: (props: Partial<ProductFormProps>) => void } = { set: () => undefined };
function Host({ initial }: { initial: Partial<ProductFormProps> }) {
  const [props, set] = useState(initial);
  useEffect(() => { hostProps.set = set; }, []);
  return <><ProductForm currency="PEN" cancelTo="/products" pending={false} onSave={() => undefined} {...props} /><Link to="/products">Salir</Link></>;
}
const update = (props: Partial<ProductFormProps>) => act(() => hostProps.set(props));

function mount(props: Partial<ProductFormProps> = {}, language: "es" | "pt" = "es") {
  const router = createMemoryRouter([
    { path: "/products/new", element: <Host initial={props} /> },
    { path: "/products", element: <p>Lista</p> },
  ], { initialEntries: ["/products/new"] });
  act(() => root.render(withQueries(<I18nextProvider i18n={language === "es" ? i18n : i18nPt}><RouterProvider router={router} /></I18nextProvider>)));
  return router;
}
const file = (name: string, size = 1000) => { const result = new File(["x"], name, { type: "image/png" }); Object.defineProperty(result, "size", { value: size }); return result; };
async function select(...files: File[]) {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
}
const button = (name: string | RegExp) => [...container.querySelectorAll("button")].find((candidate) => {
  const label = candidate.getAttribute("aria-label");
  return name instanceof RegExp ? name.test(candidate.textContent ?? "") || name.test(label ?? "") : candidate.textContent?.trim() === name || label === name;
}) as HTMLButtonElement | undefined;
const click = async (element: Element | undefined) => { await act(async () => { (element as HTMLElement).click(); }); };
const thumbs = () => [...container.querySelectorAll<HTMLElement>("[data-photo]")];
const thumbText = (index: number) => thumbs()[index]?.textContent ?? "";
const names = () => thumbs().map((thumb) => thumb.querySelector("[role='group']")?.getAttribute("aria-label"));
const live = () => container.querySelector("[data-photo-live]")?.textContent ?? "";
const status = () => container.querySelector("#photos-status")?.textContent ?? "";
const field = () => container.querySelector("[data-photos-field]")?.textContent ?? "";
const answer = async (index: number, result: unknown) => { await act(async () => { uploads[index].resolve(result); }); };
const done = (index: number) => ok({ id: id(300 + index), url: `https://img.test/new-${index}.png` });
const rejected = (code: string, status?: number) => err({ code, message: code, ...(status ? { status } : {}) });
const submit = () => click(button(/^Guardar/));
const lastSaved = (onSave: ReturnType<typeof vi.fn>) => onSave.mock.calls.at(-1)![0];

test("selecting three files shows three uploading thumbnails in order with the first as primary", async () => {
  mount();
  expect(field()).toContain("Hasta 12 fotos. La primera es la principal.");
  await select(file("frente.jpg"), file("espalda.jpg"), file("puesto.jpg"));
  expect(names()).toEqual(["Foto 1 de 3, principal, subiendo", "Foto 2 de 3, subiendo", "Foto 3 de 3, subiendo"]);
  expect(thumbText(0)).toContain("Principal");
  expect(thumbText(1)).not.toContain("Principal");
  expect(field()).toContain("3 de 12 fotos");
  expect(field()).not.toContain("Hasta 12 fotos");
  expect(uploads.map((upload) => upload.file.name)).toEqual(["frente.jpg", "espalda.jpg"]);
});

test("a product created before the change opens with its photo as 1 de 12 fotos and Principal", async () => {
  mount({ photos: savedPhotos(1) });
  expect(field()).toContain("1 de 12 fotos");
  expect(names()).toEqual(["Foto 1 de 1, principal"]);
  expect(thumbText(0)).toContain("Principal");
});

test("a file over 10 MB fails at once with the weight text and is never uploaded", async () => {
  mount();
  await select(file("frente.jpg"), file("grande.jpg", 12_000_000), file("puesto.jpg"));
  expect(names()[1]).toBe("Foto 2 de 3, grande.jpg, no se subió: pesa más de 10 MB");
  expect(thumbText(1)).toContain("No se subió");
  expect(thumbText(1)).not.toContain("grande.jpg");
  expect(status()).toBe("Foto 2 de 3: grande.jpg. Pesa más de 10 MB.");
  expect(thumbs()[1].querySelector("[role='group']")?.getAttribute("aria-describedby")).toBeNull();
  expect(button("Reintentar la foto 2 de 3")).toBeUndefined();
  expect(button("Quitar la foto 2 de 3")).toBeDefined();
  expect(uploads.map((upload) => upload.file.name)).toEqual(["frente.jpg", "puesto.jpg"]);
});

test("a 413 for a file under 10 MB shows the dimensions text", async () => {
  mount();
  await select(file("enorme.png", 6_000_000));
  await answer(0, rejected("IMAGE_TOO_LARGE", 413));
  expect(status()).toContain("Supera 8000 px por lado o 24 MP.");
  expect(button(/Reintentar/)).toBeUndefined();
});

test("Guardar with a failed photo shows the retry-or-remove message, focuses it, and after Quitar saves the others", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  await select(file("frente.jpg"), file("grande.jpg", 12_000_000), file("puesto.jpg"));
  await answer(0, done(0)); await answer(1, done(2));
  await submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(field()).toContain("Reintenta o quita las fotos que no se subieron.");
  expect(document.activeElement).toBe(button("Quitar la foto 2 de 3"));
  await click(button("Quitar la foto 2 de 3"));
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "set", photoIds: [id(300), id(302)] });
});

test("a connection failure keeps the photo in its place and Reintentar uploads it in the same position", async () => {
  mount();
  await select(file("a.png"), file("b.png"), file("c.png"));
  await answer(0, done(0));
  await answer(1, rejected("INTERNAL_ERROR", 500));
  expect(names()[1]).toBe("Foto 2 de 3, b.png, no se subió: no se pudo subir. Revisa la conexión");
  await click(button("Reintentar la foto 2 de 3"));
  expect(names()[1]).toBe("Foto 2 de 3, subiendo");
  expect(document.activeElement).toBe(button("Cancelar la subida de la foto 2 de 3"));
  expect(uploads.map((upload) => upload.file.name)).toEqual(["a.png", "b.png", "c.png", "b.png"]);
  await answer(2, done(2));
  await answer(3, done(1));
  expect(names()).toEqual(["Foto 1 de 3, principal", "Foto 2 de 3", "Foto 3 de 3"]);
  expect(thumbs()[1].querySelector("img")?.getAttribute("src")).toBe("https://img.test/new-1.png");
});

test("make primary moves focus to the remove button of the moved photo and announces it", async () => {
  mount();
  await select(file("a.png"), file("b.png"), file("c.png"));
  await answer(0, done(0)); await answer(1, done(1)); await answer(2, done(2));
  await click(button("Hacer principal la foto 3 de 3"));
  expect(thumbText(0)).toContain("Principal");
  expect(thumbs()[0].querySelector("img")?.getAttribute("src")).toBe("https://img.test/new-2.png");
  expect(document.activeElement).toBe(button("Quitar la foto 1 de 3"));
  expect(live()).toContain("Foto 1 de 3, ahora es la principal.");
});

test("removing a saved photo marks it Se eliminará with Deshacer and moves primary", async () => {
  mount({ photos: savedPhotos(3) });
  await click(button("Quitar la foto 1 de 3"));
  expect(thumbText(0)).toContain("Se eliminará");
  expect(thumbText(0)).not.toContain("Principal");
  expect(thumbText(1)).toContain("Principal");
  expect(names()[0]).toBe("Foto 1 de 3, se eliminará al guardar");
  expect(document.activeElement).toBe(button("Deshacer quitar la foto 1 de 3"));
  expect(live()).toContain("Foto 1 de 3 se eliminará al guardar. La foto 2 ahora es la principal.");
  expect(field()).toContain("3 de 12 fotos · 1 se eliminará");
  expect(button("Hacer principal la foto 1 de 3")).toBeUndefined();
});

test("removing a photo added in this session shows Se quitará and announces it", async () => {
  mount();
  await select(file("a.png"), file("b.png"), file("c.png"));
  await answer(0, done(0)); await answer(1, done(1)); await answer(2, done(2));
  await click(button("Quitar la foto 2 de 3"));
  expect(thumbText(1)).toContain("Se quitará");
  expect(live()).toContain("Foto 2 de 3 se quitará al guardar.");
  expect(field()).toContain("3 de 12 fotos · 1 se quitará");
});

test("Deshacer returns a marked first photo to primary and keeps the other edits", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(3), onSave });
  const name = container.querySelector<HTMLInputElement>("#name")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Polo nuevo"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Quitar la foto 1 de 3"));
  await click(button("Deshacer quitar la foto 1 de 3"));
  expect(thumbText(0)).toContain("Principal");
  expect(thumbText(0)).not.toContain("Se eliminará");
  expect(document.activeElement).toBe(button("Quitar la foto 1 de 3"));
  expect(live()).toContain("Foto 1 de 3 se conservará. Ahora es la principal.");
  expect(container.querySelector<HTMLInputElement>("#name")!.value).toBe("Polo nuevo");
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "untouched" });
});

test("marking one of 12 saved photos does not bring back Agregar fotos until the save", async () => {
  mount({ photos: savedPhotos(12) });
  expect(button("Agregar fotos")).toBeUndefined();
  expect(status()).toBe("12 de 12 fotos. Llegaste al máximo.");
  await click(button("Quitar la foto 12 de 12"));
  expect(button("Agregar fotos")).toBeUndefined();
  expect(status()).toBe("12 de 12 fotos · 1 se eliminará. Guarda para liberar lugar.");
});

test("selecting four files with two free places adds two and shows the notice before any upload ends", async () => {
  mount({ photos: savedPhotos(10) });
  await select(file("a.png"), file("b.png"), file("c.png"), file("d.png"));
  expect(thumbs()).toHaveLength(12);
  expect(status()).toBe("Elegiste 4 fotos y quedan 2 lugares. Se agregan las 2 primeras.");
  expect(button("Agregar fotos")).toBeUndefined();
  expect(uploads.map((upload) => upload.file.name)).toEqual(["a.png", "b.png"]);
});

test("with seven photos and three selected the notice uses the singular", async () => {
  mount({ photos: savedPhotos(11) });
  await select(file("a.png"), file("b.png"), file("c.png"));
  expect(status()).toBe("Elegiste 3 fotos y queda 1 lugar. Se agrega la primera.");
});

test("filling the last place removes the add tile, merges the limit into the counter and moves focus to it", async () => {
  mount({ photos: savedPhotos(11) });
  await select(file("a.png"));
  expect(button("Agregar fotos")).toBeUndefined();
  const limit = container.querySelector("[data-photos-limit]")!;
  expect(limit.textContent).toBe("12 de 12 fotos. Llegaste al máximo.");
  expect(document.activeElement).toBe(limit);
  expect(live()).toContain("Llegaste al máximo de 12 fotos.");
});

test("while an upload runs, Agregar fotos stays available and Guardar explains and sends nothing", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  await select(file("a.png"));
  expect(button("Agregar fotos")).toBeDefined();
  expect(button(/^Guardar/)!.disabled).toBe(false);
  await submit();
  expect(onSave).not.toHaveBeenCalled();
  expect(field()).toContain("Espera a que terminen de subir las fotos.");
  expect(document.activeElement).toBe(button("Cancelar la subida de la foto 1 de 1"));
});

test("primary stays on an uploading first photo and passes to the next after Quitar on its failure", async () => {
  mount();
  await select(file("a.png"), file("b.png"));
  await answer(1, done(1));
  expect(thumbText(0)).toContain("Principal");
  expect(thumbText(1)).not.toContain("Principal");
  expect(button("Hacer principal la foto 2 de 2")).toBeDefined();
  await answer(0, rejected("INTERNAL_ERROR", 500));
  expect(thumbText(0)).toContain("Principal");
  await click(button("Quitar la foto 1 de 2"));
  expect(names()).toEqual(["Foto 1 de 1, principal"]);
  expect(live()).toContain("Foto quitada. Queda 1 foto.");
});

test("an upload without answer for two minutes becomes a retryable failure", async () => {
  vi.useFakeTimers();
  mount();
  await select(file("a.png"));
  await act(async () => { vi.advanceTimersByTime(119_000); });
  expect(thumbText(0)).toContain("Subiendo…");
  await act(async () => { vi.advanceTimersByTime(1_500); });
  expect(status()).toContain("No se pudo subir. Revisa la conexión.");
  expect(uploads[0].signal?.aborted).toBe(true);
  expect(button("Reintentar la foto 1 de 1")).toBeDefined();
});

test("cancel upload removes the thumbnail, ignores the late answer, and Guardar saves the other photos", async () => {
  const onSave = vi.fn();
  mount({ onSave });
  await select(file("a.png"), file("b.png"));
  await click(button("Cancelar la subida de la foto 1 de 2"));
  expect(uploads[0].signal?.aborted).toBe(true);
  expect(names()).toEqual(["Foto 1 de 1, principal, subiendo"]);
  expect(document.activeElement).toBe(button("Cancelar la subida de la foto 1 de 1"));
  await answer(0, done(0));
  expect(names()).toEqual(["Foto 1 de 1, principal, subiendo"]);
  await answer(1, done(1));
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "set", photoIds: [id(301)] });
});

test("leaving with an upload in progress asks ¿Descartar cambios?", async () => {
  mount();
  await select(file("a.png"));
  await click(container.querySelector("a")!);
  expect(document.body.textContent).toContain("¿Descartar cambios?");
});

test("leaving with only a failed photo asks ¿Descartar cambios?", async () => {
  mount();
  await select(file("a.png"));
  await answer(0, rejected("INVALID_IMAGE", 422));
  await click(container.querySelector("a")!);
  expect(document.body.textContent).toContain("¿Descartar cambios?");
});

test("Cancelar after adding a photo asks to discard and Descartar leaves the saved product unchanged", async () => {
  const router = mount({ photos: savedPhotos(1) });
  await select(file("a.png"));
  await answer(0, done(0));
  await click([...container.querySelectorAll("a")].find((link) => link.textContent === "Cancelar"));
  expect(document.body.textContent).toContain("¿Descartar cambios?");
  await click([...document.querySelectorAll("button")].find((candidate) => candidate.textContent === "Descartar"));
  expect(router.state.location.pathname).toBe("/products");
});

test("a save that only changes the price omits photoIds", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(2), onSave, draft: draftFromProduct(emptyProduct) });
  const price = container.querySelector<HTMLInputElement>("#salePrice")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(price, "12"); price.dispatchEvent(new Event("input", { bubbles: true })); });
  await click(button("Hacer principal la foto 2 de 2"));
  await click(button("Hacer principal la foto 2 de 2"));
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "untouched" });
});

const photoIssue = (index: number, reason: string) => ({ errors: {}, issues: [{ scope: "photo" as const, field: "photoIds", reason, message: "No pudimos usar esta foto. Quítala o súbela de nuevo.", index }] });

test("a save rejected with PHOTO_NOT_FOUND or DUPLICATE_PHOTO at index 1 marks the second sent photo", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(3), onSave });
  await submit();
  update({ photos: savedPhotos(3), onSave, feedback: photoIssue(1, "PHOTO_NOT_FOUND") });
  expect(status()).toBe("Foto 2 de 3: No pudimos usar esta foto. Quítala o súbela de nuevo.");
  expect(document.activeElement).toBe(thumbs()[1].querySelector("button"));
  await click(button("Quitar la foto 2 de 3"));
  expect(status()).not.toContain("No pudimos usar");
});

test("a save rejected with TOO_MANY_PHOTOS shows the field message with the form intact and focuses it", async () => {
  mount({ photos: savedPhotos(2) });
  const name = container.querySelector<HTMLInputElement>("#name")!;
  act(() => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "Polo nuevo"); name.dispatchEvent(new Event("input", { bubbles: true })); });
  update({ photos: savedPhotos(2), feedback: { errors: { photos: "Un producto puede tener hasta 12 fotos. Quita alguna y guarda de nuevo." }, issues: [] } });
  expect(field()).toContain("Un producto puede tener hasta 12 fotos. Quita alguna y guarda de nuevo.");
  expect(document.activeElement).toBe(container.querySelector("[data-photos-message]"));
  expect(container.querySelector<HTMLInputElement>("#name")!.value).toBe("Polo nuevo");
  expect(thumbs()).toHaveLength(2);
});

test("a rejection that names no thumbnail shows the field text and focuses it", async () => {
  mount({ photos: savedPhotos(2) });
  update({ photos: savedPhotos(2), feedback: photoIssue(7, "PHOTO_NOT_FOUND") });
  expect(field()).toContain("No pudimos usar una de las fotos. Quítala o súbela de nuevo.");
  expect(document.activeElement).toBe(container.querySelector("[data-photos-message]"));
});

test("rejection indexes point into the sent list even when the photos changed after pressing Guardar", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(3), onSave });
  await click(button("Hacer principal la foto 3 de 3"));
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "set", photoIds: [id(202), id(200), id(201)] });
  await click(button("Hacer principal la foto 3 de 3"));
  update({ photos: savedPhotos(3), feedback: photoIssue(2, "DUPLICATE_PHOTO") });
  // The sent list was [C, A, B], so index 2 is B, which now leads the field.
  expect(status()).toBe("Foto 1 de 3: No pudimos usar esta foto. Quítala o súbela de nuevo.");
});

test("announcing the same text twice in a row renders a new node each time", async () => {
  mount();
  await select(file("a.png"));
  const first = container.querySelector("[data-photo-live] span");
  expect(live()).toBe("Se agregó 1 foto.");
  await select(file("b.png"));
  expect(live()).toBe("Se agregó 1 foto.");
  expect(container.querySelector("[data-photo-live] span")).not.toBe(first);
});

test("a weight failure found at selection is announced and a late answer after the timeout changes nothing", async () => {
  vi.useFakeTimers();
  mount();
  await select(file("a.png"), file("grande.jpg", 12_000_000));
  expect(live()).toBe("Se agregaron 2 fotos. La foto 2 no se subió: pesa más de 10 MB.");
  await act(async () => { vi.advanceTimersByTime(121_000); });
  expect(live()).toBe("La foto 1 no se subió: no se pudo subir. Revisa la conexión.");
  await act(async () => { uploads[0].resolve(done(0)); });
  expect(status()).toContain("Foto 1 de 2: a.png. No se pudo subir. Revisa la conexión.");
  expect(names()[0]).toContain("no se subió");
});

test("the selection notice is cleared by the next Guardar", async () => {
  mount({ photos: savedPhotos(11) });
  await select(file("a.png"), file("b.png"), file("c.png"));
  expect(container.querySelector("[data-photo-notice]")?.textContent).toContain("Elegiste 3 fotos");
  await submit();
  expect(container.querySelector("[data-photo-notice]")).toBeNull();
});

test("with the keyboard only, make primary, remove and save leave A, B, D, E and no action needs hover", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(5), onSave });
  const [a, b, c, d, e] = savedPhotos(5).map((photo) => photo.id);
  const focus = (target: HTMLElement | undefined) => act(() => target!.focus());
  focus(button("Hacer principal la foto 3 de 5"));
  await click(document.activeElement!);
  expect(document.activeElement).toBe(button("Quitar la foto 1 de 5"));
  expect(live()).toContain("Foto 1 de 5, ahora es la principal.");
  await click(document.activeElement!);
  expect(document.activeElement).toBe(button("Deshacer quitar la foto 1 de 5"));
  expect(live()).toContain("Foto 1 de 5 se eliminará al guardar. La foto 2 ahora es la principal.");
  expect(thumbText(1)).toContain("Principal");
  expect(button("Hacer principal la foto 2 de 5")).toBeUndefined();
  // C was moved first and removed, so the remaining order is A, B, D, E.
  await submit();
  expect(lastSaved(onSave).photos).toEqual({ kind: "set", photoIds: [a, b, d, e] });
  expect(c).toBeDefined();
});

test("shows the Portuguese texts and singular counts", async () => {
  mount({ photos: savedPhotos(1) }, "pt");
  expect(field()).toContain("Fotos");
  expect(field()).toContain("1 de 12 fotos");
  expect(button("Adicionar fotos")).toBeDefined();
  expect(thumbText(0)).toContain("Principal");
  await click(button("Remover a foto 1 de 1"));
  expect(thumbText(0)).toContain("Será excluída");
  expect(field()).toContain("1 de 12 fotos · 1 será excluída");
  expect(live()).toContain("Foto 1 de 1 será excluída ao salvar.");
  await click(button("Desfazer a remoção da foto 1 de 1"));
  expect(live()).toContain("Foto 1 de 1 será mantida. Agora é a principal.");
  await select(file("a.png"), file("grande.png", 12_000_000));
  expect(names()[2]).toBe("Foto 3 de 3, grande.png, não enviada: tem mais de 10 MB");
  expect(thumbText(2)).toContain("Não enviada");
  expect(status()).toContain("Tem mais de 10 MB.");
  expect(live()).toBe("2 fotos adicionadas. A foto 3 não foi enviada: tem mais de 10 MB.");
  expect(names()[1]).toBe("Foto 2 de 3, enviando");
  await click(button(/^Salvar/));
  expect(field()).toContain("Aguarde o envio das fotos terminar.");
  await click(button("Cancelar o envio da foto 2 de 3"));
  expect(live()).toBe("Foto removida. Restam 2 fotos.");
  await click(button("Remover a foto 2 de 2"));
  expect(live()).toBe("Foto removida. Resta 1 foto.");
  await select(file("b.png"), file("c.png"), file("d.png"), file("e.png"), file("f.png"), file("g.png"), file("h.png"), file("i.png"), file("j.png"), file("k.png"), file("l.png"), file("m.png"), file("n.png"));
  expect(live()).toContain("Você escolheu 13 fotos e restam 11 lugares. As 11 primeiras foram adicionadas.");
  expect(live()).toContain("Você chegou ao máximo de 12 fotos.");
});

test("focus on Cancelar subida moves to the thumbnail's first action when its upload finishes, fails or times out", async () => {
  vi.useFakeTimers();
  mount();
  await select(file("a.png"), file("b.png"), file("c.png"));
  const focusCancel = (position: number) => act(() => button(`Cancelar la subida de la foto ${position} de 3`)!.focus());
  focusCancel(1);
  await answer(0, done(0));
  expect(document.activeElement).toBe(button("Quitar la foto 1 de 3"));
  focusCancel(2);
  await answer(1, rejected("INTERNAL_ERROR", 500));
  expect(document.activeElement).toBe(button("Reintentar la foto 2 de 3"));
  // Reintentar focuses Cancelar subida; the retried upload then times out.
  await click(button("Reintentar la foto 2 de 3"));
  expect(document.activeElement).toBe(button("Cancelar la subida de la foto 2 de 3"));
  await act(async () => { vi.advanceTimersByTime(121_000); });
  expect(document.activeElement).toBe(button("Reintentar la foto 2 de 3"));
});

test("an upload that settles leaves focus alone when it is elsewhere", async () => {
  mount();
  await select(file("a.png"), file("b.png"));
  act(() => button("Cancelar la subida de la foto 2 de 2")!.focus());
  await answer(0, done(0));
  expect(document.activeElement).toBe(button("Cancelar la subida de la foto 2 de 2"));
});

test("each thumbnail keeps its actions as icon buttons overlaid on the photo, with the same names and a verb tooltip", async () => {
  mount({ photos: savedPhotos(3) });
  const overlay = (index: number) => [...thumbs()[index].querySelectorAll<HTMLButtonElement>("button:not([data-photo-open])")].map((item) => `${item.getAttribute("aria-label")}|${item.title}`);
  expect(overlay(0)).toEqual(["Quitar la foto 1 de 3|Quitar la foto 1 de 3"]);
  expect(overlay(1)).toEqual(["Hacer principal la foto 2 de 3|Hacer principal", "Quitar la foto 2 de 3|Quitar la foto 2 de 3"]);
  expect(thumbs()[1].textContent).toBe("");
  expect(thumbs()[1].querySelector("button")!.parentElement!.className).toMatch(/opacity-0.*group-hover\/tile:opacity-100.*group-focus-within\/tile:opacity-100.*\[@media\(hover:none\)\]:opacity-100/);
  await click(button("Quitar la foto 2 de 3"));
  expect(overlay(1)).toEqual(["Deshacer quitar la foto 2 de 3|Deshacer"]);
  await select(file("a.png"), file("grande.png", 12_000_000));
  expect(overlay(3)).toEqual(["Cancelar la subida de la foto 4 de 5|Cancelar subida"]);
  expect(overlay(4)).toEqual(["Quitar la foto 5 de 5|Quitar la foto 5 de 5"]);
  await answer(0, rejected("INTERNAL_ERROR", 500));
  expect(overlay(3)).toEqual(["Reintentar la foto 4 de 5|Reintentar", "Quitar la foto 4 de 5|Quitar la foto 4 de 5"]);
});

test("the primary spans 2×2 and the box reserves the same sixteen cells with one photo", async () => {
  mount({ photos: savedPhotos(1) });
  expect(thumbs()[0].className).toContain("col-span-2 row-span-2");
  expect(thumbs()[1]).toBeUndefined();
  // 2×2 primary (4 cells) + add tile + 11 free cells = 16 grid cells in 13 items.
  expect(container.querySelectorAll("[aria-label='Fotos del producto'] > li").length).toBe(1 + 1 + 11);
});

test("lays out twelve photos in a four by four box and says 12 de 12 fotos", async () => {
  mount({ photos: savedPhotos(12) });
  expect(container.querySelector("[aria-label='Fotos del producto']")!.className).toContain("grid-cols-4");
  // 2×2 primary (4 cells) + 11 photos + 1 free cell = 16 grid cells in 13 items.
  expect(container.querySelectorAll("[aria-label='Fotos del producto'] > li").length).toBe(12 + 1);
  expect(status()).toBe("12 de 12 fotos. Llegaste al máximo.");
});

test("the add tile opens the file picker, follows the last photo and disappears at 12", async () => {
  mount({ photos: savedPhotos(2) });
  const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const open = vi.spyOn(picker, "click");
  await click(button("Agregar fotos"));
  expect(open).toHaveBeenCalledTimes(1);
  const items = [...container.querySelectorAll("[aria-label='Fotos del producto'] > li")];
  expect(items[2].contains(button("Agregar fotos")!)).toBe(true);
  await select(...Array.from({ length: 10 }, (_, at) => file(`n${at}.png`)));
  expect(thumbs()).toHaveLength(12);
  expect(button("Agregar fotos")).toBeUndefined();
});

test("without photos the 2×2 primary cell is the add tile with the hint and no counter", async () => {
  mount();
  const tile = button("Agregar fotos")!;
  expect(tile.closest("li")!.className).toContain("col-span-2 row-span-2");
  expect(tile.textContent).toContain("Hasta 12 fotos. La primera es la principal.");
  expect(tile.getAttribute("aria-describedby")).toBe("photos-hint");
  expect(thumbs()).toHaveLength(0);
  expect(status()).toBe("");
  const picker = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const open = vi.spyOn(picker, "click");
  await click(tile);
  expect(open).toHaveBeenCalled();
});

test("the single status line shows the validation message, then the notice, then failed or rejected photos, then the counter", async () => {
  mount({ photos: savedPhotos(7) });
  expect(status()).toBe("7 de 12 fotos");
  await select(file("grande.png", 12_000_000), file("b.png"), file("c.png"), file("d.png"), file("e.png"), file("f.png"));
  // Notice beats the failed photo's reason and the counter.
  expect(status()).toBe("Elegiste 6 fotos y quedan 5 lugares. Se agregan las 5 primeras.");
  expect(container.querySelectorAll("#photos-status")).toHaveLength(1);
  // The validation message beats the notice.
  await submit();
  expect(status()).toBe("Espera a que terminen de subir las fotos.");
  expect(container.querySelector("#photos-status")!.hasAttribute("data-photos-message")).toBe(true);
  for (const index of [0, 1, 2, 3]) await answer(index, done(index));
  // The next Guardar clears the notice; the failed photo blocks the save and its message leads.
  await submit();
  expect(status()).toBe("Reintenta o quita las fotos que no se subieron.");
  await click(button("Quitar la foto 8 de 12"));
  await submit();
  expect(status()).toBe("11 de 12 fotos");
});

test("a failed photo's reason takes the status line while no message or notice is up", async () => {
  mount();
  await select(file("a.png"));
  await answer(0, rejected("INTERNAL_ERROR", 500));
  expect(status()).toMatch(/^Foto 1 de 1: a\.png\./);
  expect(container.querySelector("#photos-status")!.className).toContain("text-destructive");
});

test("a failed tile carries its reason in its name and is not described a second time", async () => {
  mount({ photos: savedPhotos(6) });
  await select(file("grande.png", 12_000_000), file("b.png"), file("c.png"), file("d.png"), file("e.png"), file("f.png"), file("g.png"));
  expect(status()).toContain("Elegiste");
  const group = thumbs()[6].querySelector("[role='group']")!;
  expect(group.getAttribute("aria-label")).toContain("no se subió: pesa más de 10 MB");
  expect(group.getAttribute("aria-describedby")).toBeNull();
});

test("a rejected photo is described by its own text even while the field message is up", async () => {
  const onSave = vi.fn();
  mount({ photos: savedPhotos(3), onSave });
  await submit();
  update({ photos: savedPhotos(3), onSave, feedback: photoIssue(1, "PHOTO_NOT_FOUND") });
  const group = thumbs()[1].querySelector("[role='group']")!;
  expect(document.getElementById(group.getAttribute("aria-describedby")!)!.textContent).toBe("No pudimos usar esta foto. Quítala o súbela de nuevo.");
  expect(thumbs()[0].querySelector("[role='group']")!.getAttribute("aria-describedby")).toBeNull();
});

test("on 1×1 tiles the state chips carry text only; the primary tile keeps the icon", async () => {
  mount();
  await select(file("a.png"), file("b.png"));
  expect(thumbs()[0].querySelector("svg.animate-spin")).not.toBeNull();
  expect(thumbs()[1].querySelector("svg.animate-spin")).toBeNull();
  expect(thumbs()[1].textContent).toBe("Subiendo…");
});

test("the 2×2 cell stays on the photo at index 0 while marked photos pass the primary on, and the badge follows the primary", async () => {
  mount({ photos: savedPhotos(4) });
  await click(button("Quitar la foto 1 de 4"));
  expect(thumbs().map((thumb) => thumb.className.includes("col-span-2"))).toEqual([true, false, false, false]);
  expect(thumbText(0)).not.toContain("Principal");
  expect(thumbText(1)).toContain("Principal");
  await click(button("Quitar la foto 2 de 4")); await click(button("Quitar la foto 3 de 4"));
  expect(thumbs().map((thumb) => thumb.className.includes("col-span-2"))).toEqual([true, false, false, false]);
  expect(thumbText(3)).toContain("Principal");
  expect(container.querySelectorAll("[aria-label='Fotos del producto'] > li")).toHaveLength(13);
  await click(button("Quitar la foto 4 de 4"));
  expect(thumbs()[0].className).toContain("col-span-2");
  expect(container.querySelectorAll("[aria-label='Fotos del producto'] > li")).toHaveLength(13);
});

const dialog = () => document.body.querySelector<HTMLElement>("[role='dialog']");
const viewerImage = () => dialog()?.querySelector("img")?.getAttribute("src");
const dialogButton = (name: string) => dialog()?.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`) ?? undefined;
const arrow = (key: string) => act(() => { dialog()!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });

test("clicking a saved photo opens it large in a modal and closing returns to the form", async () => {
  mount({ photos: savedPhotos(3) });
  await click(button("Ver la foto 2 de 3"));
  expect(dialog()?.textContent).toContain("Foto 2 de 3");
  expect(viewerImage()).toBe("https://img.test/1.png");
  await click(dialogButton("Cerrar foto"));
  expect(dialog()).toBeNull();
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(document.activeElement).toBe(button("Ver la foto 2 de 3"));
  expect(names()).toEqual(["Foto 1 de 3, principal", "Foto 2 de 3", "Foto 3 de 3"]);
});

test("the seller's photo viewer opens the original", async () => {
  mount({ photos: [{ id: id(200), url: sizedPhotoUrl("https://img.test/key", "small") }] });
  await click(button("Ver la foto 1 de 1"));
  expect(viewerImage()).toBe("https://img.test/key");
});

test("next and previous step through the photos and wrap around at the ends", async () => {
  mount({ photos: savedPhotos(3) });
  await click(button("Ver la foto 3 de 3"));
  await click(dialogButton("Foto siguiente"));
  expect(viewerImage()).toBe("https://img.test/0.png");
  expect(dialog()?.textContent).toContain("Foto 1 de 3");
  await click(dialogButton("Foto anterior"));
  expect(viewerImage()).toBe("https://img.test/2.png");
  arrow("ArrowLeft");
  expect(viewerImage()).toBe("https://img.test/1.png");
  arrow("ArrowRight");
  arrow("ArrowRight");
  expect(viewerImage()).toBe("https://img.test/0.png");
});

test("a single photo opens without previous and next buttons", async () => {
  mount({ photos: savedPhotos(1) });
  await click(button("Ver la foto 1 de 1"));
  expect(viewerImage()).toBe("https://img.test/0.png");
  expect(dialogButton("Foto siguiente")).toBeUndefined();
  expect(dialogButton("Foto anterior")).toBeUndefined();
});

test("photos still uploading or failed cannot be opened and the viewer skips them", async () => {
  mount({ photos: savedPhotos(1) });
  await select(file("lenta.jpg"), file("falla.jpg"));
  await answer(1, rejected("INTERNAL_ERROR", 500));
  expect(names()).toEqual(["Foto 1 de 3, principal", "Foto 2 de 3, subiendo", "Foto 3 de 3, falla.jpg, no se subió: no se pudo subir. Revisa la conexión"]);
  expect(button("Ver la foto 2 de 3")).toBeUndefined();
  expect(button("Ver la foto 3 de 3")).toBeUndefined();
  await answer(0, done(0));
  await click(button("Ver la foto 2 de 3"));
  expect(viewerImage()).toBe("https://img.test/new-0.png");
  expect(dialog()?.textContent).toContain("Foto 2 de 3");
  expect(dialog()?.querySelector("img")?.getAttribute("alt")).toBe("Foto 2 de 3");
  await click(dialogButton("Foto siguiente"));
  expect(viewerImage()).toBe("https://img.test/0.png");
  expect(dialog()?.textContent).toContain("Foto 1 de 3");
});

test("opening a photo keeps the other tile actions working", async () => {
  mount({ photos: savedPhotos(2) });
  await click(button("Hacer principal la foto 2 de 2"));
  expect(names()[0]).toBe("Foto 1 de 2, principal");
  await click(button("Quitar la foto 2 de 2"));
  expect(dialog()).toBeNull();
  expect(names()[1]).toContain("se eliminará al guardar");
});

test("a photo that cannot load shows the failure with Reintentar, and stepping to another photo starts clean", async () => {
  mount({ photos: savedPhotos(2) });
  await click(button("Ver la foto 1 de 2"));
  act(() => { dialog()!.querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(dialog()?.querySelector("[role='alert']")?.textContent).toContain("No se pudo cargar la foto.");
  expect(dialog()?.querySelector("img")).toBeNull();
  await click(dialogButton("Foto siguiente"));
  expect(dialog()?.querySelector("[role='alert']")).toBeNull();
  expect(viewerImage()).toBe("https://img.test/1.png");
});

test("Reintentar in the viewer loads the photo again", async () => {
  mount({ photos: savedPhotos(1) });
  await click(button("Ver la foto 1 de 1"));
  act(() => { dialog()!.querySelector("img")!.dispatchEvent(new Event("error")); });
  await click([...dialog()!.querySelectorAll("button")].find((candidate) => candidate.textContent === "Reintentar"));
  expect(dialog()?.querySelector("[role='alert']")).toBeNull();
  expect(viewerImage()).toBe("https://img.test/0.png");
});
