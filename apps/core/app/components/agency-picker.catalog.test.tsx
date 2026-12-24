// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { AgencyPicker } from "@core/app/components/agency-picker";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const courierId = "00000000-0000-4000-8000-000000000101";
const agency = { id: "00000000-0000-4000-8000-000000000201", courierId, name: "Shalom Miraflores", address: "Av. Larco 1301", enabled: true,
  location: { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" } };

test("a catalog with a foreign or disabled agency is an error, and Reintentar reads it again", async () => {
  const answers = [{ ...agency, courierId: "00000000-0000-4000-8000-000000000102" }, { ...agency, enabled: false }, agency];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ agencies: [answers.shift()] })));
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await renderWithQueries(root, <I18nextProvider i18n={i18n}>
    <AgencyPicker id="x" couriers={[{ courierId, name: "Shalom" }]} known={[]} value={[]} onChange={() => undefined} />
  </I18nextProvider>);
  const retry = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Reintentar agencias");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await vi.waitFor(() => expect(retry()).toBeDefined());
    expect(container.textContent).not.toContain("Shalom Miraflores");
    await act(async () => retry()!.click());
  }
  await vi.waitFor(() => expect(container.textContent).toContain("Shalom Miraflores"));
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
