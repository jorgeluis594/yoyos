// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { CourierUploadButton } from "@core/src/features/courier-upload-files/presentation/courier-upload-button";
import { createCourierUploadFileRequestSchema, courierUploadMaxOrders } from "@core/src/features/courier-upload-files/presentation/schemas";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const ids = [1, 2, 3].map((n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
const formats = [{ id: "shalom", name: "Shalom" }, { id: "olva", name: "Olva" }, { id: "dinsides", name: "Dinsides" }];

let root: Root | undefined;
let container: HTMLDivElement;
let requests: { format: string; orderIds: string[] }[];
let answer: () => Promise<Response>;
const click = vi.fn();

beforeEach(() => {
  requests = [];
  answer = async () => new Response("xlsx", { status: 200, headers: { "Content-Disposition": 'attachment; filename="CargaMasiva_Olva_2026-12-09.xlsx"' } });
  vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => { requests.push(JSON.parse(String(init?.body))); return answer(); }));
  URL.createObjectURL = vi.fn(() => "blob:xlsx");
  URL.revokeObjectURL = vi.fn();
  click.mockReset();
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { click(this.download, this.href, this.isConnected); });
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  container = document.body.appendChild(document.createElement("div"));
});
afterEach(() => { vi.useRealTimers(); act(() => root?.unmount()); root = undefined; container.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function mount(orderIds: readonly string[] = ids, strict = false) {
  root = createRoot(container);
  const tree = <I18nextProvider i18n={i18n}><CourierUploadButton orderIds={orderIds} formats={formats} /></I18nextProvider>;
  await act(async () => root!.render(withQueries(strict ? <StrictMode>{tree}</StrictMode> : tree)));
}
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === name);
const open = async () => { await act(async () => button("Exportar Excel")!.click()); };

test("with 3 orders selected, the dialog sends all 3 ids with the first format preselected and downloads the file", async () => {
  await mount();
  expect(button("Exportar Excel")!.disabled).toBe(false);
  await open();

  const radios = [...document.body.querySelectorAll<HTMLElement>('[role="radio"]')];
  expect(radios.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
  await act(async () => radios[1]!.click());
  await act(async () => button("Descargar")!.click());

  expect(requests).toEqual([{ format: "olva", orderIds: ids }]);
  expect(click).toHaveBeenCalledWith("CargaMasiva_Olva_2026-12-09.xlsx", "blob:xlsx", true);
  expect(URL.revokeObjectURL).not.toHaveBeenCalled();
  vi.advanceTimersByTime(10000);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:xlsx");
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

test("under StrictMode, Descargar downloads the file and closes the dialog", async () => {
  await mount(ids, true);
  await open();
  await act(async () => button("Descargar")!.click());

  expect(requests).toHaveLength(1);
  expect(click).toHaveBeenCalledWith("CargaMasiva_Olva_2026-12-09.xlsx", "blob:xlsx", true);
  expect(document.body.querySelector('[role="dialog"]')).toBeNull();
});

test("a failed export shows the message for its code and keeps the dialog open", async () => {
  answer = async () => Response.json({ error: "Orders not found", code: "ORDERS_NOT_FOUND" }, { status: 404 });
  await mount();
  await open();
  await act(async () => button("Descargar")!.click());

  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("No encontramos los pedidos seleccionados");
  expect(click).not.toHaveBeenCalled();
  expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
});

test("closing the dialog while the export is in flight cancels it and downloads nothing", async () => {
  let release: (response: Response) => void = () => undefined;
  answer = () => new Promise<Response>((resolve) => { release = resolve; });
  await mount();
  await open();
  await act(async () => button("Descargar")!.click());
  await act(async () => button("Cancelar")!.click());
  await act(async () => release(new Response("xlsx", { status: 200 })));

  expect(click).not.toHaveBeenCalled();
});

test("an unknown failure shows the generic message", async () => {
  answer = async () => { throw new Error("network"); };
  await mount();
  await open();
  await act(async () => button("Descargar")!.click());

  expect(document.body.querySelector('[role="alert"]')?.textContent).toContain("No pudimos generar el archivo");
});

test("the dialog starts again on the first format after closing", async () => {
  await mount();
  await open();
  await act(async () => document.body.querySelectorAll<HTMLElement>('[role="radio"]')[2]!.click());
  await act(async () => button("Cancelar")!.click());
  await open();

  expect([...document.body.querySelectorAll('[role="radio"]')].map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
});

test("the request schema accepts up to 200 distinct ids and rejects empty, duplicate and oversized selections", () => {
  const many = (count: number) => Array.from({ length: count }, (_, n) => `00000000-0000-4000-8000-${String(n + 1).padStart(12, "0")}`);
  const parse = (orderIds: string[]) => createCourierUploadFileRequestSchema.safeParse({ format: "olva", orderIds }).success;

  expect(courierUploadMaxOrders).toBe(200);
  expect(parse(many(200))).toBe(true);
  expect(parse([])).toBe(false);
  expect(parse([ids[0]!, ids[0]!])).toBe(false);
  expect(parse(many(201))).toBe(false);
  expect(createCourierUploadFileRequestSchema.safeParse({ format: "", orderIds: ids }).success).toBe(false);
});
