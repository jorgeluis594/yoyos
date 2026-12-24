// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, test, vi } from "vitest";
import type { ProductFormSubmission } from "@core/src/features/products/presentation/product-form";
import { blusa, click, dialog, find, mountForm, photoId, unmount, type Mounted } from "@core/src/features/products/presentation/variant-photos-test-kit";

const uploads = vi.hoisted((): Array<{ resolve: (result: unknown) => void }> => []);
vi.mock("@core/src/shared/images/presentation/client", () => ({
  imageUpload: { mutationFn: vi.fn(() => new Promise((resolve) => { uploads.push({ resolve: (result) => resolve((result as { data: unknown }).data) }); })) },
}));

let mounted: Mounted | null = null;
afterEach(() => { if (mounted) unmount(mounted); mounted = null; uploads.length = 0; });
const open = (props: Parameters<typeof mountForm>[0] = {}, product = blusa(4)) => { mounted = mountForm(props, product); return mounted; };
const rows = () => [...document.querySelectorAll<HTMLElement>("li")];
const row = (label: string) => rows().find((candidate) => candidate.textContent?.includes(label) && candidate.querySelector(`[aria-label="Seleccionar ${label}"]`))!;
const select = (label: string) => click(document.querySelector(`[aria-label="Seleccionar ${label}"]`)!);
const chooser = () => dialog()!;
const tickRojo = () => ["S / Rojo", "M / Rojo", "L / Rojo"].forEach(select);
const photoButton = () => find(/^(Elegir|Cambiar) foto$/);
const radios = () => [...chooser().querySelectorAll<HTMLElement>("[role=radio]")];

test("Elegir foto opens the chooser for the variants of the Rojo chip", () => {
  open();
  tickRojo();
  click(find("Elegir foto"));
  expect(chooser().textContent).toContain("Elegir foto");
  expect(chooser().textContent).toContain("Para 3 variantes");
  expect(chooser().textContent).toContain("Sin foto");
  expect(chooser().textContent).toContain("Se muestra la principal del producto.");
  expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual(["Sin foto", "Foto 1 de 4, principal", "Foto 2 de 4", "Foto 3 de 4", "Foto 4 de 4"]);
  expect(find("Aplicar", chooser())).toBeDefined();
});

test("Aplicar writes the chosen photo into the selected rows as a pending edit", () => {
  const saved: ProductFormSubmission[] = [];
  const { container } = open({ onSave: (submission) => saved.push(submission) });
  tickRojo();
  click(photoButton());
  click(radios()[2]);
  expect(radios()[2].getAttribute("aria-checked")).toBe("true");
  click(find("Aplicar", chooser()));
  expect(dialog()).toBeNull();
  // The selection stays, the three Rojo rows show the photo and nothing else changed.
  expect(find("Cambiar foto")).toBeDefined();
  expect(row("S / Rojo").querySelector("img")?.getAttribute("src")).toBe("https://img.test/1.png");
  expect(row("S / Azul").querySelector("img")).toBeNull();
  click(find(/^Guardar/, container));
  expect(saved[0].draft.rows.filter((candidate) => candidate.photoId === photoId(1)).map((candidate) => candidate.combination[Object.keys(candidate.combination)[1]])).toHaveLength(3);
  expect(saved[0].draft.rows.filter((candidate) => candidate.photoId !== null)).toHaveLength(3);
});

test("does not offer uploading, failed or marked photos and keeps their numbers", () => {
  const { container } = open({}, blusa(3));
  click(find("Quitar la foto 2 de 3"));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(["x"], "nueva.png", { type: "image/png" });
  act(() => { Object.defineProperty(input, "files", { value: [file], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  click(photoButton());
  expect(radios().map((radio) => radio.getAttribute("aria-label"))).toEqual(["Sin foto", "Foto 1 de 4, principal", "Foto 3 de 4"]);
});

test("disables Aplicar until a choice when the selected rows differ", () => {
  open({}, blusa(4, { "S / Rojo": photoId(1), "M / Rojo": photoId(2) }));
  tickRojo();
  click(photoButton());
  expect(radios().every((radio) => radio.getAttribute("aria-checked") === "false")).toBe(true);
  expect((find("Aplicar", chooser()) as HTMLButtonElement).disabled).toBe(true);
  click(radios()[0]);
  expect((find("Aplicar", chooser()) as HTMLButtonElement).disabled).toBe(false);
});

test("preselects the shared photo, and Sin foto when all selected rows have none", () => {
  open({}, blusa(4, { "S / Rojo": photoId(1), "M / Rojo": photoId(1), "L / Rojo": photoId(1) }));
  tickRojo();
  click(photoButton());
  expect(radios().map((radio) => radio.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "false", "false"]);
  expect((find("Aplicar", chooser()) as HTMLButtonElement).disabled).toBe(false);
  click(find("Cancelar", chooser()));
  tickRojo();
  ["S / Azul", "M / Azul"].forEach(select);
  click(photoButton());
  expect(radios()[0].getAttribute("aria-checked")).toBe("true");
});

test("explains there are no photos to choose with only Cerrar", () => {
  const { container } = open({}, blusa(0));
  expect(container.querySelector("section[aria-labelledby=price-stock-heading] li img")).toBeNull();
  tickRojo();
  click(photoButton());
  expect(chooser().textContent).toContain("Este producto no tiene fotos para elegir. Agrégalas en «Fotos».");
  expect(radios()).toHaveLength(0);
  expect(find("Aplicar", chooser())).toBeUndefined();
  click(find("Cerrar", chooser()));
  expect(dialog()).toBeNull();
});

test("says to wait when every photo is still uploading", () => {
  const { container } = open({}, blusa(0));
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  act(() => { Object.defineProperty(input, "files", { value: [new File(["x"], "a.png", { type: "image/png" })], configurable: true }); input.dispatchEvent(new Event("change", { bubbles: true })); });
  tickRojo();
  click(photoButton());
  expect(chooser().textContent).toContain("Espera a que terminen de subir las fotos o agrega otras en «Fotos».");
  expect(find("Aplicar", chooser())).toBeUndefined();
});

test("hides the bulk line with a single selected variant", () => {
  open();
  select("S / Rojo");
  click(photoButton());
  expect(chooser().textContent).toContain("Para S / Rojo");
  expect(chooser().textContent).not.toContain("Aplicar a las");
  click(find("Cancelar", chooser()));
  select("M / Rojo");
  select("L / Rojo");
  click(photoButton());
  expect(chooser().textContent).toContain("Para 3 variantes");
  expect(chooser().textContent).toContain("Aplicar a las 3 seleccionadas.");
});

test("Cancelar closes without changing the rows", () => {
  open();
  tickRojo();
  click(photoButton());
  click(radios()[3]);
  click(find("Cancelar", chooser()));
  expect(dialog()).toBeNull();
  expect(document.querySelector("section[aria-labelledby=price-stock-heading] li img")).toBeNull();
});
