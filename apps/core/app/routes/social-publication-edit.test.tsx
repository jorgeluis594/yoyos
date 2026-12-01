// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import SocialPublicationEdit, { ErrorBoundary } from "@core/app/routes/social-publication-edit";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { vi.unstubAllGlobals(); act(() => root.unmount()); container.remove(); });

async function show(loader: () => unknown) {
  const router = createMemoryRouter([{ path: "/es-PE/social-publications/:publicationId", element: <SocialPublicationEdit />, ErrorBoundary, loader }], { initialEntries: ["/es-PE/social-publications/p1"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
}
const base = "/es-PE/social-publications";

test("the edit loader's unknown id shows Esta publicación ya no existe with Volver a publicaciones", async () => {
  await show(() => ({ publication: null, base, page: 2, today: "2026-12-01" }));
  expect(container.textContent).toContain("Esta publicación ya no existe.");
  expect(container.querySelector("a")!.getAttribute("href")).toBe(`${base}?page=2`);
  expect(container.querySelector("form")).toBeNull();
});

test("the edit page shows No pudimos cargar la publicación with Reintentar when its load fails", async () => {
  await show(() => { throw new Response("down", { status: 503 }); });
  expect(container.textContent).toContain("No pudimos cargar la publicación.");
  expect(container.textContent).toContain("Reintentar");
  expect(container.textContent).not.toContain("Esta publicación ya no existe.");
});

test("the edit page opens the form with every saved value and Guardar cambios disabled", async () => {
  await show(() => ({ base, page: 1, today: "2026-12-01", publication: {
    id: "00000000-0000-4000-8000-000000000001", channel: "tiktok", contentType: "live", startedAt: "2026-12-01T01:00:00.000Z", startedOn: "2026-11-30", startedTime: "20:00",
    durationMinutes: 90, viewCount: 1200, saveCount: null, shareCount: null, products: [{ id: "00000000-0000-4000-8000-0000000000b1", name: "Casaca Denver" }],
    createdAt: "2026-12-01T14:00:00.000Z", updatedAt: "2026-12-01T14:00:00.000Z",
  } }));
  const value = (field: string) => container.querySelector<HTMLInputElement>(`[data-field="${field}"]`)!.value;
  expect([value("day"), value("time"), value("hours"), value("minutes"), value("viewCount")]).toEqual(["2026-11-30", "20:00", "1", "30", "1200"]);
  expect(container.textContent).toContain("Casaca Denver");
  expect([...container.querySelectorAll("button")].find((button) => button.textContent === "Guardar cambios")!.disabled).toBe(true);
  expect(container.textContent).toContain("No hay cambios por guardar.");
});
