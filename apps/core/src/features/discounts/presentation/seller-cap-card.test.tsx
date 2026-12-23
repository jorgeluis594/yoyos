// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, useLoaderData } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import type { SellerCap } from "@core/src/features/discounts/domain/seller-cap";
import { replyAction } from "@core/src/features/discounts/presentation/discount-actions";
import { SellerCapCard } from "@core/src/features/discounts/presentation/seller-cap-card";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

/** Types 20 over a cap of 10 and loses the answer; `stored` is what core has afterwards. */
async function saveWithLostAnswer(stored: SellerCap) {
  let cap: SellerCap = { percent: 10, version: 1 };
  const Stub = createRoutesStub([{
    path: "/discounts",
    Component: () => <SellerCapCard cap={useLoaderData<{ cap: SellerCap }>().cap} listPath="/discounts" />,
    loader: ({ request }) => new URL(request.url).searchParams.has("check") ? { check: true } : { cap },
    action: () => { cap = stored; return replyAction({ ok: false, code: "IN_DOUBT" }, 503); },
  }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/discounts"]} /></I18nextProvider>));
  const input = () => container.querySelector<HTMLInputElement>("#seller-cap")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), "20");
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { container.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  return input().value;
}

test("after a lost answer the cap shows what core has when nothing was written", async () => {
  expect(await saveWithLostAnswer({ percent: 10, version: 1 })).toBe("10");
});

test("after a lost answer the cap shows the value core did write", async () => {
  expect(await saveWithLostAnswer({ percent: 20, version: 2 })).toBe("20");
});
