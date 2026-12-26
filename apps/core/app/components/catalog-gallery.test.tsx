// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test } from "vitest";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { MemoryRouter } from "react-router";
import resources from "@core/app/locales";
import { storefrontThemeIds } from "@core/src/features/store-appearance/domain/private-store-themes";
import { CatalogGallery, lightboxColors } from "@core/app/components/catalog-gallery";
import { CatalogShell } from "@core/app/components/catalog-sections";
import { storefrontLayouts } from "@core/app/storefront/layouts";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import type { CatalogProduct } from "@core/src/features/products/domain/catalog-product";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const sameSize = (photoUrls: readonly string[]) => photoUrls.map((url) => ({ smallUrl: url, largeUrl: url }));
const urls = (count: number) => Array.from({ length: count }, (_, index) => `https://img.test/photo-${index + 1}.jpg`);
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

const galleryElement = (photoUrls: string[], theme: (typeof storefrontThemeIds)[number], jumpTo?: number | null) =>
  <I18nextProvider i18n={i18n}><MemoryRouter><CatalogShell appearance={{ logoUrl: null, theme }} storeName="Moda Lucía">
    <CatalogGallery name="Polo básico" photos={sameSize(photoUrls)} jumpTo={jumpTo} />
  </CatalogShell></MemoryRouter></I18nextProvider>;
async function mount(photoUrls: string[], theme: (typeof storefrontThemeIds)[number] = "classic") {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(galleryElement(photoUrls, theme)));
}
/** The product page of a theme, through the registry, with a static purchase: only the gallery's markup matters here. */
async function mountProductLayout(photoUrls: string[], theme: (typeof storefrontThemeIds)[number]) {
  const Product = storefrontLayouts[theme].product;
  const product = { id: "p1", name: "Polo básico", description: null, photos: sameSize(photoUrls), price: { kind: "single", amount: { amount: 45, currency: "PEN" } }, soldOut: false, attributes: [], categories: [], variants: [] } as unknown as CatalogProduct;
  const purchase = { selection: {}, select: () => {}, variant: null, quantity: 1, max: 0, setQuantity: () => {}, add: () => {}, notice: { text: "", id: 0 } };
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><MemoryRouter><Product data={{ store: { name: "Moda Lucía", appearance: { logoUrl: null, theme } }, product, content: null, paymentMethods: null }} companyId="c1" purchase={purchase} /></MemoryRouter></I18nextProvider>));
}
const part = (name: string) => container.querySelector<HTMLElement>(`[data-store-part="${name}"]`);
const parts = (name: string) => [...container.querySelectorAll<HTMLElement>(`[data-store-part="${name}"]`)];
const thumbnails = () => parts("catalog-gallery-thumbnail");
const largeButton = () => container.querySelector<HTMLButtonElement>('[data-store-part="catalog-gallery-large"] button:not([tabindex="-1"])')!;
const lightbox = () => part("catalog-lightbox");
const named = (name: string) => [...(lightbox() ?? container).querySelectorAll("button")].find((button) => button.getAttribute("aria-label") === name);
const indicator = () => lightbox()?.querySelector('[role="status"]')?.textContent;
// Radix hands focus back in a timeout once the dialog unmounts, so every action waits one task.
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = async (element: Element) => { await act(async () => { (element as HTMLElement).focus(); (element as HTMLElement).click(); }); await settle(); };
const key = async (target: Element, name: string, init: KeyboardEventInit = {}) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init })); });
  await settle();
};
const pointer = (target: Element, type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x: number, y: number) =>
  act(async () => { target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y })); });
const scrollTo = (track: HTMLElement, index: number, width = 300) => act(async () => {
  Object.defineProperty(track, "clientWidth", { configurable: true, value: width });
  track.scrollLeft = index * width;
  track.dispatchEvent(new Event("scroll"));
});

describe("catalog gallery", () => {
  const rerender = (photoUrls: string[], jumpTo: number | null) => act(async () => root!.render(galleryElement(photoUrls, "classic", jumpTo)));
  const shownSources = () => [...container.querySelectorAll<HTMLElement>('[data-store-part="catalog-gallery-large"]')].filter((slide) => slide.getAttribute("aria-hidden") !== "true")
    .map((slide) => slide.querySelector("img")?.getAttribute("src"));

  test("shows the jump target large without reordering thumbnails", async () => {
    const photoUrls = urls(4);
    await mount(photoUrls);
    await rerender(photoUrls, 2);
    expect(shownSources()).toEqual([photoUrls[2]]);
    expect(largeButton().getAttribute("aria-label")).toBe("Ver foto 3 de 4");
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-label"))).toEqual(["Ver foto 1 de 4", "Ver foto 2 de 4", "Ver foto 3 de 4", "Ver foto 4 de 4"]);
    expect(thumbnails()[2].getAttribute("aria-current")).toBe("true");
  });

  test("returns to the primary when the target becomes none", async () => {
    const photoUrls = urls(4);
    await mount(photoUrls);
    await rerender(photoUrls, 2);
    await rerender(photoUrls, null);
    expect(shownSources()).toEqual([photoUrls[0]]);
  });

  test("stays on the swiped photo when the target does not change", async () => {
    const photoUrls = urls(4);
    await mount(photoUrls);
    await rerender(photoUrls, 2);
    await scrollTo(part("catalog-gallery-track")!, 1);
    expect(shownSources()).toEqual([photoUrls[1]]);
    await rerender(photoUrls, 2);
    expect(shownSources()).toEqual([photoUrls[1]]);
  });

  test("names thumbnails Ver foto N de T without a value", async () => {
    await mount(urls(3));
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-label"))).toEqual(["Ver foto 1 de 3", "Ver foto 2 de 3", "Ver foto 3 de 3"]);
  });

  test("with two or more photos the gallery shows the primary large and every photo, primary included, as a thumbnail in saved order", async () => {
    const photoUrls = urls(3);
    await mount(photoUrls);
    // The primary frame fires load, which releases the thumbnails.
    await act(async () => { part("catalog-product-photo")!.querySelector("img")!.dispatchEvent(new Event("load")); });
    expect(thumbnails().map((thumb) => thumb.querySelector("img")!.getAttribute("src"))).toEqual(photoUrls);
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-label"))).toEqual(["Ver foto 1 de 3", "Ver foto 2 de 3", "Ver foto 3 de 3"]);
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-current"))).toEqual(["true", null, null]);
    expect(largeButton().getAttribute("aria-label")).toBe("Ver foto 1 de 3");
    expect(largeButton().querySelector("img")!.getAttribute("src")).toBe(photoUrls[0]);
    expect(lightbox()).toBeNull();
  });

  test("clicking a thumbnail opens the full-screen lightbox on that photo", async () => {
    await mount(urls(3));
    await click(thumbnails()[1]);
    expect(lightbox()).not.toBeNull();
    expect(indicator()).toBe("2 de 3");
    expect(document.activeElement && lightbox()!.contains(document.activeElement)).toBe(true);
  });

  test("clicking the large photo, or pressing Enter on it, opens the lightbox on it", async () => {
    await mount(urls(3));
    await click(largeButton());
    expect(indicator()).toBe("1 de 3");
    await click(named("Cerrar")!);
    expect(lightbox()).toBeNull();
    // Enter on a native button activates it through its click.
    expect(largeButton().tagName).toBe("BUTTON");
    expect(largeButton().type).toBe("button");
    await click(largeButton());
    expect(lightbox()).not.toBeNull();
  });

  test("scrolling the page track to the third photo moves aria-current to its thumbnail and the large photo opens the lightbox on it", async () => {
    await mount(urls(3));
    await scrollTo(part("catalog-gallery-track")!, 2);
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-current"))).toEqual([null, null, "true"]);
    expect(largeButton().getAttribute("aria-label")).toBe("Ver foto 3 de 3");
    await click(largeButton());
    expect(indicator()).toBe("3 de 3");
  });

  test("the lightbox content covers the whole viewport and fits the photo without cropping", async () => {
    await mount(urls(3));
    await click(thumbnails()[0]);
    const content = lightbox()!;
    expect(content.style.width).toBe("100dvw");
    expect(content.style.height).toBe("100dvh");
    expect(content.style.overscrollBehavior).toBe("contain");
    const photos = [...content.querySelectorAll("img")];
    expect(photos).toHaveLength(3);
    for (const photo of photos) {
      expect(photo.className).toContain("object-contain");
      expect(photo.className).not.toContain("object-cover");
    }
  });

  test("the lightbox moves with arrow keys and buttons and announces 2 de 5", async () => {
    await mount(urls(5));
    await click(thumbnails()[1]);
    expect(indicator()).toBe("2 de 5");
    expect(lightbox()!.querySelector('[role="status"]')!.getAttribute("aria-live")).toBe("polite");
    await key(document.activeElement!, "ArrowRight");
    expect(indicator()).toBe("3 de 5");
    await key(document.activeElement!, "ArrowLeft");
    expect(indicator()).toBe("2 de 5");
    await click(named("Foto siguiente")!);
    expect(indicator()).toBe("3 de 5");
    await click(named("Foto anterior")!);
    await click(named("Foto anterior")!);
    expect(indicator()).toBe("1 de 5");
    await key(document.activeElement!, "ArrowLeft");
    expect(indicator()).toBe("1 de 5");
  });

  test("the lightbox traps focus, closes with Esc and with Cerrar, and returns focus to the opener", async () => {
    await mount(urls(3));
    const outside = document.body.appendChild(document.createElement("button"));
    const opener = thumbnails()[2];
    await click(opener);
    expect(lightbox()!.getAttribute("role")).toBe("dialog");
    expect(lightbox()!.getAttribute("aria-labelledby")).not.toBeNull();
    expect(document.getElementById(lightbox()!.getAttribute("aria-labelledby")!)!.textContent).toBe("Fotos de Polo básico");
    await act(async () => { outside.focus(); });
    expect(lightbox()!.contains(document.activeElement)).toBe(true);
    const tabbable = [...lightbox()!.querySelectorAll<HTMLElement>("button")];
    await act(async () => { tabbable.at(-1)!.focus(); });
    await key(tabbable.at(-1)!, "Tab");
    expect(lightbox()!.contains(document.activeElement)).toBe(true);
    await key(document.activeElement!, "Escape");
    expect(lightbox()).toBeNull();
    expect(document.activeElement).toBe(opener);
    await click(largeButton());
    await click(named("Cerrar")!);
    expect(lightbox()).toBeNull();
    expect(document.activeElement).toBe(largeButton());
    outside.remove();
  });

  test("Foto siguiente and Foto anterior keep focus inside the dialog at the ends and the arrow keys keep working", async () => {
    await mount(urls(3));
    await click(thumbnails()[1]);
    const next = named("Foto siguiente") as HTMLButtonElement;
    await click(next);
    expect(indicator()).toBe("3 de 3");
    // At the last photo the button stays enabled and focused; a disabled button would drop focus to body.
    expect(next.disabled).toBe(false);
    expect(next.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(next);
    await click(next);
    expect(indicator()).toBe("3 de 3");
    await key(document.activeElement!, "ArrowLeft");
    expect(indicator()).toBe("2 de 3");
    const previous = named("Foto anterior") as HTMLButtonElement;
    await click(previous);
    await click(previous);
    expect(indicator()).toBe("1 de 3");
    expect(previous.disabled).toBe(false);
    expect(document.activeElement).toBe(previous);
    await key(document.activeElement!, "ArrowRight");
    expect(indicator()).toBe("2 de 3");
  });

  test("closing a lightbox opened from the large photo returns focus to the large photo now shown", async () => {
    await mount(urls(3));
    await click(largeButton());
    await key(document.activeElement!, "ArrowRight");
    await key(document.activeElement!, "ArrowRight");
    await key(document.activeElement!, "Escape");
    expect(lightbox()).toBeNull();
    expect(thumbnails().map((thumb) => thumb.getAttribute("aria-current"))).toEqual([null, null, "true"]);
    expect(largeButton().getAttribute("aria-label")).toBe("Ver foto 3 de 3");
    expect(document.activeElement).toBe(largeButton());
  });

  test("the page track keeps vertical scrolling over the large photo and the lightbox track pans horizontally only", async () => {
    await mount(urls(3));
    expect(part("catalog-gallery-track")!.style.touchAction).toBe("");
    await click(thumbnails()[0]);
    expect(part("catalog-lightbox-track")!.style.touchAction).toBe("pan-x");
  });

  test("a click on the scrim around the photo closes the lightbox and a click on the photo does not", async () => {
    await mount(urls(3));
    await click(thumbnails()[0]);
    await click(lightbox()!.querySelector("img")!);
    expect(lightbox()).not.toBeNull();
    await click(lightbox()!.querySelector('[data-store-part="catalog-lightbox-slide"]')!);
    expect(lightbox()).toBeNull();
  });

  test("a pointer drag down over the threshold closes the lightbox", async () => {
    await mount(urls(3));
    await click(thumbnails()[0]);
    const track = part("catalog-lightbox-track")!;
    await pointer(track, "pointerdown", 100, 100);
    await pointer(track, "pointermove", 104, 150);
    await pointer(track, "pointerup", 104, 150);
    expect(lightbox()).not.toBeNull();
    await pointer(track, "pointerdown", 100, 100);
    await pointer(track, "pointermove", 104, 220);
    await pointer(track, "pointerup", 104, 220);
    expect(lightbox()).toBeNull();
  });

  test("the lightbox track pans horizontally only and a cancelled pointer drag does not close it", async () => {
    await mount(urls(3));
    await click(thumbnails()[0]);
    const track = part("catalog-lightbox-track")!;
    expect(track.style.touchAction).toBe("pan-x");
    expect(track.style.overscrollBehavior).toBe("contain");
    await pointer(track, "pointerdown", 100, 100);
    await pointer(track, "pointermove", 100, 400);
    await pointer(track, "pointercancel", 100, 400);
    await pointer(track, "pointerup", 100, 400);
    expect(lightbox()).not.toBeNull();
    // A mostly horizontal drag is a swipe between photos, never a close.
    await pointer(track, "pointerdown", 100, 100);
    await pointer(track, "pointermove", 400, 200);
    await pointer(track, "pointerup", 400, 200);
    expect(lightbox()).not.toBeNull();
  });

  test("a product with one photo shows only the large photo as today, without a thumbnail row or swipe", async () => {
    const photoUrls = urls(1);
    await mount(photoUrls);
    expect(thumbnails()).toHaveLength(0);
    expect(part("catalog-gallery-track")).toBeNull();
    expect([...container.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual(photoUrls);
    expect(largeButton().getAttribute("aria-label")).toBe("Ver foto de Polo básico");
    const frame = part("catalog-product-photo")!;
    expect(frame.className).toContain("aspect-square");
    expect(frame.querySelector("img")!.className).toContain("object-cover");
  });

  test("a product with one photo opens the lightbox without navigation or indicator", async () => {
    await mount(urls(1));
    await click(largeButton());
    expect(lightbox()).not.toBeNull();
    expect(named("Foto anterior")).toBeUndefined();
    expect(named("Foto siguiente")).toBeUndefined();
    expect(lightbox()!.querySelector('[role="status"]')).toBeNull();
    expect(part("catalog-lightbox-track")!.style.touchAction).toBe("none");
    await key(document.activeElement!, "ArrowRight");
    expect(lightbox()).not.toBeNull();
    await pointer(part("catalog-lightbox-track")!, "pointerdown", 100, 100);
    await pointer(part("catalog-lightbox-track")!, "pointerup", 100, 260);
    expect(lightbox()).toBeNull();
  });

  test("a product without photos shows the neutral block and no lightbox", async () => {
    await mount([]);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(part("catalog-product-photo")!.textContent).toBe("P");
    expect(lightbox()).toBeNull();
  });

  test("mounts each theme's product layout from the registry, rosa included", async () => {
    for (const theme of storefrontThemeIds) {
      await mountProductLayout(urls(2), theme);
      expect(container.querySelector("[data-store-theme]")!.getAttribute("data-store-theme-id"), theme).toBe(theme);
      expect(part("catalog-gallery-large"), theme).not.toBeNull();
      expect(container.textContent, theme).toContain("Polo básico");
      act(() => root!.unmount());
      container.remove();
    }
  });

  test("the gallery and lightbox apply no photo filter in any public or private theme", async () => {
    const filtering = /filter|grayscale|sepia|saturate|brightness|contrast-|blur|opacity|mix-blend/;
    for (const theme of storefrontThemeIds) {
      await mountProductLayout(urls(3), theme);
      await click(thumbnails()[1]);
      const scope = container.querySelector('[data-store-theme]')!;
      expect(scope.getAttribute("data-store-theme-id")).toBe(theme);
      const nodes = [...parts("catalog-product-photo"), ...thumbnails(), ...container.querySelectorAll("[data-store-part^='catalog-gallery'] *, [data-store-part^='catalog-lightbox'] *, [data-store-part^='catalog-lightbox']")];
      expect(nodes.length).toBeGreaterThan(10);
      for (const node of nodes) {
        expect(node.getAttribute("class") ?? "", `${theme} ${node.tagName}`).not.toMatch(filtering);
        expect((node as HTMLElement).style.filter, theme).toBe("");
        expect(node.getAttribute("style") ?? "", theme).not.toMatch(/store-thumb-filter/);
      }
      act(() => root!.unmount());
      container.remove();
    }
  });

  test("lightbox scrim and controls meet the catalog contrast floor", () => {
    const channel = (hex: string, start: number) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
    const contrast = (a: string, b: string) => { const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
    const { scrim, text, control, controlText, focus } = lightboxColors;
    expect(contrast(text, scrim), "indicator on scrim").toBeGreaterThanOrEqual(4.5);
    expect(contrast(controlText, control), "icon on control").toBeGreaterThanOrEqual(4.5);
    expect(contrast(control, scrim), "control boundary on scrim").toBeGreaterThanOrEqual(3);
    expect(contrast(focus, scrim), "focus ring on scrim").toBeGreaterThanOrEqual(3);
  });

  test("thumbnails are requested only after the primary photo has loaded or failed to load", async () => {
    const photoUrls = urls(3);
    await mount(photoUrls);
    const sources = () => thumbnails().map((thumb) => thumb.querySelector("img")?.getAttribute("src") ?? null);
    const primary = part("catalog-product-photo")!.querySelector("img")!;
    expect(primary.getAttribute("loading")).toBe("eager");
    expect(primary.getAttribute("fetchpriority")).toBe("high");
    expect(sources()).toEqual([null, null, null]);
    await act(async () => { primary.dispatchEvent(new Event("load")); });
    expect(sources()).toEqual(photoUrls);
    act(() => root!.unmount());
    container.remove();

    await mount(photoUrls);
    await act(async () => { part("catalog-product-photo")!.querySelector("img")!.dispatchEvent(new Event("error")); });
    expect(sources()).toEqual(photoUrls);
    // A broken primary shows the neutral block and never hides the other photos.
    expect(part("catalog-product-photo")!.textContent).toBe("P");
    expect(thumbnails()).toHaveLength(3);
  });

  test("slides other than the visible one load lazily in the page track and in the lightbox", async () => {
    await mount(urls(3));
    const slides = () => [...container.querySelectorAll<HTMLImageElement>('[data-store-part="catalog-gallery-track"] img')];
    expect(slides().map((img) => img.getAttribute("loading"))).toEqual(["eager", "lazy", "lazy"]);
    await click(thumbnails()[1]);
    const shown = [...lightbox()!.querySelectorAll("img")].map((img) => img.getAttribute("loading"));
    expect(shown).toEqual(["lazy", "eager", "lazy"]);
  });

  test("thumbnails load lazily after the large photo", async () => {
    await mount(urls(3));
    expect(thumbnails().every((thumb) => thumb.querySelector("img")!.getAttribute("loading") === "lazy")).toBe(true);
    expect(thumbnails().every((thumb) => !thumb.querySelector("img")!.getAttribute("src"))).toBe(true);
    await act(async () => { part("catalog-product-photo")!.querySelector("img")!.dispatchEvent(new Event("load")); });
    expect(thumbnails().map((thumb) => thumb.querySelector("img")!.getAttribute("src"))).toEqual(urls(3));
  });
});

describe("catalog gallery photo sizes", () => {
  test("the gallery shows the large size, its thumbnails the small one and the lightbox the original", async () => {
    const original = (n: number) => `https://img.test/photo-${n}`;
    const photos = [1, 2].map((n) => ({ smallUrl: sizedPhotoUrl(original(n), "small"), largeUrl: sizedPhotoUrl(original(n), "large") }));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root!.render(<I18nextProvider i18n={i18n}><MemoryRouter><CatalogShell appearance={{ logoUrl: null, theme: "classic" }} storeName="Moda Lucía">
      <CatalogGallery name="Polo básico" photos={photos} />
    </CatalogShell></MemoryRouter></I18nextProvider>));
    const sources = (elements: Element[]) => elements.map((element) => element.querySelector("img")!.getAttribute("src"));
    expect(sources(parts("catalog-gallery-large"))).toEqual(photos.map((photo) => photo.largeUrl));
    await act(async () => { part("catalog-product-photo")!.querySelector("img")!.dispatchEvent(new Event("load")); });
    expect(sources(thumbnails())).toEqual(photos.map((photo) => photo.smallUrl));
    await click(thumbnails()[1]!);
    expect([...lightbox()!.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([original(1), original(2)]);
  });
});
