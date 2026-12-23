// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, data, Outlet } from "react-router";
import { expect, test } from "vitest";
import resources from "@core/app/locales";
import PrivateSection, { ErrorBoundary } from "./private-section";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

test.each([
  ["section_forbidden", "No tienes acceso a esta sección"],
  ["feature_off", "Esta función no está activada en tu negocio."],
])("a %s refusal keeps the menu and offers Inicio", async (reason, title) => {
  const Stub = createRoutesStub([{ path: "/es-PE", Component: () => <><nav>Menú</nav><Outlet /></>, children: [
    { Component: PrivateSection, ErrorBoundary, children: [{ path: "settings", Component: () => <p>Secreto</p>, loader: () => { throw data({ reason }, { status: 403 }); } }] },
  ] }]);
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/settings"]} /></I18nextProvider>));
  expect(container.querySelector("nav")?.textContent).toBe("Menú");
  expect(container.querySelector("h1")?.textContent).toBe(title);
  expect(container.querySelector("a")?.getAttribute("href")).toBe("/es-PE/dashboard");
  expect(container.textContent).not.toContain("Secreto");
  act(() => root.unmount());
  container.remove();
});
