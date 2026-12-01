// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import SocialPublicationNew from "@core/app/routes/social-publication-new";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

let container: HTMLDivElement;
let root: Root;
beforeEach(() => { vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); container = document.body.appendChild(document.createElement("div")); root = createRoot(container); });
afterEach(() => { vi.unstubAllGlobals(); act(() => root.unmount()); container.remove(); });

const text = () => container.textContent ?? "";
const click = (element: Element | undefined) => act(async () => { (element as HTMLElement).click(); });
const button = (name: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);

test("the new page repeats a create in doubt with the same publication id after the loader runs again", async () => {
  const loads: string[] = [];
  const posted: string[] = [];
  const answers = [{ code: "PERSISTENCE_UNAVAILABLE" }, { code: "SOCIAL_PUBLICATION_ALREADY_EXISTS", get publicationId() { return posted[0]; } }];
  const router = createMemoryRouter([{
    path: "/es-PE/social-publications/new", element: <SocialPublicationNew />,
    loader: () => { const id = crypto.randomUUID(); loads.push(id); return { id, now: { day: "2026-12-01", time: "09:15" }, base: "/es-PE/social-publications", page: 1 }; },
    action: async ({ request }) => { posted.push(JSON.parse(String((await request.formData()).get("publication"))).id); return answers[posted.length - 1]; },
  }], { initialEntries: ["/es-PE/social-publications/new"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });

  await click([...container.querySelectorAll("[role=radio]")].find((radio) => radio.textContent?.trim() === "WhatsApp"));
  await click(button("Registrar publicación"));
  await vi.waitFor(() => expect(text()).toContain("No sabemos si se registró"));
  await click(button("Registrar publicación"));
  await vi.waitFor(() => expect(text()).toContain("Esta publicación ya se registró."));

  expect(loads.length).toBeGreaterThan(1);
  expect(posted).toEqual([loads[0], loads[0]]);
  expect([...container.querySelectorAll("a")].find((link) => link.textContent === "Ver publicación")!.getAttribute("href")).toBe(`/es-PE/social-publications/${loads[0]}`);
});

test("Cancelar on the new page returns to the list page the seller came from", async () => {
  const router = createMemoryRouter([{ path: "/es-PE/social-publications/new", element: <SocialPublicationNew />,
    loader: () => ({ id: crypto.randomUUID(), now: { day: "2026-12-01", time: "09:15" }, base: "/es-PE/social-publications", page: 2 }) },
  { path: "/es-PE/social-publications", element: <p>La lista</p> }], { initialEntries: ["/es-PE/social-publications/new?page=2"] });
  await act(async () => { root.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>); });
  await click(button("Cancelar"));
  expect(router.state.location.pathname + router.state.location.search).toBe("/es-PE/social-publications?page=2");
});
