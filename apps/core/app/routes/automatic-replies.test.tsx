// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import type { ReplySettingsResponse } from "@shared/contracts/automatic-replies";
import resources from "@core/app/locales";
import AutomaticReplies, { clientAction } from "@core/app/routes/automatic-replies";

vi.mock("@core/src/features/automatic-replies/composition", () => ({ replySettings: {} }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const off: ReplySettingsResponse = { version: 1, on: false, availability: "not_connected", pauseMinutes: 30 };

async function mount(settings: ReplySettingsResponse, clientAction?: () => unknown) {
  const Stub = createRoutesStub([{ path: "*", Component: AutomaticReplies, loader: () => settings, action: async () => clientAction?.() ?? null }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}>
    <Stub initialEntries={["/es-PE/settings/automatic-replies"]} /></I18nextProvider></QueryClientProvider>));
}
const toggle = () => container.querySelector<HTMLButtonElement>('[role="switch"]')!;
const field = () => container.querySelector<HTMLInputElement>("#replies-pause")!;
const save = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Guardar")!;
const type = async (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});

test("the switch carries its reason and cannot be moved without a connection or a store link", async () => {
  await mount(off);
  expect(container.textContent).toContain("Aún no disponible");
  expect(toggle().disabled).toBe(true);
  act(() => root!.unmount()); container.remove();

  await mount({ ...off, availability: "store_link_required" });
  expect(container.textContent).toContain("Elige primero el link de tu tienda");
  expect(toggle().disabled).toBe(true);
  const link = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Ir a Apariencia de la tienda");
  expect(link?.getAttribute("href")).toContain("/es-PE/settings/store-appearance#");
  act(() => root!.unmount()); container.remove();

  await mount({ ...off, on: true });
  expect(container.textContent).toContain("Encendido · WhatsApp desconectado");
  expect(toggle().disabled).toBe(false);
});

test("a pause out of range says so and keeps what was typed", async () => {
  await mount(off);
  expect(save().disabled).toBe(true);
  for (const value of ["0", "1.5", "1441"]) {
    await type(value);
    await act(async () => save().click());
    expect(container.textContent).toContain("Elige entre 1 minuto y 24 horas.");
    expect(field().value).toBe(value);
  }
});

test("a doubtful save blocks the controls until the state is read", async () => {
  let answer: (response: Response) => void = () => undefined;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
  await mount(off, () => ({ error: "in_doubt" }));
  await type("45");
  await act(async () => save().click());
  expect(container.textContent).toContain("No sabemos si se guardó. Verificando…");
  expect(field().disabled).toBe(true);
  await act(async () => answer(Response.json({ ...off, pauseMinutes: 45 })));
  await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."));
  expect(container.textContent).not.toContain("Verificando");
  expect(field().value).toBe("45");
});

const send = (serverAction: () => Promise<unknown>) => clientAction({ serverAction } as never) as Promise<unknown>;

test("a save with no usable answer is in doubt and keeps the screen; a refusal is rethrown", async () => {
  for (const cause of [new Response(null, { status: 502 }), new TypeError("Failed to fetch")]) {
    expect(await send(() => Promise.reject(cause))).toMatchObject({ data: { error: "in_doubt" }, init: { status: 503 } });
  }
  const forbidden = new Response(null, { status: 403 });
  await expect(send(() => Promise.reject(forbidden))).rejects.toBe(forbidden);
});

test("a save without connection is not sent", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const serverAction = vi.fn(async () => ({}));
  expect(await send(serverAction)).toMatchObject({ data: { error: "save_failed", current: null }, init: { status: 503 } });
  expect(serverAction).not.toHaveBeenCalled();
});

const doubtfulSave = async () => {
  await mount(off, () => ({ error: "in_doubt" }));
  await type("45");
  await act(async () => save().click());
};
const button = (label: string) => [...container.querySelectorAll("button")].find((found) => found.textContent === label);
const stored = () => Response.json({ ...off, pauseMinutes: 45 });

test("an expired session stops the reading until the person asks again", async () => {
  const fetch = vi.fn(async () => Response.json({ code: "UNAUTHORIZED", error: "Session expired" }, { status: 401 }));
  vi.stubGlobal("fetch", fetch);
  await doubtfulSave();
  await vi.waitFor(() => expect(container.textContent).toContain("Tu sesión venció."));
  expect(container.textContent).not.toContain("Verificando");
  expect(field().disabled).toBe(true);
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockImplementation(async () => stored());
  await act(async () => button("Reintentar")!.click());
  await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."));
  expect(field().disabled).toBe(false);
});

test("a feature switched off ends the reading with its reason", async () => {
  const fetch = vi.fn(async () => Response.json({ code: "FEATURE_OFF", error: "Feature off" }, { status: 403 }));
  vi.stubGlobal("fetch", fetch);
  await doubtfulSave();
  await vi.waitFor(() => expect(container.textContent).toContain("Esta función no está activada en tu negocio."));
  expect(container.textContent).not.toContain("Verificando");
  expect(button("Reintentar")).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a read that fails on the server is tried again", async () => {
  const fetch = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(new Response(null, { status: 503 })).mockImplementation(async () => stored());
  vi.stubGlobal("fetch", fetch);
  await doubtfulSave();
  await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."), { timeout: 8000 });
  expect(fetch).toHaveBeenCalledTimes(2);
}, 15_000);

test("a pause changed elsewhere replaces the stored one on screen and saving cannot revert it", async () => {
  await mount({ ...off, on: true }, () => ({ saved: { ...off, on: false, pauseMinutes: 120 } }));
  await act(async () => toggle().click());
  await vi.waitFor(() => expect(field().value).toBe("2"));
  expect(save().disabled).toBe(true);
});
