// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { InvoicingSettingsForm, type SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import type { FiscalProfileResponse, SaveFiscalProfileRequest } from "@core/src/features/invoicing/presentation/schemas";

// The district picker is a combobox of its own: here it is a button that picks Miraflores.
vi.mock("@core/app/components/peru-district-select", () => ({
  PeruDistrictSelect: ({ onChange }: { onChange: (code: string) => void }) => <button type="button" onClick={() => onChange("150122")}>Elegir distrito</button>,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const stored: NonNullable<FiscalProfileResponse["profile"]> = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, connected: true };
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

function Page() { return <InvoicingSettingsForm profile={useLoaderData<FiscalProfileResponse>().profile} />; }

const profileOf = (sent: SaveFiscalProfileRequest): NonNullable<FiscalProfileResponse["profile"]> => ({
  issuer: { ...sent.issuer, tradeName: sent.issuer.tradeName || null },
  series: { consumer: { series: sent.series.consumer.series, nextNumber: Number(sent.series.consumer.nextNumber) }, business: { series: sent.series.business.series, nextNumber: Number(sent.series.business.nextNumber) } }, connected: true });

/** The settings route with an action that answers as scripted; `persisted` says what the next read of the profile finds. */
async function mount(options: { initial?: FiscalProfileResponse["profile"]; answer?: SaveAnswer; answers?: SaveAnswer[]; gate?: Promise<void>; persisted?: (sent: SaveFiscalProfileRequest) => FiscalProfileResponse["profile"] } = {}) {
  let current = options.initial === undefined ? stored : options.initial;
  const reads: number[] = [];
  let calls = 0;
  const router = createMemoryRouter([{ path: "/settings/invoicing", Component: Page,
    loader: () => { reads.push(reads.length); return { profile: current && structuredClone(current), salesNoteSeries: { series: "NV01", nextNumber: 1 } }; },
    action: async ({ request }): Promise<SaveAnswer> => {
      const call = calls++;
      if (options.persisted) current = options.persisted(await request.json());
      if (call === 1) await options.gate;
      return options.answers?.[call] ?? options.answer ?? { error: "in_doubt" };
    },
    shouldRevalidate: ({ actionResult, defaultShouldRevalidate }) => actionResult && "error" in actionResult ? false : defaultShouldRevalidate }],
  { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => button("Guardar")).toBeTruthy();
  return { reads };
}
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name);
const save = async () => act(async () => { button("Guardar")?.click(); });
const type = async (id: string, value: string) => act(async () => {
  const input = container.querySelector(`[id="${id}"]`) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
async function fillFirstSave() {
  for (const [id, value] of [["issuer.taxId", "20601234567"], ["issuer.legalName", "Kira Store SAC"], ["issuer.address", "Av. Larco 123"], ["series.consumer.series", "B001"],
    ["series.consumer.nextNumber", "124"], ["series.business.series", "F001"], ["series.business.nextNumber", "1"]] as const) await type(id, value);
  await act(async () => { button("Elegir distrito")?.click(); });
}

test("a profile save without answer shows Verificando and then Datos guardados when the reload matches", async () => {
  const { reads } = await mount({ persisted: () => stored });
  await save();
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  expect(container.textContent).not.toContain("No se pudieron guardar los datos");
  expect(reads.length).toBe(2);
});

test("a save without answer whose reload does not match keeps the form and offers to save again", async () => {
  await mount({ persisted: (sent) => ({ ...stored, issuer: { ...stored.issuer, legalName: `${sent.issuer.legalName} otra` } }) });
  await save();
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.");
  expect((container.querySelector("#issuer\\.legalName") as HTMLInputElement).value).toBe("Kira Store SAC");
  expect(container.textContent).not.toContain("Datos guardados.");
});

test("a form with an empty field sends nothing and says how many fields to review", async () => {
  const { reads } = await mount({ persisted: () => stored });
  const taxId = container.querySelector("#issuer\\.taxId") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(taxId, "");
    taxId.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await save();
  await expect.poll(() => container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
  expect(container.textContent).toContain("Completa este campo.");
  expect(reads.length).toBe(1);
  expect(container.textContent).not.toContain("Verificando");
});

test("a tax id the server refuses is marked with the server's issue", async () => {
  await mount({ answer: { error: "invalid", issues: [{ field: "issuer.taxId", rule: "format" }] } });
  await save();
  await expect.poll(() => container.textContent).toContain("El RUC tiene 11 dígitos y empieza con 1 o 2.");
  expect(container.textContent).toContain("No se guardó: revisa 1 campo marcado.");
});

test("after the server refuses several fields, focus goes to the first one in page order", async () => {
  await mount({ answer: { error: "invalid", issues: [{ field: "series.business.series", rule: "format" }, { field: "issuer.establishmentCode", rule: "format" }, { field: "series.consumer.nextNumber", rule: "format" }] } });
  await save();
  await expect.poll(() => document.activeElement?.id).toBe("issuer.establishmentCode");
  expect(container.textContent).toContain("No se guardó: revisa 3 campos marcados.");
});

test("a district the server refuses moves focus into the district picker", async () => {
  await mount({ answer: { error: "invalid", issues: [{ field: "issuer.districtCode", rule: "format" }, { field: "series.consumer.series", rule: "format" }] } });
  await save();
  await expect.poll(() => container.querySelector("#issuer\\.districtCode-field")?.contains(document.activeElement)).toBe(true);
});

test("a lost first save that was not applied shows the failure and leaves Guardar enabled", async () => {
  const { reads } = await mount({ initial: null, persisted: () => null });
  await fillFirstSave();
  await save();
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.");
  expect(container.textContent).not.toContain("Verificando");
  expect(button("Guardar")?.disabled).toBe(false);
  expect(reads.length).toBe(2);
});

test("a lost first save that was applied shows Datos guardados", async () => {
  await mount({ initial: null, persisted: profileOf });
  await fillFirstSave();
  await save();
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  expect(container.textContent).not.toContain("Token");
});

test("the form has no token field and says it is ready once the business is connected", async () => {
  await mount();
  expect(container.querySelector("#token")).toBeNull();
  expect(container.textContent).not.toMatch(/token|Factpro/i);
  expect(container.textContent).toContain("Listo para emitir boletas y facturas.");
});

test("a saved profile whose setup did not finish says so and keeps Guardar enabled", async () => {
  await mount({ initial: { ...stored, connected: false } });
  expect(container.textContent).toContain("Guardamos tus datos, pero la facturación electrónica aún no está activa.");
  expect(container.textContent).not.toContain("Listo para emitir");
  expect(button("Guardar")?.disabled).toBe(false);
});

test("a RUC that already has electronic invoicing is an error on the RUC field with focus there, no provider name, and the data counts as saved", async () => {
  await mount({ initial: null, answer: { error: "company_exists" }, persisted: () => null });
  await fillFirstSave();
  await save();
  const message = "Este RUC ya tiene facturación electrónica con otro sistema. Escríbenos para revisarlo.";
  await expect.poll(() => container.querySelector("[id='issuer.taxId-error']")?.textContent).toBe(message);
  const taxId = container.querySelector("[id='issuer.taxId']") as HTMLInputElement;
  expect(taxId.getAttribute("aria-invalid")).toBe("true");
  expect(taxId.getAttribute("aria-describedby")).toBe("issuer.taxId-error");
  await expect.poll(() => document.activeElement?.id).toBe("issuer.taxId");
  // Only on the field: no form-level alert, no «No se guardó», and no provider name.
  expect([...container.querySelectorAll("[role=alert]")].map((alert) => alert.id)).toEqual(["issuer.taxId-error"]);
  expect(container.textContent).not.toMatch(/Factpro|No se guardó|No se pudieron guardar/);
  expect(button("Guardar")?.disabled).toBe(false);
  // The data is saved, so leaving the page does not ask to discard anything.
  expect(container.textContent).not.toContain("¿Descartar los cambios?");
});

test("a setup that failed says the data is saved and that saving again retries", async () => {
  await mount({ initial: null, answer: { error: "setup_incomplete" }, persisted: () => null });
  await fillFirstSave();
  await save();
  await expect.poll(() => container.textContent).toContain("Guardamos tus datos, pero no pudimos activar la facturación electrónica. Inténtalo de nuevo en unos minutos.");
  expect(button("Guardar")?.disabled).toBe(false);
});
