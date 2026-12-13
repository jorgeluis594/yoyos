// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createRoutesStub } from "react-router";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { storefrontThemeIds, type StorefrontThemeId } from "@core/src/features/store-appearance/domain/private-store-themes";
import resources from "@core/app/locales";
import StoreAppearancePreview from "@core/app/routes/store-appearance-preview";
import type { HomeLayoutProps } from "@core/app/storefront/layout-types";
import type { PreviewCard, StorePreviewMessage } from "@core/app/components/store-preview/store-preview-schemas";

// The real registry, with each theme's home marked so the test can tell which layout the route mounted.
vi.mock("@core/app/storefront/layouts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@core/app/storefront/layouts")>();
  const marked = Object.fromEntries(storefrontThemeIds.map((theme) => {
    const Home = actual.storefrontLayouts[theme].home;
    return [theme, { ...actual.storefrontLayouts[theme], home: (props: HomeLayoutProps) => <div data-layout={theme}><Home {...props} /></div> }];
  }));
  return { ...actual, storefrontLayouts: marked };
});

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const card = (name: string, soldOut = false): PreviewCard => ({ id: name, name, imageUrl: null, price: { kind: "single", amount: { amount: 10, currency: "PEN" } }, soldOut });
const draft = (theme: StorefrontThemeId, catalog: StorePreviewMessage["catalog"]): StorePreviewMessage =>
  ({ type: "store-appearance:update", appearance: { logoUrl: null, theme }, surface: "catalog", state: "review", catalog });

let root: Root | undefined;
let container: HTMLElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); localStorage.clear(); });

async function mount(language: "es" | "pt" = "es") {
  const instance = language === "es" ? i18n : createInstance();
  if (language !== "es") await instance.use(initReactI18next).init({ lng: language, fallbackLng: "es", resources });
  const Stub = createRoutesStub([{ path: "/", Component: StoreAppearancePreview, loader: () => ({ companyName: "Lima Studio", paymentMethods: [] }) }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={instance}><Stub initialEntries={["/"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(document.documentElement.dataset.storePreview).toBe("ready"));
}
async function send(message: StorePreviewMessage) {
  await act(async () => { window.dispatchEvent(new MessageEvent("message", { data: message, origin: window.location.origin, source: window })); });
}

test("the preview home has no link, form or live cart button and keeps the inert hidden wrapper", async () => {
  await mount();
  await send(draft("noche", { kind: "products", cards: [card("Polo"), card("Casaca")] }));
  const wrapper = container.querySelector("[data-slot=catalog-preview]")!;
  expect(wrapper.getAttribute("aria-hidden")).toBe("true");
  expect(wrapper.hasAttribute("inert")).toBe(true);
  expect(wrapper.querySelector("a, form")).toBeNull();
  expect(wrapper.querySelector("input")?.getAttribute("tabindex")).toBe("-1");
  expect(wrapper.querySelector("[data-store-part=cart-button]")?.getAttribute("tabindex")).toBe("-1");
  expect(wrapper.textContent).toContain("Lima Studio");
  expect(wrapper.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(2);
  expect(wrapper.querySelector("[data-card-placeholder], [data-slot=card-placeholder]")).toBeNull();
  for (const part of ["header", "catalog-search", "catalog-card-photo", "product-name", "price"]) expect(wrapper.querySelector(`[data-store-part="${part}"]`)).not.toBeNull();
});

test("the preview cart face stands for the first product that is not sold out and shows no units when all are", async () => {
  await mount();
  const units = () => container.querySelector("[data-store-part=cart-button]")?.getAttribute("aria-label");
  await send(draft("noche", { kind: "products", cards: [card("Polo", true), card("Casaca")] }));
  expect(units()).toBe("Carrito, 1 unidad");
  await send(draft("noche", { kind: "products", cards: [card("Polo", true), card("Casaca", true)] }));
  expect(units()).toBe("Carrito, 0 unidades");
  await send(draft("noche", { kind: "loading" }));
  expect(units()).toBe("Carrito, 0 unidades");
  await send(draft("noche", { kind: "samples" }));
  expect(units()).toBe("Carrito, 1 unidad");
});

test("the preview writes nothing to the buyer cart storage", async () => {
  await mount();
  await send(draft("classic", { kind: "products", cards: [card("Polo")] }));
  await send(draft("classic", { kind: "samples" }));
  expect(localStorage.length).toBe(0);
});

test("the preview while cards load shows the placeholders and the loading text in the editor language", async () => {
  await mount("pt");
  await send(draft("boutique", { kind: "loading" }));
  expect(container.querySelectorAll('[data-slot="card-placeholder"]')).toHaveLength(3);
  expect(container.querySelector('[data-store-part="catalog-card"]')).toBeNull();
  expect(container.textContent).toContain(i18n.getFixedT("pt")("storePreview.loading"));
  expect(container.textContent).not.toContain(i18n.getFixedT("es")("storePreview.loading"));
});

test("the editor preview mounts the home layout of the draft theme and switches when the draft theme changes", async () => {
  await mount();
  await send(draft("antojo", { kind: "samples" }));
  expect(container.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(3);
  expect(container.textContent).toContain("Producto de ejemplo");
  expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("antojo");
  expect(container.querySelector("[data-store-theme-id]")?.getAttribute("data-store-theme-id")).toBe("antojo");
  await send(draft("suave", { kind: "samples" }));
  expect(container.querySelectorAll("[data-layout]")).toHaveLength(1);
  expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("suave");
  expect(container.querySelector("[data-store-theme-id]")?.getAttribute("data-store-theme-id")).toBe("suave");
});

test("accepts the private theme in the preview message and mounts its home layout", async () => {
  await mount();
  await send(draft("rosa", { kind: "samples" }));
  expect(container.querySelector("[data-layout]")?.getAttribute("data-layout")).toBe("rosa");
  expect(container.querySelector("[data-store-theme-id]")?.getAttribute("data-store-theme-id")).toBe("rosa");
  expect(container.querySelectorAll('[data-store-part="catalog-card"]')).toHaveLength(3);
});
