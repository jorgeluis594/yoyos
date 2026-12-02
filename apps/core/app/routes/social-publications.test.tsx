// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { PublicationWeeksJson } from "@core/src/features/social-publications/presentation/publication-weeks-json";
import { failedPayload, weeksPayload } from "@core/src/features/social-publications/presentation/publication-weeks-fixtures";

vi.mock("@core/src/composition/publication-weeks", () => ({ publicationWeeks: { read: vi.fn() } }));
const { default: SocialPublications } = await import("./social-publications");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

async function mount(loader: () => { weeks: Promise<PublicationWeeksJson> }) {
  const Stub = createRoutesStub([{ path: "/", Component: SocialPublications, loader }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>));
}
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const retry = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Reintentar"))!;

test("streams the weeks under Suspense: skeletons while pending, then the table", async () => {
  let resolve!: (value: PublicationWeeksJson) => void;
  await mount(() => ({ weeks: new Promise((done) => { resolve = done; }) }));
  expect(container.querySelector("h1")?.textContent).toBe("Publicaciones en redes");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Cargando tus números");
  expect(container.querySelector("table")).toBeNull();
  await act(async () => resolve(weeksPayload()));
  expect(container.querySelector("table")).not.toBeNull();
});

test("Reintentar revalidates the loader and replaces the error with the weeks", async () => {
  const loader = vi.fn()
    .mockReturnValueOnce({ weeks: Promise.resolve(failedPayload) })
    .mockReturnValueOnce({ weeks: Promise.resolve(weeksPayload()) });
  await mount(loader);
  await flush();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => retry().click());
  await flush();
  expect(loader).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector("table")).not.toBeNull();
});

test("a rejected stream shows the inline error, not the route error boundary", async () => {
  const rejected = Promise.reject(new Error("stream timeout"));
  rejected.catch(() => undefined); // the test's own handler; the screen must not need the route's
  await mount(() => ({ weeks: rejected }));
  await flush();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("No pudimos cargar tus números");
  expect(container.querySelector("h1")?.textContent).toBe("Publicaciones en redes");
});
