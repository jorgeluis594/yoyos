// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { ConnectionJson } from "./connection-json";
import { MessagingConnectionScreen, type MessagingConnectionScreenProps } from "./messaging-connection-screen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; });

const notConnected: ConnectionJson = { kind: "not_connected" };
const connected: ConnectionJson = { kind: "connected", phoneNumber: "+51900000100", connectedAt: "2026-12-30T15:00:00.000Z" };
const cut: ConnectionJson = { kind: "disconnected", phoneNumber: "+51900000100", disconnectedAt: "2027-01-14T15:00:00.000Z" };

async function mount(connection: ConnectionJson, overrides: Partial<MessagingConnectionScreenProps> = {}, lng = "es") {
  await i18n.changeLanguage(lng);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  let props: MessagingConnectionScreenProps = {
    connection, store: "Tienda Demo", connecting: false, connectProblem: null, onConnect: vi.fn(), disconnecting: false,
    disconnectOutcome: null, onDisconnect: vi.fn(), retrying: false, onRetry: vi.fn(), ...overrides,
  };
  const render = () => root!.render(<I18nextProvider i18n={i18n}><MessagingConnectionScreen {...props} /></I18nextProvider>);
  await act(async () => render());
  return { props, update: (next: Partial<MessagingConnectionScreenProps>) => act(async () => { props = { ...props, ...next }; render(); }) };
}

const text = () => (document.body.textContent ?? "").replace(/\s+/g, " ");
const buttons = () => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((found) => found.textContent === name);
const press = (name: string) => act(async () => { button(name)!.focus(); button(name)!.click(); });
const alerts = () => [...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const unmount = () => { act(() => root!.unmount()); root = undefined; container.remove(); };

test("shows each state with its number, date and action in Spanish and Portuguese", async () => {
  const cases = [
    ["es", notConnected, ["Conecta tu WhatsApp Business", "Lo sigues usando en tu celular como siempre."], "Conectar WhatsApp"],
    ["es", connected, ["+51 900 000 100", "Conectado", "Tienda Demo · Conectado el 30 dic 2026"], "Desconectar"],
    ["es", cut, ["+51 900 000 100", "Desconectado", "WhatsApp cortó la conexión el 14 ene 2027"], "Volver a conectar"],
    ["pt", notConnected, ["Conecte seu WhatsApp Business", "Você continua usando no celular como sempre."], "Conectar WhatsApp"],
    ["pt", connected, ["+51 900 000 100", "Conectado", "Tienda Demo · Conectado em 30 dez 2026"], "Desconectar"],
    ["pt", cut, ["+51 900 000 100", "Desconectado", "O WhatsApp encerrou a conexão em 14 jan 2027"], "Conectar novamente"],
  ] as const;
  for (const [lng, connection, expected, action] of cases) {
    await mount(connection, {}, lng);
    for (const piece of expected) expect(text()).toContain(piece);
    expect(buttons().map((found) => found.textContent)).toEqual([action]);
    expect(alerts()).toEqual([]);
    expect(container.querySelector('[role="status"]')!.textContent).toBe("");
    unmount();
  }
});

test("the date is the store's day, not the browser's", async () => {
  await mount({ ...connected, connectedAt: "2027-01-01T03:00:00.000Z" } as ConnectionJson);
  expect(text()).toContain("Conectado el 31 dic 2026");
});

test("a connection that could not be read offers to retry and never to connect", async () => {
  const { props } = await mount({ kind: "unreadable" });
  expect(alerts()).toEqual(["No pudimos ver tu conexión con WhatsApp."]);
  expect(buttons().map((found) => found.textContent)).toEqual(["Reintentar"]);
  await press("Reintentar");
  expect(props.onRetry).toHaveBeenCalledOnce();
});

test("the button says it is connecting and cannot be pressed twice", async () => {
  const { props, update } = await mount(notConnected);
  await press("Conectar WhatsApp");
  await update({ connecting: true });
  expect(button("Conectando…")!.disabled).toBe(true);
  await act(async () => button("Conectando…")!.click());
  expect(props.onConnect).toHaveBeenCalledOnce();
});

test("hides the failure when the state read afterwards is connected", async () => {
  const { update } = await mount(notConnected, { connectProblem: "failed" });
  expect(alerts()).toEqual(["No pudimos conectar tu WhatsApp. Inténtalo otra vez."]);
  await update({ connectProblem: "number_taken" });
  expect(alerts()).toEqual(["Este número ya está conectado en otro negocio de Yoyos."]);
  await update({ connectProblem: "not_opened" });
  expect(alerts()).toEqual(["No pudimos abrir la ventana de Meta. Inténtalo otra vez."]);
  await update({ connection: connected, connectProblem: "failed" });
  expect(alerts()).toEqual([]);
});

test("a failed disconnection says so and keeps the number connected", async () => {
  const { props, update } = await mount(connected);
  await press("Desconectar");
  expect(text()).toContain("¿Desconectar WhatsApp?");
  expect(text()).toContain("Yoyos dejará de usar este número. Para quitar también el permiso, en tu celular entra a WhatsApp Business → Ajustes → Cuenta → Plataforma para empresas, elige Yoyos y toca Desconectar.");
  await press("Desconectar WhatsApp");
  expect(props.onDisconnect).toHaveBeenCalledOnce();
  await update({ disconnecting: true });
  expect(button("Desconectando…")!.disabled).toBe(true);
  await update({ disconnecting: false, disconnectOutcome: "failed" });
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(alerts()).toEqual(["No pudimos desconectar WhatsApp. Inténtalo otra vez."]);
  expect(text()).toContain("Conectado el 30 dic 2026");
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Desconectar")));
});

test("keeping it connected closes the dialog and changes nothing", async () => {
  const { props } = await mount(connected);
  await press("Desconectar");
  await press("Mantener conectado");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  expect(props.onDisconnect).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Desconectar")));
});

test("keeps the number and date of the cut when connecting again fails", async () => {
  const { update } = await mount(cut);
  await update({ connecting: true });
  await update({ connecting: false, connectProblem: "failed" });
  expect(text()).toContain("+51 900 000 100");
  expect(text()).toContain("WhatsApp cortó la conexión el 14 ene 2027");
  expect(alerts()).toEqual(["No pudimos conectar tu WhatsApp. Inténtalo otra vez."]);
  expect(button("Volver a conectar")!.disabled).toBe(false);
});

test("focus goes to the button of the new state, or back to the one pressed after a failure or a cancellation", async () => {
  // A cancellation: the same button, without an error.
  const cancelled = await mount(cut);
  await press("Volver a conectar");
  await cancelled.update({ connecting: true });
  (document.activeElement as HTMLElement).blur();
  await cancelled.update({ connecting: false });
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Volver a conectar")));
  unmount();

  // Connected: the focus moves to Desconectar and the change is announced.
  const done = await mount(notConnected);
  await press("Conectar WhatsApp");
  await done.update({ connecting: true });
  await done.update({ connecting: false, connection: connected });
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Desconectar")));
  expect(container.querySelector('[role="status"]')!.textContent).toBe("+51 900 000 100 Conectado");

  // Disconnected from here: the focus moves to the connect button.
  await press("Desconectar");
  await press("Desconectar WhatsApp");
  await done.update({ disconnecting: true });
  await done.update({ disconnecting: false, disconnectOutcome: "disconnected", connection: notConnected });
  await vi.waitFor(() => expect(document.activeElement).toBe(button("Conectar WhatsApp")));
  expect(container.querySelector('[role="status"]')!.textContent).toBe("Conecta tu WhatsApp Business");
});
