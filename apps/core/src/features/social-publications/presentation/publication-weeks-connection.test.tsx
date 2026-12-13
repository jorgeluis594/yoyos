// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { PublicationWeeksScreen, type ConnectionControls } from "./publication-weeks-screen";
import type { PublicationWeeksJson } from "./publication-weeks-json";
import type { SocialConnectionJson } from "./social-connection-json";
import { connectionControls, noMessagesPayload, noPublicationsPayload, weeksPayload } from "./publication-weeks-fixtures";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; });

const now = new Date("2026-12-04T20:00:00.000Z"); // 15:00 in Lima
async function mount(weeks: PublicationWeeksJson, controls: Partial<ConnectionControls> = {}, lng = "es") {
  await i18n.changeLanguage(lng);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = (next: Partial<ConnectionControls>) => root!.render(<I18nextProvider i18n={i18n}><PublicationWeeksScreen weeks={Promise.resolve(weeks)} onRetry={() => undefined} retrying={false} connection={connectionControls({ now, ...next })} /></I18nextProvider>);
  await act(async () => render(controls));
  return (next: Partial<ConnectionControls>) => act(async () => render(next));
}
const text = (node: Element | null | undefined) => (node?.textContent ?? "").replaceAll(" ", " ").replace(/\s+/g, " ").trim();
const region = () => container.querySelector<HTMLElement>('[data-slot="social-connection"]');
const chip = () => container.querySelector<HTMLButtonElement>('[data-slot="social-connection-chip"]');
const panel = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');
const openPanel = () => act(() => chip()!.click());
const buttons = () => [...container.querySelectorAll("button")].map((button) => text(button));
const button = (label: string) => [...document.querySelectorAll("button")].find((candidate) => text(candidate) === label)!;
const connected = (kind: Extract<SocialConnectionJson, { state: "connected" }>["import"]): SocialConnectionJson => ({ state: "connected", displayName: "Kira Store", import: kind });

test("the empty state with no connection shows Conectar TikTok and no block", async () => {
  await mount(noPublicationsPayload);
  expect(text(container)).toContain("Todavía no hay publicaciones. Conecta tu cuenta de TikTok y tus videos llegarán aquí solos.");
  expect(text(container)).toContain("Yoyos solo ve tu nombre de perfil y tu lista de videos. No publica nada.");
  expect(region()).toBeNull();
  expect(buttons()).toEqual(["Conectar TikTok"]);
});

test("not connected with publications shows the neutral block with Conectar TikTok above the weekly body", async () => {
  await mount(weeksPayload());
  expect(text(region())).toContain("TikTok no conectado");
  expect(text(region())).toContain("Tus videos ya importados se mantienen, pero no se agregan nuevos ni se actualizan sus vistas.");
  expect(buttons()).toContain("Conectar TikTok");
  expect(region()!.compareDocumentPosition(container.querySelector("table")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

const table: [string, SocialConnectionJson, PublicationWeeksJson, string[], string[], string][] = [
  ["first import failed", connected({ kind: "first_failed" }), noPublicationsPayload, ["No pudimos traer tus videos", "Kira Store · Lo intentaremos otra vez mañana. Si prefieres probar ahora, desconecta y vuelve a conectar TikTok."], ["Desconectar"], "Todavía no hay publicaciones."],
  ["update failed", connected({ kind: "update_failed", lastSucceededAt: "2026-12-02T11:10:00.000Z" }), noPublicationsPayload, ["No pudimos actualizar tus videos", "Kira Store · Última actualización: 2 dic 2026, 06:10. Lo intentaremos otra vez mañana."], ["Desconectar"], "Tu cuenta de TikTok todavía no tiene videos publicados."],
  ["reconnect", { state: "reconnect", displayName: "Kira Store" }, noPublicationsPayload, ["Reconecta TikTok", "Kira Store se desconectó de Yoyos. Tus videos ya importados se mantienen; reconéctala para traer los nuevos y actualizar sus vistas."], ["Reconectar TikTok", "Desconectar"], "Todavía no hay publicaciones."],
  ["unreadable", { state: "unreadable" }, noPublicationsPayload, ["No pudimos ver tu conexión con TikTok."], ["Reintentar"], "Todavía no hay publicaciones."],
];
test.each(table)("each state that needs the owner renders its alert, text and actions: %s", async (_name, state, weeks, block, actions, body) => {
  await mount(weeks, { state });
  expect(chip()).toBeNull();
  for (const line of block) expect(text(region())).toContain(line);
  expect([...region()!.querySelectorAll("button")].map((candidate) => text(candidate))).toEqual(actions);
  expect(text(container)).toContain(body);
  expect(container.querySelector("h1")).not.toBeNull();
});

const compactTable: [string, SocialConnectionJson, PublicationWeeksJson, string, string, string][] = [
  ["first import running", connected({ kind: "first_running" }), noPublicationsPayload, "TikTok · Trayendo videos", "Puede tardar unos minutos. Recarga la página para ver si terminó.", "Tus videos aparecerán aquí cuando terminemos de traerlos."],
  ["updated today", connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" }), noPublicationsPayload, "TikTok · Kira Store", "Actualizado hoy, 10:10", "Tu cuenta de TikTok todavía no tiene videos publicados. Cuando publiques, Yoyos los traerá en su actualización diaria."],
  ["updated another day", connected({ kind: "updated", at: "2026-12-02T11:10:00.000Z" }), noMessagesPayload, "TikTok · Kira Store", "Actualizado el 2 dic 2026, 06:10", "Tus semanas se cuentan desde que llega a Yoyos el primer mensaje"],
];
test.each(compactTable)("a healthy connection is a small control in the page header, with the account and last update in its panel: %s", async (_name, state, weeks, label, detail, body) => {
  await mount(weeks, { state });
  expect(region()).toBeNull();
  expect(container.querySelector('[data-slot="alert"]')).toBeNull();
  expect(chip()!.closest('[data-slot="page-header"]')).not.toBeNull();
  expect(text(chip())).toBe(label);
  expect(panel()).toBeNull();
  openPanel();
  expect(chip()!.getAttribute("aria-expanded")).toBe("true");
  expect(panel()!.getAttribute("aria-label")).toBe("Conexión con TikTok");
  expect(text(panel())).toContain("Kira Store");
  expect(text(panel())).toContain(detail);
  expect([...panel()!.querySelectorAll("button")].map((candidate) => text(candidate))).toEqual(["Desconectar"]);
  expect(text(container)).toContain(body);
});

test("the block's text is not shown for a connection that could not be read while the weekly body is unaffected", async () => {
  await mount(weeksPayload(), { state: { state: "unreadable" } });
  expect(text(region())).toContain("No pudimos ver tu conexión con TikTok.");
  expect(container.querySelector("table")).not.toBeNull();
});

test("the block is a labelled region and each severity uses its Alert variant", async () => {
  await mount(noPublicationsPayload, { state: connected({ kind: "first_failed" }) });
  expect(region()!.getAttribute("aria-label")).toBe("Conexión con TikTok");
  expect(region()!.querySelector('[data-slot="alert"]')!.getAttribute("data-variant")).toBe("warning");
  const variantOf = async (state: SocialConnectionJson) => { act(() => root!.unmount()); container.remove(); await mount(weeksPayload(), { state }); return region()!.querySelector('[data-slot="alert"]')!.getAttribute("data-variant"); };
  expect(await variantOf({ state: "not_connected" })).toBe("default");
  expect(await variantOf({ state: "reconnect", displayName: "Kira Store" })).toBe("warning");
  expect(await variantOf({ state: "unreadable" })).toBe("destructive");
  expect(await variantOf(connected({ kind: "update_failed", lastSucceededAt: "2026-12-02T11:10:00.000Z" }))).toBe("warning");
});

test("the return result renders its text and Cerrar removes it and returns focus to the connection control", async () => {
  await mount(noPublicationsPayload, { state: connected({ kind: "first_running" }), result: "connected" });
  const alert = container.querySelector('[data-slot="connect-result"]')!;
  expect(text(alert)).toContain("Conectaste TikTok como Kira Store. Estamos trayendo tus videos.");
  expect(alert.getAttribute("role")).toBe("status");
  expect(document.activeElement).toBe(document.body);
  act(() => button("Cerrar").click());
  expect(container.querySelector('[data-slot="connect-result"]')).toBeNull();
  expect(document.activeElement).toBe(chip());
});

test("Cerrar on a result returns focus to the block when the connection needs the owner", async () => {
  await mount(noPublicationsPayload, { state: { state: "reconnect", displayName: "Kira Store" }, result: "cancelled" });
  act(() => button("Cerrar").click());
  expect(document.activeElement).toBe(region());
});

test.each([
  ["cancelled", "status", "No se conectó TikTok. Puedes intentarlo cuando quieras."],
  ["permission_missing", "status", "Para traer tus videos, Yoyos necesita permiso para verlos. Conecta TikTok otra vez y deja marcados todos los permisos."],
  ["expired", "status", "El enlace para conectar TikTok venció. Inténtalo otra vez."],
  ["failed", "alert", "No pudimos terminar de conectar TikTok. Revisa abajo si quedó conectado; si no, vuelve a conectarlo."],
  ["start_failed", "alert", "No pudimos abrir TikTok. Inténtalo otra vez."],
] as const)("the return result %s is announced as %s", async (result, role, message) => {
  await mount(weeksPayload(), { result });
  const alert = container.querySelector('[data-slot="connect-result"]')!;
  expect(text(alert)).toContain(message);
  expect(alert.getAttribute("role")).toBe(role);
});

test("the first-import line is not announced on a load that shows a return result", async () => {
  const importLine = () => container.querySelector('[data-slot="social-connection-control"] .sr-only');
  await mount(noPublicationsPayload, { state: connected({ kind: "first_running" }), result: "connected" });
  expect(importLine()!.getAttribute("role")).toBe("presentation");
  act(() => root!.unmount()); container.remove();
  await mount(noPublicationsPayload, { state: connected({ kind: "first_running" }) });
  expect(importLine()!.getAttribute("role")).toBe("status");
  expect(text(importLine())).toBe("Trayendo tus videos de TikTok");
});

test("a long account name truncates inside the control instead of widening the page", async () => {
  const name = "Tienda de Kira Moda Peruana 26";
  await mount(weeksPayload(), { state: { state: "connected", displayName: name, import: { kind: "updated", at: "2026-12-04T15:10:00.000Z" } } });
  expect(name).toHaveLength(30);
  expect(chip()!.className).toContain("max-w-full");
  expect(chip()!.className).toContain("min-w-0");
  expect(chip()!.querySelector("span")!.className).toContain("truncate");
  expect(chip()!.closest('[data-slot="page-header-actions"]')!.className).toContain("max-w-full");
  openPanel();
  expect(text(panel())).toContain(name);
});

test("the control is a 44 px labelled button that shows progress while the first import runs", async () => {
  await mount(noPublicationsPayload, { state: connected({ kind: "first_running" }) });
  expect(chip()!.className).toContain("min-h-touch");
  expect(chip()!.querySelector("svg.animate-spin")).not.toBeNull();
  expect(chip()!.getAttribute("aria-haspopup")).toBe("dialog");
});

test("Conectar TikTok shows progress and cannot be pressed twice", async () => {
  const onConnect = vi.fn();
  const rerender = await mount(noPublicationsPayload, { onConnect });
  act(() => button("Conectar TikTok").click());
  expect(onConnect).toHaveBeenCalledTimes(1);
  await rerender({ onConnect, connecting: true });
  const busy = button("Abriendo TikTok…") as HTMLButtonElement;
  expect(busy.disabled).toBe(true);
  expect(busy.getAttribute("aria-busy")).toBe("true");
  await rerender({ onConnect, connecting: false });
  expect((button("Conectar TikTok") as HTMLButtonElement).disabled).toBe(false);
});

test("the disconnect modal is plain text and returns focus as specified", async () => {
  const onDisconnect = vi.fn();
  await mount(weeksPayload(), { state: connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" }), onDisconnect });
  openPanel();
  act(() => button("Desconectar").click());
  expect(panel()).toBeNull();
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(text(dialog.querySelector('[data-slot="dialog-title"]'))).toBe("¿Desconectar TikTok?");
  expect(text(dialog)).toContain("Yoyos no traerá tus videos nuevos ni actualizará sus vistas hasta que la conectes de nuevo. Los videos ya importados se mantienen.");
  expect(dialog.querySelector("ul, ol, li")).toBeNull();
  expect([...dialog.querySelectorAll("button")].map((candidate) => text(candidate)).filter((label) => label !== "Close" && label !== "")).toEqual(["Mantener conectado", "Desconectar TikTok"]);
  act(() => button("Mantener conectado").click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(onDisconnect).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(chip());
});

test("Escape closes the panel and returns focus to the control", async () => {
  await mount(weeksPayload(), { state: connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" }) });
  act(() => chip()!.focus());
  openPanel();
  await act(async () => { panel()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(panel()).toBeNull();
  expect(document.activeElement).toBe(chip());
});

test("confirming disconnects once and shows progress while it runs", async () => {
  const onDisconnect = vi.fn();
  const state = connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" });
  const rerender = await mount(weeksPayload(), { state, onDisconnect });
  openPanel();
  act(() => button("Desconectar").click());
  act(() => button("Desconectar TikTok").click());
  expect(onDisconnect).toHaveBeenCalledTimes(1);
  await rerender({ state, onDisconnect, disconnecting: true });
  expect((button("Desconectando…") as HTMLButtonElement).disabled).toBe(true);
});

test.each([
  ["with publications, focus goes to the block", weeksPayload(), () => region(), "TikTok no conectado"],
  ["without publications, focus goes to the empty state's Conectar TikTok", noPublicationsPayload, () => button("Conectar TikTok"), "Todavía no hay publicaciones. Conecta tu cuenta de TikTok"],
])("a successful disconnect announces Desconectaste TikTok and shows the new state; %s", async (_name, weeks, target, shows) => {
  const state = connected({ kind: "first_running" });
  const onDisconnect = vi.fn();
  const rerender = await mount(weeks, { state, onDisconnect });
  act(() => chip()!.focus());
  openPanel();
  act(() => button("Desconectar").click());
  act(() => button("Desconectar TikTok").click());
  expect(onDisconnect).toHaveBeenCalledTimes(1);
  await rerender({ state: { state: "not_connected" }, disconnectOutcome: "disconnected", onDisconnect });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(text(container.querySelector('[data-slot="connection-announcement"]'))).toBe("Desconectaste TikTok.");
  expect(text(container)).toContain(shows);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(target());
});

test("a successful disconnect removes a «Conectaste TikTok» result left open", async () => {
  const state = connected({ kind: "first_running" });
  const rerender = await mount(weeksPayload(), { state, result: "connected" });
  expect(container.querySelector('[data-slot="connect-result"]')).not.toBeNull();
  await rerender({ state: { state: "not_connected" }, result: "connected", disconnectOutcome: "disconnected" });
  expect(container.querySelector('[data-slot="connect-result"]')).toBeNull();
});

test("Cerrar on a result with the block hidden returns focus to the empty state's Conectar TikTok", async () => {
  await mount(noPublicationsPayload, { result: "cancelled" });
  act(() => button("Cerrar").focus());
  act(() => button("Cerrar").click());
  expect(container.querySelector('[data-slot="connect-result"]')).toBeNull();
  expect(document.activeElement).toBe(button("Conectar TikTok"));
});

test("after Cerrar the not-connected block above the weeks is announced again", async () => {
  await mount(weeksPayload(), { result: "cancelled" });
  expect(region()!.querySelector('[data-slot="alert"]')!.getAttribute("role")).toBe("presentation");
  act(() => button("Cerrar").click());
  expect(region()!.querySelector('[data-slot="alert"]')!.getAttribute("role")).toBe("status");
});

test("a failed disconnect closes the modal, shows No pudimos desconectar TikTok as an alert and returns focus to the control", async () => {
  const state = connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" });
  const rerender = await mount(weeksPayload(), { state });
  openPanel();
  act(() => button("Desconectar").click());
  await rerender({ state, disconnectOutcome: "failed" });
  await act(async () => { await Promise.resolve(); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const alert = container.querySelector('[data-slot="disconnect-failed"]')!;
  expect(alert.getAttribute("role")).toBe("alert");
  expect(text(alert)).toContain("No pudimos desconectar TikTok. Inténtalo otra vez.");
  expect(document.activeElement).toBe(chip());
});

test("Reintentar of an unreadable connection calls the retry and is disabled while retrying", async () => {
  const onRetry = vi.fn();
  await i18n.changeLanguage("es");
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  const render = (retrying: boolean) => root!.render(<I18nextProvider i18n={i18n}><PublicationWeeksScreen weeks={Promise.resolve(weeksPayload())} onRetry={onRetry} retrying={retrying} connection={connectionControls({ state: { state: "unreadable" } })} /></I18nextProvider>);
  await act(async () => render(false));
  act(() => button("Reintentar").click());
  expect(onRetry).toHaveBeenCalledTimes(1);
  await act(async () => render(true));
  expect((button("Reintentar") as HTMLButtonElement).disabled).toBe(true);
});

test("the texts render in Portuguese", async () => {
  await mount(noPublicationsPayload, { state: { state: "reconnect", displayName: "Kira Store" } }, "pt");
  expect(text(region())).toContain("Reconecte o TikTok");
  expect(buttons()).toEqual(["Reconectar TikTok", "Desconectar"]);
  await i18n.changeLanguage("es");
});

test("an alert state's Desconectar asks first and returns focus to itself when kept", async () => {
  const onDisconnect = vi.fn();
  await mount(noPublicationsPayload, { state: { state: "reconnect", displayName: "Kira Store" }, onDisconnect });
  act(() => button("Desconectar").click());
  act(() => button("Mantener conectado").click());
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
  expect(onDisconnect).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(button("Desconectar"));
});

test("the healthy control also renders in Portuguese", async () => {
  await mount(noPublicationsPayload, { state: connected({ kind: "updated", at: "2026-12-04T15:10:00.000Z" }) }, "pt");
  expect(text(chip())).toBe("TikTok · Kira Store");
  openPanel();
  expect(text(panel())).toContain("Atualizado hoje, 10:10");
  await i18n.changeLanguage("es");
});
