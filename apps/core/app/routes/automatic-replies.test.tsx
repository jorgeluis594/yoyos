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
import AutomaticReplies from "@core/app/routes/automatic-replies";

vi.mock("@core/src/features/automatic-replies/composition", () => ({ replySettings: {} }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); vi.unstubAllGlobals(); });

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
