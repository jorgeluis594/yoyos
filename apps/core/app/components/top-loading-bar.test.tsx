// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, Link, Outlet } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { finishMs, showDelayMs, TopLoadingBar } from "@core/app/components/top-loading-bar";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.useRealTimers(); });

async function mount(nextPageReady: Promise<null>) {
  const Stub = createRoutesStub([{
    path: "/",
    Component: () => <><TopLoadingBar /><Outlet /></>,
    children: [
      { index: true, Component: () => <Link to="/next">Siguiente</Link> },
      { path: "next", loader: () => nextPageReady, Component: () => <p>Página siguiente</p> },
    ],
  }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>));
}
const bar = () => container.querySelector('[role="progressbar"]');
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

test("shows the bar while a slow page loads, then fills it and removes it once the page is ready", async () => {
  vi.useFakeTimers();
  let finish!: () => void;
  await mount(new Promise((resolve) => { finish = () => resolve(null); }));

  await act(async () => container.querySelector("a")!.click());
  expect(bar()).toBeNull();
  await advance(showDelayMs);
  expect(bar()?.getAttribute("data-state")).toBe("loading");
  expect(bar()?.getAttribute("aria-label")).toBe("Cargando página");

  await act(async () => finish());
  expect(container.textContent).toContain("Página siguiente");
  expect(bar()?.getAttribute("data-state")).toBe("done");
  await advance(finishMs);
  expect(bar()).toBeNull();
});

test("never shows the bar when the page loads faster than the delay", async () => {
  vi.useFakeTimers();
  await mount(Promise.resolve(null));

  await act(async () => container.querySelector("a")!.click());
  await advance(showDelayMs);
  expect(container.textContent).toContain("Página siguiente");
  expect(bar()).toBeNull();
});
