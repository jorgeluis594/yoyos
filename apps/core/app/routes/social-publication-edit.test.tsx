// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import SocialPublicationEdit, { ErrorBoundary, shouldRevalidate } from "@core/app/routes/social-publication-edit";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { vi.unstubAllGlobals(); act(() => root.unmount()); container.remove(); });

async function show(loader: () => unknown, action?: () => unknown) {
  const router = createMemoryRouter([{ path: "/es-PE/social-publications/:publicationId", element: <SocialPublicationEdit />, ErrorBoundary, loader, action, shouldRevalidate }], { initialEntries: ["/es-PE/social-publications/p1"] });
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

const saved = () => ({ base, page: 1, today: "2026-12-01", publication: {
  id: "00000000-0000-4000-8000-000000000001", channel: "tiktok", contentType: "live", startedAt: "2026-12-01T01:00:00.000Z", startedOn: "2026-11-30", startedTime: "20:00",
  durationMinutes: 90, viewCount: null, saveCount: null, shareCount: null, products: [],
  createdAt: "2026-12-01T14:00:00.000Z", updatedAt: "2026-12-01T14:00:00.000Z",
} });
/** The first load answers; any later one fails, as it would with the database down. */
const loadsOnce = () => { let loads = 0; return () => { if (++loads > 1) throw new Response("down", { status: 503 }); return saved(); }; };
const click = (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
const button = (name: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const type = (input: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

test("an edit answered PERSISTENCE_UNAVAILABLE keeps the typed values with No sabemos si se guardó while the load would fail", async () => {
  await show(loadsOnce(), () => ({ code: "PERSISTENCE_UNAVAILABLE" }));
  await type(container.querySelector<HTMLInputElement>('[data-field="viewCount"]')!, "1200");
  await click(button("Guardar cambios"));
  await vi.waitFor(() => expect(container.textContent).toContain("No sabemos si se guardó."));
  expect(container.textContent).not.toContain("No pudimos cargar la publicación.");
  expect(container.querySelector<HTMLInputElement>('[data-field="viewCount"]')!.value).toBe("1200");
});

test("a delete answered PERSISTENCE_UNAVAILABLE keeps the form with No se pudo eliminar under Eliminar publicación", async () => {
  await show(loadsOnce(), () => ({ code: "PERSISTENCE_UNAVAILABLE" }));
  await click(button("Eliminar publicación"));
  await click([...document.querySelectorAll("[role=dialog] button")].find((candidate) => candidate.textContent === "Eliminar publicación"));
  await vi.waitFor(() => expect(container.textContent).toContain("No se pudo eliminar."));
  expect(container.textContent).not.toContain("No pudimos cargar la publicación.");
  expect(container.querySelector("form")).not.toBeNull();
});

test("an edit answered not found stays on the form with Volver a publicaciones", async () => {
  await show(loadsOnce(), () => ({ code: "SOCIAL_PUBLICATION_NOT_FOUND" }));
  await type(container.querySelector<HTMLInputElement>('[data-field="viewCount"]')!, "5");
  await click(button("Guardar cambios"));
  await vi.waitFor(() => expect(container.textContent).toContain("Esta publicación ya no existe."));
  expect([...container.querySelectorAll("a")].some((link) => link.textContent === "Volver a publicaciones")).toBe(true);
});

test("revalidates after an answer that is not data, and skips it after one that is", () => {
  const args = (actionResult: unknown) => ({ actionResult, defaultShouldRevalidate: true }) as never;
  expect(shouldRevalidate(args({ code: "PERSISTENCE_UNAVAILABLE" }))).toBe(false);
  expect(shouldRevalidate(args({ lost: "in-doubt" }))).toBe(false);
  expect(shouldRevalidate(args(undefined))).toBe(true);
});
