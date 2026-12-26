// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { addToCart, emptyCart, maxCartLines, readCart, writeCart } from "@core/app/lib/catalog-cart-storage";
import { useProductPurchase, type ProductPurchase } from "@core/app/storefront/use-product-purchase";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const companyId = "00000000-0000-4000-8000-000000000001";
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const product = {
  id: "00000000-0000-4000-8000-0000000000a1", name: "Polo básico", description: null, photos: [], price: { kind: "single", amount: pen(45) }, soldOut: false, categories: [],
  attributes: [{ name: "Talla", values: ["M", "L"] }],
  variants: [{ id: "00000000-0000-4000-8000-0000000000b1", attributes: { Talla: "M" }, price: pen(45), maxQuantity: 3, volumePrices: [{ minQuantity: 2, unitPrice: pen(40) }] }, { id: "00000000-0000-4000-8000-0000000000b2", attributes: { Talla: "L" }, price: pen(49), maxQuantity: 5, volumePrices: [] }],
} as unknown as CatalogProduct;
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "pt", fallbackLng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
let purchase: ProductPurchase;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); localStorage.clear(); });

async function mount(shown: CatalogProduct = product) {
  function Probe() { purchase = useProductPurchase(companyId, shown); return null; }
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Probe /></I18nextProvider>));
}
const line = (variant: CatalogProduct["variants"][number], quantity: number) => ({ variantId: variant.id, productId: product.id, quantity, price: variant.price,
  productName: product.name, attributes: { ...variant.attributes }, imageUrl: null, volumePrices: [...variant.volumePrices], promotions: [] });

test("useProductPurchase adds the selected variant with the clamped quantity and its tiers and resets the quantity to one", async () => {
  await mount();
  act(() => purchase.select("Talla", "M"));
  act(() => purchase.setQuantity(5));
  expect(purchase.quantity).toBe(3);
  act(() => purchase.add());
  expect(readCart(companyId).lines.map((entry) => [entry.variantId, entry.quantity, entry.volumePrices])).toEqual([[product.variants[0]!.id, 3, [{ minQuantity: 2, unitPrice: pen(40) }]]]);
  expect(purchase.quantity).toBe(1);
  expect(purchase.notice.text).toBe("Agregado al carrito");
});

test("useProductPurchase reports the line limit and the max-in-cart cases without writing the cart", async () => {
  let full = emptyCart();
  for (let index = 0; index < maxCartLines; index++) {
    const result = addToCart(full, { ...line(product.variants[1]!, 1), variantId: crypto.randomUUID() }, 5);
    if (result.kind === "added") full = result.cart;
  }
  writeCart(companyId, full);
  await mount();
  act(() => purchase.select("Talla", "M"));
  act(() => purchase.add());
  expect(purchase.notice.text).toBe(`Tu carrito ya tiene ${maxCartLines} productos distintos`);
  expect(readCart(companyId)).toEqual(full);
  act(() => root!.unmount());
  container.remove();
  localStorage.clear();
  const atMax = addToCart(emptyCart(), line(product.variants[0]!, 3), 3);
  if (atMax.kind !== "added") throw new Error("setup");
  writeCart(companyId, atMax.cart);
  await mount();
  act(() => purchase.select("Talla", "M"));
  act(() => purchase.add());
  expect(purchase.notice.text).toBe("Ya tienes el máximo disponible en tu carrito");
  expect(readCart(companyId)).toEqual(atMax.cart);
});

test("useProductPurchase clears the notice when an option is selected", async () => {
  await mount();
  act(() => purchase.select("Talla", "M"));
  act(() => purchase.add());
  expect(purchase.notice.text).not.toBe("");
  const before = purchase.notice.id;
  act(() => purchase.select("Talla", "L"));
  expect(purchase.notice.text).toBe("");
  expect(purchase.notice.id).toBeGreaterThan(before);
});

test("adding to the cart saves the small photo of the chosen variant", async () => {
  const photo = (name: string) => ({ smallUrl: `https://img.test/${name}-small.jpg`, largeUrl: `https://img.test/${name}-large.jpg` });
  await mount({ ...product, photos: [photo("first"), photo("second")], variants: product.variants.map((variant, index) => ({ ...variant, photoIndex: 1 - index })) });
  act(() => purchase.select("Talla", "M"));
  act(() => purchase.add());
  expect(readCart(companyId).lines[0]?.imageUrl).toBe("https://img.test/second-small.jpg");
});
