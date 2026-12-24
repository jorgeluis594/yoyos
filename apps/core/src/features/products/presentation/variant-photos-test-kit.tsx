import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Link, RouterProvider } from "react-router";
import { vi } from "vitest";
import resources from "@core/app/locales";
import { draftFromProduct } from "@shared/product-variants";
import type { ProductDetailResponse } from "@shared/contracts/products";
import { ProductForm, type ProductFormProps } from "@core/src/features/products/presentation/product-form";
import { withQueries } from "@core/tests/render-with-queries";

/** Shared fixtures and mounting for the tests of the variants table's chosen photo (thumbnails, chooser, form). */
export const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
export const talla = id(1), color = id(2);
const sizes = [["S", id(3)], ["M", id(4)], ["L", id(5)]] as const;
const colors = [["Negro", id(6)], ["Azul", id(7)], ["Rojo", id(8)]] as const;
export const photoId = (index: number) => id(200 + index);
export const savedPhotos = (count: number) => Array.from({ length: count }, (_, index) => ({ id: photoId(index), url: `https://img.test/${index}.png` }));

/** «Blusa» with Talla × Color (nine variants, «S / Negro» … «L / Rojo»); `chosen` gives a variant's photo by its label. */
export function blusa(photoCount: number, chosen: Readonly<Record<string, string>> = {}): ProductDetailResponse["product"] {
  return {
    id: id(50), name: "Blusa", description: null, hidden: false, photos: savedPhotos(photoCount), currency: "PEN", qrCode: id(51),
    createdAt: "2026-10-26T00:00:00.000Z", updatedAt: "2026-10-26T00:00:00.000Z", structureVersion: 1, categories: [],
    options: [
      { id: talla, name: "Talla", values: sizes.map(([name, value]) => ({ id: value, name })) },
      { id: color, name: "Color", values: colors.map(([name, value]) => ({ id: value, name })) },
    ],
    variants: sizes.flatMap(([size, sizeId], row) => colors.map(([name, colorId], column) => ({
      id: id(100 + row * 3 + column), combination: [{ optionId: talla, valueId: sizeId }, { optionId: color, valueId: colorId }], sku: null,
      salePrice: money(10), purchasePrice: null, volumePrices: [], qrCode: id(150 + row * 3 + column), status: "active" as const, stock: 0, hasOrders: false,
      photoId: chosen[`${size} / ${name}`] ?? null,
    }))),
  };
}

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

export type Mounted = Readonly<{ container: HTMLDivElement; root: Root; router: ReturnType<typeof createMemoryRouter> }>;

export function mountForm(props: Partial<ProductFormProps>, product: ProductDetailResponse["product"] = blusa(4)): Mounted {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: vi.fn(() => "blob:preview"), revokeObjectURL: vi.fn() }));
  Element.prototype.scrollIntoView = vi.fn();
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const router = createMemoryRouter([
    { path: "/products/new", element: <><ProductForm currency="PEN" cancelTo="/products" pending={false} onSave={() => undefined} draft={draftFromProduct(product)} photos={product.photos} variantActions={{ product, action: (variantId) => `/products/${product.id}/variants/${variantId}` }} {...props} /><Link to="/products">Salir</Link></> },
    { path: "/products", element: <p>Lista</p> },
  ], { initialEntries: ["/products/new"] });
  act(() => root.render(withQueries(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>)));
  return { container, root, router };
}

export const unmount = ({ container, root }: Mounted) => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); };
export const find = (name: string | RegExp, scope: ParentNode = document) => [...scope.querySelectorAll("button, [role=radio]")].find((candidate) => {
  const label = candidate.getAttribute("aria-label");
  return name instanceof RegExp ? name.test(candidate.textContent ?? "") || name.test(label ?? "") : candidate.textContent?.trim() === name || label === name;
}) as HTMLElement | undefined;
export const click = (element: Element | undefined) => { act(() => (element as HTMLElement).click()); };
export const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
