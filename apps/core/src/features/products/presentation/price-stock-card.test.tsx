// @vitest-environment jsdom
import { act } from "react";
import { afterEach, expect, test } from "vitest";
import { blusa, click, find, mountForm, photoId, unmount, type Mounted } from "@core/src/features/products/presentation/variant-photos-test-kit";

let mounted: Mounted | null = null;
afterEach(() => { if (mounted) unmount(mounted); mounted = null; });
const open = (product = blusa(5)) => { mounted = mountForm({}, product); return mounted; };
const row = (label: string) => [...document.querySelectorAll<HTMLElement>("li")].find((candidate) => candidate.querySelector(`[aria-label="Seleccionar ${label}"]`))!;
const named = (start: string) => find(new RegExp(`^${start.replace(/[/()]/g, "\\$&")}, `));

test("shows each row's chosen photo as a thumbnail only when the product has photos", () => {
  open(blusa(5, { "L / Rojo": photoId(1) }));
  const image = row("L / Rojo").querySelector("img")!;
  expect(image.getAttribute("src")).toBe("https://img.test/1.png");
  expect(image.getAttribute("loading")).toBe("lazy");
  expect(image.getAttribute("decoding")).toBe("async");
  expect(image.className).toContain("size-8");
  expect(row("S / Azul").querySelector("img")).toBeNull();
  expect(row("S / Azul").querySelector("[data-row-photo=none]")).not.toBeNull();
});

test("a product without photos shows no thumbnails and no empty squares", () => {
  open(blusa(0));
  expect(document.querySelector("[data-row-photo]")).toBeNull();
});

test("names a row Editar L / Rojo, foto 2 de 5", () => {
  open(blusa(5, { "L / Rojo": photoId(1) }));
  expect(named("Editar L / Rojo, foto 2 de 5")?.getAttribute("aria-label")?.replace(/\u00a0/g, " ")).toBe("Editar L / Rojo, foto 2 de 5, S/ 10.00, Agotado");
  expect(named("Editar S / Azul, sin foto elegida")).toBeDefined();
});

test("dims a row thumbnail whose photo is marked Se eliminará", () => {
  open(blusa(5, { "L / Rojo": photoId(1) }));
  click(find("Quitar la foto 2 de 5"));
  const image = row("L / Rojo").querySelector("img")!;
  expect(image.className).toContain("opacity-40");
  expect(named("Editar L / Rojo, foto 2 de 5, se eliminará al guardar")).toBeDefined();
});

test("strikes the thumbnail of a row marked Se eliminará with the row", () => {
  open(blusa(5, { "L / Rojo": photoId(1) }));
  click(find("Editar Color"));
  click(find("Quitar «Rojo»"));
  click(find("Listo"));
  expect(row("L / Rojo").querySelector("[data-row-photo]")?.hasAttribute("data-struck")).toBe(true);
  expect(row("L / Rojo").querySelector("img")?.className).toContain("opacity-40");
  expect(row("S / Azul").querySelector("[data-row-photo]")?.hasAttribute("data-struck")).toBe(false);
});

test("a row thumbnail that failed to load tries again when another photo is chosen", () => {
  open(blusa(5, { "L / Rojo": photoId(1) }));
  act(() => { row("L / Rojo").querySelector("img")!.dispatchEvent(new Event("error")); });
  expect(row("L / Rojo").querySelector("img")).toBeNull();
  click(named("Editar L / Rojo"));
  click(find("Cambiar foto"));
  click(find("Foto 3 de 5"));
  click(find("Aplicar", document.querySelector("[role=dialog]")!));
  expect(row("L / Rojo").querySelector("img")?.getAttribute("src")).toBe("https://img.test/2.png");
});
