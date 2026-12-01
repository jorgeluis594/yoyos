// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import SocialPublicationList, { ErrorBoundary } from "@core/app/routes/social-publication-list";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const item = (n: number, overrides: object = {}) => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`, channel: "tiktok", contentType: "live", startedAt: "2026-12-01T01:00:00.000Z", startedOn: "2026-11-30", startedTime: "20:00",
  durationMinutes: 120, viewCount: null, saveCount: null, shareCount: null, shownProducts: { count: 0, firstNames: [] }, ...overrides,
});
const list = (total: number, items: object[], page = 1) => ({ list: { items, page, pageSize: 20, total, today: "2026-12-01" }, base: "/es-PE/social-publications", notice: null as string | null });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { act(() => root.unmount()); container.remove(); });

async function show(loader: () => unknown) {
  const router = createMemoryRouter([{ path: "/es-PE/social-publications", element: <SocialPublicationList />, ErrorBoundary, loader }], { initialEntries: ["/es-PE/social-publications"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
}
const pageControl = () => container.querySelector('nav[aria-label="Páginas"]');

test("the list shows no page control with 20 publications and shows it with 21", async () => {
  await show(() => list(20, [item(1)]));
  expect(pageControl()).toBeNull();
  act(() => root.unmount());
  root = createRoot(container);
  await show(() => list(21, [item(1)]));
  expect([...pageControl()!.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["1", "2"]);
});

test("the list shows the empty state for a company with no publications", async () => {
  await show(() => list(0, []));
  expect(container.textContent).toContain("Aún no registras publicaciones. Registra tu último live, video, foto, historia o estado para empezar.");
  expect([...container.querySelectorAll("a")].filter((link) => link.textContent === "Registrar publicación")).toHaveLength(1);
  expect(container.querySelector("table")).toBeNull();
});

test("the list shows No pudimos cargar tus publicaciones with Reintentar on a load failure, never the empty state", async () => {
  await show(() => { throw new Response("down", { status: 503 }); });
  expect(container.textContent).toContain("No pudimos cargar tus publicaciones.");
  expect(container.textContent).toContain("Reintentar");
  expect(container.textContent).not.toContain("Aún no registras publicaciones");
});

test("a row is one link named by network, format and start, with the other lines as its description", async () => {
  await show(() => list(1, [item(1, { shownProducts: { count: 3, firstNames: ["Casaca Denver", "Polo básico"] }, viewCount: 1200, saveCount: 0 })]));
  const link = container.querySelector("tbody a")!;
  expect(link.getAttribute("aria-label")).toBe("TikTok, Live, ayer 20:00");
  expect(link.textContent).toBe("TikTok · Live");
  expect(link.getAttribute("href")).toBe("/es-PE/social-publications/00000000-0000-4000-8000-000000000001");
  const description = link.getAttribute("aria-describedby")!.split(" ").map((id) => container.querySelector(`[id="${id}"]`)!.textContent);
  expect(description).toEqual(["Ayer, 20:00", "2 h", "Casaca Denver, Polo básico +1 más", "1 200 vistas · 0 guardados"]);
});

test("a row with no duration and no products renders no element for those lines, so the mobile row shows no label", async () => {
  await show(() => list(1, [item(1, { contentType: "photo", shownProducts: { count: 0, firstNames: [] } })]));
  for (const column of ["duration", "products"]) expect(container.querySelector(`tbody td[data-column="${column}"]`)!.childNodes).toHaveLength(0);
});

test("a row of page 2 links to its edit page carrying the page", async () => {
  await show(() => list(25, [item(21)], 2));
  expect(container.querySelector("tbody a")!.getAttribute("href")).toBe("/es-PE/social-publications/00000000-0000-4000-8000-000000000021?page=2");
});

test("a notice of the address shows above the list", async () => {
  await show(() => ({ ...list(1, [item(1)]), notice: "created" }));
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Publicación registrada.");
});
