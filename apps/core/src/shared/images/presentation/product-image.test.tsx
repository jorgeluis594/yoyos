// @vitest-environment jsdom
import { act } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { sizedPhotoUrl } from "@core/src/shared/images/application/photo-address";
import { ProductImage } from "@core/src/shared/images/presentation/product-image";
import { ProductThumbnail } from "@core/src/features/store-appearance/presentation/product-thumbnail";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const original = "https://img.example.test/key";
const small = sizedPhotoUrl(original, "small");

describe("ProductImage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement;
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

  function mount(element: React.ReactNode) {
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    act(() => root!.render(element));
  }
  const source = () => container.querySelector("img")?.getAttribute("src");
  const fail = () => act(() => { container.querySelector("img")!.dispatchEvent(new Event("error")); });

  test("a photo whose small address fails shows the original", () => {
    const onFailed = vi.fn();
    mount(<ProductImage url={small} alt="" onFailed={onFailed} />);
    expect(source()).toBe(small);
    fail();
    expect(source()).toBe(original);
    expect(onFailed).not.toHaveBeenCalled();
    act(() => root!.render(<ProductImage url={sizedPhotoUrl(original, "large")} alt="" />));
    expect(source()).toBe(sizedPhotoUrl(original, "large"));
  });

  test("a photo that failed before hydration shows the original", async () => {
    container = document.body.appendChild(document.createElement("div"));
    container.innerHTML = renderToString(<ProductImage url={small} alt="" />);
    vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(0);
    await act(async () => { root = hydrateRoot(container, <ProductImage url={small} alt="" />); });
    expect(source()).toBe(original);
  });

  test("when the original fails too, the product shows its initial", () => {
    mount(<ProductThumbnail name="taza" url={small} />);
    fail();
    expect(source()).toBe(original);
    fail();
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toBe("T");
  });

  test("a photo that is already the original is not requested twice", () => {
    const onFailed = vi.fn();
    mount(<ProductImage url={original} alt="" onFailed={onFailed} />);
    fail();
    expect(onFailed).toHaveBeenCalledOnce();
    expect(source()).toBe(original);
  });

  test("asks for nothing while it has no address", () => {
    const onFailed = vi.fn();
    mount(<ProductImage alt="" onFailed={onFailed} />);
    expect(container.querySelector("img")!.hasAttribute("src")).toBe(false);
    expect(onFailed).not.toHaveBeenCalled();
  });
});
