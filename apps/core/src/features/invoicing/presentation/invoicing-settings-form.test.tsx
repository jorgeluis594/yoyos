// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { InvoicingSettingsForm, type SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import type { FiscalProfileResponse, SaveFiscalProfileRequest } from "@core/src/features/invoicing/presentation/schemas";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const stored: NonNullable<FiscalProfileResponse["profile"]> = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { boleta: { series: "B001", nextNumber: 124 }, factura: { series: "F001", nextNumber: 1 } }, tokenSaved: true };
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

function Page() { return <InvoicingSettingsForm profile={useLoaderData<FiscalProfileResponse>().profile} />; }

/** The settings route with an action that loses its answer; `persisted` says what the next read of the profile finds. */
async function mount(persisted: (sent: SaveFiscalProfileRequest) => FiscalProfileResponse["profile"]) {
  let current: FiscalProfileResponse["profile"] = stored;
  const reads: number[] = [];
  const router = createMemoryRouter([{ path: "/settings/invoicing", Component: Page,
    loader: () => { reads.push(reads.length); return { profile: current && structuredClone(current) }; },
    action: async ({ request }): Promise<SaveAnswer> => { current = persisted(await request.json()); return { error: "in_doubt" }; },
    shouldRevalidate: ({ actionResult, defaultShouldRevalidate }) => actionResult && "error" in actionResult ? false : defaultShouldRevalidate }],
  { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => container.textContent).toContain("Token guardado");
  return { reads };
}
const save = async () => act(async () => { [...container.querySelectorAll("button")].find((button) => button.textContent === "Guardar")?.click(); });

test("a profile save without answer shows Verificando and then Datos guardados when the reload matches", async () => {
  const { reads } = await mount(() => stored);
  await save();
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  expect(container.textContent).not.toContain("No se pudieron guardar los datos");
  expect(reads.length).toBe(2);
});

test("a save without answer whose reload does not match keeps the form and offers to save again", async () => {
  await mount((sent) => ({ ...stored, issuer: { ...stored.issuer, legalName: `${sent.issuer.legalName} otra` } }));
  await save();
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.");
  expect((container.querySelector("#issuer\\.legalName") as HTMLInputElement).value).toBe("Kira Store SAC");
  expect(container.textContent).not.toContain("Datos guardados.");
});

test("a form with invalid fields sends nothing and says how many fields to review", async () => {
  const { reads } = await mount(() => stored);
  const taxId = container.querySelector("#issuer\\.taxId") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(taxId, "123");
    taxId.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await save();
  await expect.poll(() => container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  expect(container.textContent).toContain("El RUC tiene 11 dígitos y empieza con 1 o 2.");
  expect(reads.length).toBe(1);
  expect(container.textContent).not.toContain("Verificando");
});
