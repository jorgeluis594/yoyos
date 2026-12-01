// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import InvoicingSettings, { clientLoader, ErrorBoundary, shouldRevalidate } from "@core/app/routes/invoicing-settings";
import type { FiscalProfileResponse } from "@core/src/features/invoicing/presentation/schemas";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const stored: NonNullable<FiscalProfileResponse["profile"]> = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { boleta: { series: "B001", nextNumber: 124 }, factura: { series: "F001", nextNumber: 1 } }, tokenSaved: true };
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

/** The page with the route's real clientLoader over a server read that works `workingReads` times and then loses its connection. */
async function mount(workingReads: number) {
  let reads = 0;
  const serverLoader = async () => { if (reads++ >= workingReads) throw new TypeError("Failed to fetch"); return { profile: structuredClone(stored) }; };
  const router = createMemoryRouter([{ path: "/settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
    loader: (args) => clientLoader({ ...args, serverLoader } as never),
    action: async () => ({ error: "in_doubt" as const }) }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
}
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name);

test("a save without answer whose reload also fails keeps the form and offers to save again", async () => {
  await mount(1);
  await expect.poll(() => button("Guardar")).toBeTruthy();
  const name = container.querySelector("[id='issuer.legalName']") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(name, "Kira Perú SAC");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { button("Guardar")?.click(); });
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.");
  expect(container.textContent).not.toContain("No pudimos cargar tus datos");
  expect(container.textContent).not.toContain("Datos guardados.");
  expect((container.querySelector("[id='issuer.legalName']") as HTMLInputElement).value).toBe("Kira Perú SAC");
  expect(button("Guardar")?.disabled).toBe(false);
});

test("a profile read that fails on a client navigation shows the load error with Reintentar", async () => {
  await mount(0);
  await expect.poll(() => container.textContent).toContain("No pudimos cargar tus datos de facturación.");
  expect(container.textContent).toContain("Reintentar");
  expect(button("Guardar")).toBeUndefined();
});
