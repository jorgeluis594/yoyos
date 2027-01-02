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

const off: ReplySettingsResponse = { version: 1, mode: "off", modes: { takes_order: "not_connected", attends: "not_connected" }, keyword: null, pauseMinutes: 30 };
// The pause and the keyword show only under their option.
const attends: ReplySettingsResponse = { ...off, mode: "attends", modes: { takes_order: "disconnected", attends: "disconnected" } };
const connected: ReplySettingsResponse = { ...off, modes: { takes_order: "available", attends: "store_link_required" } };
const counted = (count: unknown) => vi.fn(async () => Response.json({ version: 1, count }));

async function mount(settings: ReplySettingsResponse, clientAction?: () => unknown) {
  // The counter is read on its own: no connected number unless the test says otherwise.
  if (!vi.isMockFunction(globalThis.fetch)) vi.stubGlobal("fetch", counted(null));
  const Stub = createRoutesStub([{ path: "*", Component: AutomaticReplies, loader: () => settings, action: async () => clientAction?.() ?? null }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}>
    <Stub initialEntries={["/es-PE/settings/automatic-replies"]} /></I18nextProvider></QueryClientProvider>));
}
const option = (mode: string) => container.querySelector<HTMLButtonElement>(`#replies-${mode}`)!;
const field = () => container.querySelector<HTMLInputElement>("#replies-pause")!;
const save = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Guardar")!;
const type = async (value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
  field().dispatchEvent(new Event("input", { bubbles: true }));
});

test("each option shows its own reason and «Apagado» is always available", async () => {
  await mount(off);
  expect(container.textContent!.split("Aún no disponible")).toHaveLength(3);
  expect([option("off").disabled, option("takes_order").disabled, option("attends").disabled]).toEqual([false, true, true]);
  act(() => root!.unmount()); container.remove();

  await mount(connected);
  expect(container.textContent).toContain("Elige primero el link de tu tienda");
  expect([option("takes_order").disabled, option("attends").disabled]).toEqual([false, true]);
  const link = [...container.querySelectorAll("a")].find((anchor) => anchor.textContent === "Ir a Apariencia de la tienda");
  expect(link?.getAttribute("href")).toContain("/es-PE/settings/store-appearance#");
  act(() => root!.unmount()); container.remove();

  await mount(attends);
  expect(container.textContent).toContain("WhatsApp desconectado");
  expect([option("off").disabled, option("attends").disabled]).toEqual([false, false]);
});

test("without the feature «Atiende solo» is not there", async () => {
  await mount({ ...off, mode: "takes_order", modes: { takes_order: "available" } });
  expect(option("attends")).toBeNull();
  expect(container.textContent).not.toContain("Atiende solo");
  expect(option("takes_order").getAttribute("aria-checked")).toBe("true");
});

test("«Solo toma el pedido» in force says whether the number was never there or is gone", async () => {
  await mount({ ...off, mode: "takes_order", modes: { takes_order: "not_connected" } });
  expect(container.textContent).toContain("Aún no disponible");
  expect(container.textContent).not.toContain("WhatsApp desconectado");
  expect(option("off").disabled).toBe(false);
  act(() => root!.unmount()); container.remove();

  await mount({ ...off, mode: "takes_order", modes: { takes_order: "disconnected" } });
  expect(container.textContent).toContain("WhatsApp desconectado");
});

test("an invalid keyword shows its error and keeps what was typed", async () => {
  await mount({ ...connected, mode: "takes_order", keyword: "asistente" });
  const keyword = () => container.querySelector<HTMLInputElement>("#replies-keyword")!;
  for (const [value, error] of [["mi asistente", "Usa una sola palabra, de 3 a 30 letras o números."], ["", "Escribe una palabra."]] as const) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(keyword(), value);
      keyword().dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => save().click());
    expect(container.textContent).toContain(error);
    expect(keyword().value).toBe(value);
  }
});

test("the count shows what is left, what was used up and that sending stopped", async () => {
  vi.stubGlobal("fetch", counted({ sent: 312, free: 1000, stopped: false }));
  await mount(off);
  await vi.waitFor(() => expect(container.textContent).toContain("312 de 1,000 gratis"));
  expect(container.textContent).toContain("Te quedan 688");
  act(() => root!.unmount()); container.remove();

  vi.stubGlobal("fetch", counted({ sent: 1040, free: 1000, stopped: true }));
  await mount(off);
  await vi.waitFor(() => expect(container.textContent).toContain("1,040 este mes"));
  expect(container.textContent).toContain("Ya usaste los 1,000 gratis");
  expect(container.textContent).toContain("Yoyos dejó de enviar: agrega una tarjeta en Meta");
  act(() => root!.unmount()); container.remove();

  // Stopped and later failures gave messages back: nothing says there are some left.
  vi.stubGlobal("fetch", counted({ sent: 999, free: 1000, stopped: true }));
  await mount(off);
  await vi.waitFor(() => expect(container.textContent).toContain("999 de 1,000 gratis"));
  expect(container.textContent).not.toContain("Te quedan");
});

test("a count that cannot be read shows «No se pudo cargar.» and never zero", async () => {
  const fetch = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(Response.json({ code: "SERVICE_UNAVAILABLE", error: "down" }, { status: 503 }))
    .mockImplementation(async () => Response.json({ version: 1, count: { sent: 3, free: 1000, stopped: false } }));
  vi.stubGlobal("fetch", fetch);
  await mount(off);
  await vi.waitFor(() => expect(container.textContent).toContain("No se pudo cargar."));
  expect(container.textContent).not.toContain("de 1,000 gratis");
  expect(option("off").disabled).toBe(false);
  await act(async () => button("Reintentar")!.click());
  await vi.waitFor(() => expect(container.textContent).toContain("3 de 1,000 gratis"));
});

test("a pause out of range says so and keeps what was typed", async () => {
  await mount(attends);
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
  vi.stubGlobal("fetch", vi.fn((url: unknown) => String(url).includes("message-count")
    ? Promise.resolve(Response.json({ version: 1, count: null })) : new Promise<Response>((resolve) => { answer = resolve; })));
  await mount(attends, () => ({ error: "in_doubt" }));
  await type("45");
  await act(async () => save().click());
  expect(container.textContent).toContain("No sabemos si se guardó. Verificando…");
  expect(field().disabled).toBe(true);
  await act(async () => answer(Response.json({ ...attends, pauseMinutes: 45 })));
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
  await mount(attends, () => ({ error: "in_doubt" }));
  await type("45");
  await act(async () => save().click());
};
const button = (label: string) => [...container.querySelectorAll("button")].find((found) => found.textContent === label);
/** Answers the counter apart, so a test counts only the reads of the setting. */
function settingReads(read: () => Promise<Response>) {
  const reads = vi.fn(read);
  vi.stubGlobal("fetch", vi.fn((url: unknown) => String(url).includes("message-count")
    ? Promise.resolve(Response.json({ version: 1, count: null })) : reads()));
  return reads;
}
const stored = () => Response.json({ ...attends, pauseMinutes: 45 });

test("an expired session stops the reading until the person asks again", async () => {
  const fetch = settingReads(async () => Response.json({ code: "UNAUTHORIZED", error: "Session expired" }, { status: 401 }));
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
  const fetch = settingReads(async () => Response.json({ code: "FEATURE_OFF", error: "Feature off" }, { status: 403 }));
  await doubtfulSave();
  await vi.waitFor(() => expect(container.textContent).toContain("Esta función no está activada en tu negocio."));
  expect(container.textContent).not.toContain("Verificando");
  expect(button("Reintentar")).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("a read that fails on the server is tried again", async () => {
  const fetch = settingReads(async () => stored());
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await doubtfulSave();
  await vi.waitFor(() => expect(container.textContent).toContain("Cambios guardados."), { timeout: 8000 });
  expect(fetch).toHaveBeenCalledTimes(2);
}, 15_000);

test("a pause changed elsewhere replaces the stored one on screen and saving cannot revert it", async () => {
  const both: ReplySettingsResponse = { ...off, mode: "takes_order", keyword: "bot", modes: { takes_order: "available", attends: "available" } };
  await mount(both, () => ({ saved: { ...both, mode: "attends", pauseMinutes: 120 } }));
  await act(async () => option("attends").click());
  await vi.waitFor(() => expect(field().value).toBe("2"));
  expect(save().disabled).toBe(true);
});

const press = async (key: string) => {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    // Radix moves the focus on the next tick, with the key still down.
    await new Promise((resolve) => setTimeout(resolve));
    document.activeElement!.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
  });
};

test("with the keyboard the arrows only move, Enter saves and the focus stays while it saves", async () => {
  const both: ReplySettingsResponse = { ...attends, modes: { takes_order: "available", attends: "available" } };
  const saved = vi.fn(() => new Promise<never>(() => undefined));
  await mount(both, saved);
  act(() => option("attends").focus());
  await press("ArrowDown");
  expect(document.activeElement).toBe(option("off"));
  await press("ArrowDown");
  expect(document.activeElement).toBe(option("takes_order"));
  expect(saved).not.toHaveBeenCalled();
  expect(option("attends").getAttribute("aria-checked")).toBe("true");

  await press("Enter");
  expect(saved).toHaveBeenCalledTimes(1);
  expect(option("takes_order").getAttribute("aria-checked")).toBe("true");
  expect(document.activeElement).toBe(option("takes_order"));
  expect([option("takes_order").disabled, option("takes_order").getAttribute("aria-disabled")]).toEqual([false, "true"]);
  await act(async () => option("off").click());
  expect(saved).toHaveBeenCalledTimes(1);
});

test("with the interface in Portuguese the option saves «assistente»", async () => {
  await i18n.changeLanguage("pt");
  try {
    let sent: unknown;
    const Stub = createRoutesStub([{ path: "*", Component: AutomaticReplies, loader: () => connected,
      action: async ({ request }) => { sent = await request.json(); return null; } }]);
    vi.stubGlobal("fetch", counted(null));
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}>
      <Stub initialEntries={["/pt-BR/settings/automatic-replies"]} /></I18nextProvider></QueryClientProvider>));
    await act(async () => option("takes_order").click());
    await vi.waitFor(() => expect(sent).toEqual({ version: 1, change: { kind: "mode", mode: "takes_order", keyword: "assistente" } }));
  } finally {
    await i18n.changeLanguage("es");
  }
});
