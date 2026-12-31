// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { VariantLabel, type LabelHandle } from "./variant-label";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

function printed(sku: string | null) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const handle = createRef<LabelHandle>();
  act(() => root.render(<VariantLabel ref={handle} productName="Polo básico" combination="L / Azul" sku={sku} />));
  const label = container.querySelector("#variant-label")!;
  return { label, handle: handle.current!, remove: () => { act(() => root.unmount()); container.remove(); } };
}

test("the printed label shows name, combination and SKU, and no QR", () => {
  const { label, remove } = printed("POLO-AZU-L");
  expect([...label.firstElementChild!.children].map((line) => line.textContent)).toEqual(["Polo básico", "L / Azul", "POLO-AZU-L"]);
  expect(label.querySelector("img, svg, canvas")).toBeNull();
  remove();
});

test("a label whose SKU does not fit is not printed", () => {
  const { label, handle, remove } = printed("POLO-AZUL-TALLA-L-TEMPORADA-VERANO-2026");
  expect(handle.fits()).toBe(true);
  // jsdom has no layout: the SKU line is given the sizes of a cut one.
  const skuLine = label.querySelector("div")!.lastElementChild!;
  Object.defineProperties(skuLine, { scrollHeight: { value: 40 }, clientHeight: { value: 30 } });
  expect(handle.fits()).toBe(false);
  remove();
});
