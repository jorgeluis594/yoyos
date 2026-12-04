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
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, tokenSaved: true };
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

function Page() { return <InvoicingSettingsForm profile={useLoaderData<FiscalProfileResponse>().profile} />; }

const profileOf = (sent: SaveFiscalProfileRequest): NonNullable<FiscalProfileResponse["profile"]> => ({
  issuer: { ...sent.issuer, tradeName: sent.issuer.tradeName || null },
  series: { consumer: { series: sent.series.consumer.series, nextNumber: Number(sent.series.consumer.nextNumber) }, business: { series: sent.series.business.series, nextNumber: Number(sent.series.business.nextNumber) } }, tokenSaved: true });

/** The settings route with an action that answers as scripted; `persisted` says what the next read of the profile finds. */
async function mount(options: { initial?: FiscalProfileResponse["profile"]; answer?: SaveAnswer; answers?: SaveAnswer[]; gate?: Promise<void>; persisted?: (sent: SaveFiscalProfileRequest) => FiscalProfileResponse["profile"] } = {}) {
  let current = options.initial === undefined ? stored : options.initial;
  const reads: number[] = [];
  let calls = 0;
  const router = createMemoryRouter([{ path: "/settings/invoicing", Component: Page,
    loader: () => { reads.push(reads.length); return { profile: current && structuredClone(current) }; },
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
    ["series.consumer.nextNumber", "124"], ["series.business.series", "F001"], ["series.business.nextNumber", "1"], ["token", "factpro-token"]] as const) await type(id, value);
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
  expect(container.textContent).toContain("Token guardado");
});

test("Cambiar token stays open after a successful save", async () => {
  await mount({ answer: { saved: true } });
  await save();
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  await act(async () => { button("Cambiar token")?.click(); });
  expect(container.querySelector("#token")).toBeTruthy();
  await type("issuer.address", "Av. Arequipa 456");
  expect(container.querySelector("#token")).toBeTruthy();
  expect(button("Cancelar")).toBeTruthy();
});

test("Cambiar token closes after a successful save and does not reopen on later saves", async () => {
  let release = () => {};
  await mount({ answers: [{ saved: true }, { error: "save_failed" }], gate: new Promise<void>((resolve) => { release = resolve; }) });
  await act(async () => { button("Cambiar token")?.click(); });
  expect(container.querySelector("#token")).toBeTruthy();
  await type("token", "nuevo-token");
  await save();
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  expect(container.querySelector("#token")).toBeNull();
  expect(container.textContent).toContain("Token guardado");
  await save();
  expect(container.querySelector("#token")).toBeNull();
  release();
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos");
  expect(container.querySelector("#token")).toBeNull();
  expect(button("Cambiar token")).toBeTruthy();
});
