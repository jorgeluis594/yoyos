import { expect, test } from "vitest";
import { catalogGalleryPhotos } from "@core/src/features/catalog/presentation/gallery-photos";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";

const attribute = (name: string, ...values: string[]) => ({ name, values });
const photos = (value: string | null, ...urls: string[]) => urls.map((url) => ({ url, value }));
const shown = (option: string, value: string, ...photoUrls: string[]) => ({ option, value, photoUrls });
const product = (parts: Partial<Pick<CatalogProduct, "attributes" | "photoUrls" | "valuePhotos">>) =>
  ({ attributes: [attribute("Color", "Rojo", "Azul", "Negro"), attribute("Talla", "M")], photoUrls: ["G1", "G2"], valuePhotos: [shown("Color", "Rojo", "R1", "R2"), shown("Color", "Azul", "A1")], ...parts });

test("orders general photos then value photos when nothing is selected", () => {
  expect(catalogGalleryPhotos(product({}), {})).toEqual({ featuredKey: null, photos: [...photos(null, "G1", "G2"), ...photos("Rojo", "R1", "R2"), ...photos("Azul", "A1")] });
});

test("puts the selected value's photos first and keeps the rest in order", () => {
  expect(catalogGalleryPhotos(product({}), { Color: "Rojo" })).toEqual({ featuredKey: "Color\u0000Rojo", photos: [...photos("Rojo", "R1", "R2"), ...photos(null, "G1", "G2"), ...photos("Azul", "A1")] });
  expect(catalogGalleryPhotos(product({}), { Color: "Azul", Talla: "M" })).toEqual({ featuredKey: "Color\u0000Azul", photos: [...photos("Azul", "A1"), ...photos(null, "G1", "G2"), ...photos("Rojo", "R1", "R2")] });
});

test("features the first option in saved order whose selected value has photos", () => {
  const both = product({ valuePhotos: [shown("Color", "Rojo", "R1"), shown("Talla", "M", "M1")] });
  expect(catalogGalleryPhotos(both, { Color: "Rojo", Talla: "M" }).featuredKey).toBe("Color\u0000Rojo");
  const talla = product({ attributes: [attribute("Talla", "M"), attribute("Color", "Rojo")], valuePhotos: [shown("Talla", "M", "M1"), shown("Color", "Rojo", "R1")] });
  expect(catalogGalleryPhotos(talla, { Color: "Rojo", Talla: "M" }).featuredKey).toBe("Talla\u0000M");
  // Talla M has no photos here, so the featured value falls to Color.
  expect(catalogGalleryPhotos(product({}), { Color: "Rojo", Talla: "M" }).featuredKey).toBe("Color\u0000Rojo");
});

test("has no featured value when the selected values have no photos", () => {
  const result = catalogGalleryPhotos(product({}), { Color: "Negro", Talla: "M" });
  expect(result.featuredKey).toBeNull();
  expect(result.photos.map((photo) => photo.url)).toEqual(["G1", "G2", "R1", "R2", "A1"]);
});

test("starts with value photos when the product has no general photos", () => {
  const onlyValues = product({ photoUrls: [] });
  expect(catalogGalleryPhotos(onlyValues, {}).photos.map((photo) => photo.url)).toEqual(["R1", "R2", "A1"]);
  expect(catalogGalleryPhotos(onlyValues, { Color: "Azul" }).photos.map((photo) => photo.url)).toEqual(["A1", "R1", "R2"]);
});
