// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider, useLoaderData } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import type { SaveAnswer } from "@core/src/features/invoicing/presentation/invoicing-settings-form";
import { SalesNoteSeriesForm } from "@core/src/features/invoicing/presentation/sales-note-series-form";
import type { FiscalProfileResponse } from "@core/src/features/invoicing/presentation/schemas";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

function Page() { return <SalesNoteSeriesForm series={useLoaderData<FiscalProfileResponse>().salesNoteSeries} />; }

/** The settings route with an action that answers as scripted; `persisted` says what the next read of the series finds. */
async function mount(options: { answer: SaveAnswer; persisted?: (sent: { series: string; nextNumber: string }) => { series: string; nextNumber: number } }) {
  let current = { series: "NV01", nextNumber: 15 };
  const sent: unknown[] = [];
  const router = createMemoryRouter([{ path: "/settings/invoicing", Component: Page,
    loader: () => ({ profile: null, salesNoteSeries: { ...current } }),
    action: async ({ request }): Promise<SaveAnswer> => {
      const body = await request.json();
      sent.push(body);
      if (options.persisted) current = options.persisted(body);
      return options.answer;
    },
    shouldRevalidate: ({ actionResult, defaultShouldRevalidate }) => actionResult && "error" in actionResult ? false : defaultShouldRevalidate }],
  { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => button("Guardar")).toBeTruthy();
  return { sent };
}
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name);
const type = async (id: string, value: string) => act(async () => {
  const input = container.querySelector(`[id="${id}"]`) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const field = (id: string) => (container.querySelector(`[id="${id}"]`) as HTMLInputElement).value;
const save = async () => act(async () => { button("Guardar")?.click(); });

test("shows the card with the series and the next number prefilled", async () => {
  await mount({ answer: { saved: true } });
  expect(container.textContent).toContain("Nota de venta");
  expect(container.textContent).toContain("La serie y el número con los que Yoyos numera tus notas de venta.");
  expect([field("salesNote.series"), field("salesNote.nextNumber")]).toEqual(["NV01", "15"]);
});

test("saves only the card's own request and says the series was saved", async () => {
  const { sent } = await mount({ answer: { saved: true } });
  await type("salesNote.series", "NV02");
  await type("salesNote.nextNumber", "50");
  await save();
  await expect.poll(() => container.textContent).toContain("Serie de nota de venta guardada.");
  expect(sent).toEqual([{ intent: "sales_note_series", series: "NV02", nextNumber: "50" }]);
});

test("shows the series error next to the field and keeps the typed values", async () => {
  await mount({ answer: { error: "invalid", issues: [{ field: "series", rule: "format" }] } });
  await type("salesNote.series", "B002");
  await save();
  await expect.poll(() => container.textContent).toContain("La serie tiene 4 letras o números y no empieza con B ni F.");
  expect(field("salesNote.series")).toBe("B002");
  expect(document.activeElement?.id).toBe("salesNote.series");
  expect(container.textContent).not.toContain("Serie de nota de venta guardada.");
});

test("says which number the series is already at when the next number is not above the last one used", async () => {
  await mount({ answer: { error: "invalid", issues: [{ field: "nextNumber", rule: "not_above_last", lastUsed: 50 }] } });
  await type("salesNote.series", "NV02");
  await type("salesNote.nextNumber", "10");
  await save();
  await expect.poll(() => container.textContent).toContain("Debe ser mayor que 50, la última que emitiste con NV02.");
  expect(field("salesNote.nextNumber")).toBe("10");
});

test("a field left empty sends nothing", async () => {
  const { sent } = await mount({ answer: { saved: true } });
  await type("salesNote.series", "");
  await save();
  await expect.poll(() => container.textContent).toContain("Completa este campo.");
  expect(sent).toEqual([]);
});

test("a failed save keeps the form and says it was not saved", async () => {
  await mount({ answer: { error: "save_failed" } });
  await type("salesNote.nextNumber", "20");
  await save();
  await expect.poll(() => container.textContent).toContain("No se guardó. Inténtalo de nuevo.");
  expect(field("salesNote.nextNumber")).toBe("20");
  expect(button("Guardar")?.disabled).toBe(false);
});

test("a save without answer is verified by reading the series again: stored means saved", async () => {
  await mount({ answer: { error: "in_doubt" }, persisted: (sent) => ({ series: sent.series, nextNumber: Number(sent.nextNumber) }) });
  await type("salesNote.nextNumber", "20");
  await save();
  await expect.poll(() => container.textContent).toContain("Serie de nota de venta guardada.");
  expect(container.textContent).not.toContain("Verificando");
});

test("a save without answer that was not applied shows the failure", async () => {
  await mount({ answer: { error: "in_doubt" } });
  await type("salesNote.nextNumber", "20");
  await save();
  await expect.poll(() => container.textContent).toContain("No se guardó. Inténtalo de nuevo.");
  expect(field("salesNote.nextNumber")).toBe("20");
});
