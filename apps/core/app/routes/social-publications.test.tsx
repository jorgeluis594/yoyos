// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { PublicationWeeksJson } from "@core/src/features/social-publications/presentation/publication-weeks-json";
import { failedPayload, weeksPayload } from "@core/src/features/social-publications/presentation/publication-weeks-fixtures";
import { permissionsOf } from "@core/src/features/users/domain/role-permissions";

const { readWeeks, readConnection, startConnection, disconnect } = vi.hoisted(() => ({ readWeeks: vi.fn(), readConnection: vi.fn(), startConnection: vi.fn(), disconnect: vi.fn() }));
vi.mock("@core/src/composition/publication-weeks", () => ({ publicationWeeks: { read: readWeeks } }));
vi.mock("@core/src/features/social-publications/composition", () => ({ socialAccounts: { read: readConnection, start: startConnection, disconnect, requestSeconds: 600 } }));
const { default: SocialPublications, loader, action, clientAction } = await import("./social-publications");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); });

type LoaderData = { weeks: Promise<PublicationWeeksJson>; connection?: unknown; result?: string | null };
async function mount(pageLoader: () => LoaderData, extra: { action?: () => unknown } = {}) {
  const loader = () => ({ connection: { state: "not_connected" }, result: null, ...pageLoader() });
  const Stub = createRoutesStub([{ path: "/", Component: SocialPublications, loader: loader as never, action: extra.action as never }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/"]} /></I18nextProvider>));
}
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const retry = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Reintentar"))!;

test("streams the weeks under Suspense: skeletons while pending, then the table", async () => {
  let resolve!: (value: PublicationWeeksJson) => void;
  await mount(() => ({ weeks: new Promise((done) => { resolve = done; }) }));
  expect(container.querySelector("h1")?.textContent).toBe("Publicaciones en redes");
  expect(container.querySelector('[role="status"][aria-busy="true"]')?.textContent).toBe("Cargando tus números");
  expect(container.querySelector("table")).toBeNull();
  await act(async () => resolve(weeksPayload()));
  expect(container.querySelector("table")).not.toBeNull();
});

test("Reintentar revalidates the loader and replaces the error with the weeks", async () => {
  const loader = vi.fn()
    .mockReturnValueOnce({ weeks: Promise.resolve(failedPayload) })
    .mockReturnValueOnce({ weeks: Promise.resolve(weeksPayload()) });
  await mount(loader);
  await flush();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => retry().click());
  await flush();
  expect(loader).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector("table")).not.toBeNull();
});

test("a rejected stream shows the inline error, not the route error boundary", async () => {
  const rejected = Promise.reject(new Error("stream timeout"));
  rejected.catch(() => undefined); // the test's own handler; the screen must not need the route's
  await mount(() => ({ weeks: rejected }));
  await flush();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("No pudimos cargar tus números");
  expect(container.querySelector("h1")?.textContent).toBe("Publicaciones en redes");
});


// --- The route's own loader and action, with the feature composition mocked ---
const owner = { company: { id: "11111111-1111-4111-8111-111111111111" }, user: { id: "user-1" }, permissions: permissionsOf("admin") };
const context = { get: () => owner } as never;
const requestOf = (url: string, body?: Record<string, string>) => new Request(`https://app.yoyos.lat${url}`, body ? { method: "POST", body: new URLSearchParams(body) } : undefined);
beforeEach(() => { readWeeks.mockReset(); readConnection.mockReset(); startConnection.mockReset(); disconnect.mockReset(); });

test("the loader starts the weekly read before awaiting the connection read", async () => {
  const order: string[] = [];
  readWeeks.mockImplementation(() => { order.push("weeks"); return Promise.resolve({ state: "no_publications" }); });
  readConnection.mockImplementation(async () => { order.push("connection"); return { success: true, data: { kind: "not_connected" } }; });
  const data = await loader({ context, request: requestOf("/es-PE/social-publications") } as never);
  expect(order).toEqual(["weeks", "connection"]);
  expect(data.connection).toEqual({ state: "not_connected" });
  expect(await data.weeks).toEqual({ state: "no_publications" });
});

test("the loader answers an unreadable connection without touching the weekly body", async () => {
  readWeeks.mockReturnValue(Promise.resolve({ state: "no_publications" }));
  readConnection.mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  const data = await loader({ context, request: requestOf("/es-PE/social-publications") } as never);
  expect(data.connection).toEqual({ state: "unreadable" });
  expect(await data.weeks).toEqual({ state: "no_publications" });
});

test("the loader passes the return result and ignores an unknown one", async () => {
  readWeeks.mockReturnValue(Promise.resolve({ state: "no_publications" }));
  readConnection.mockResolvedValue({ success: true, data: { kind: "reconnect", displayName: "Kira Store" } });
  expect((await loader({ context, request: requestOf("/es-PE/social-publications?connection=expired") } as never)).result).toBe("expired");
  expect((await loader({ context, request: requestOf("/es-PE/social-publications?connection=hacked") } as never)).result).toBeNull();
});

test("connecting redirects to the authorize URL and sets the request cookie with Path=/", async () => {
  startConnection.mockReturnValue({ success: true, data: { redirectTo: new URL("https://www.tiktok.com/v2/auth/authorize/?state=s"), requestCookie: "sealed" } });
  const response = await action({ context, request: requestOf("/pt-BR/social-publications", { intent: "connect" }) } as never) as Response;
  expect(startConnection).toHaveBeenCalledWith({ channel: "tiktok", locale: "pt-BR" }, { companyId: owner.company.id, userId: "user-1" });
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe("https://www.tiktok.com/v2/auth/authorize/?state=s");
  expect(response.headers.get("set-cookie")).toContain("social_connect_request=sealed; Path=/; Max-Age=600; HttpOnly; SameSite=Lax");
});

test("the connect action answers start_failed when the network is unconfigured", async () => {
  startConnection.mockReturnValue({ success: false, error: { code: "SOCIAL_NETWORK_UNCONFIGURED", message: "no" } });
  const result = await action({ context, request: requestOf("/es-PE/social-publications", { intent: "connect" }) } as never) as { data: unknown; init: { status: number } };
  expect(result.data).toEqual({ intent: "connect", result: "start_failed" });
});

test("disconnecting answers disconnected, also when nothing was connected, and failed when the delete fails", async () => {
  disconnect.mockResolvedValueOnce({ success: true, data: { disconnected: false } });
  expect(((await action({ context, request: requestOf("/es-PE/social-publications", { intent: "disconnect" }) } as never)) as { data: unknown }).data).toEqual({ intent: "disconnect", result: "disconnected" });
  disconnect.mockResolvedValueOnce({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
  expect(((await action({ context, request: requestOf("/es-PE/social-publications", { intent: "disconnect" }) } as never)) as { data: unknown }).data).toEqual({ intent: "disconnect", result: "failed" });
});

test("a disconnect whose answer is lost reads as failed", async () => {
  const lost = await clientAction({ serverAction: async () => { throw new TypeError("Failed to fetch"); } } as never) as { data: unknown };
  expect(lost.data).toEqual({ intent: "disconnect", result: "failed" });
});

test("the return result renders once and is removed from the address", async () => {
  window.history.replaceState(null, "", "/es-PE/social-publications?connection=connected&x=1");
  await mount(() => ({ weeks: Promise.resolve({ state: "no_publications" } as PublicationWeeksJson), connection: { state: "connected", displayName: "Kira Store", import: { kind: "first_running" } }, result: "connected" }));
  await flush();
  expect(container.textContent).toContain("Conectaste TikTok como Kira Store. Estamos trayendo tus videos.");
  expect(window.location.search).toBe("?x=1");
});

test("a failed disconnect closes the modal, shows the alert and reloads the block", async () => {
  const state = { state: "connected", displayName: "Kira Store", import: { kind: "updated", at: "2026-12-04T15:10:00.000Z" } };
  const pageLoader = vi.fn(() => ({ weeks: Promise.resolve(weeksPayload()), connection: state }));
  await mount(pageLoader, { action: () => ({ intent: "disconnect", result: "failed" }) });
  await flush();
  act(() => { document.querySelector<HTMLElement>('[data-slot="social-connection-chip"]')!.click(); });
  act(() => { [...document.querySelectorAll("button")].find((button) => button.textContent === "Desconectar")!.click(); });
  await act(async () => { [...document.querySelectorAll("button")].find((button) => button.textContent === "Desconectar TikTok")!.click(); });
  await flush(); await flush();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.querySelector('[data-slot="disconnect-failed"]')?.textContent).toContain("No pudimos desconectar TikTok. Inténtalo otra vez.");
  expect(pageLoader.mock.calls.length).toBeGreaterThanOrEqual(2);
});

test("Conectar TikTok is enabled again when the page is restored with the back button", async () => {
  const submit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(() => undefined);
  await mount(() => ({ weeks: Promise.resolve({ state: "no_publications" } as PublicationWeeksJson) }));
  await flush();
  const connect = () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("TikTok") && button.hasAttribute("data-connect"))!;
  act(() => connect().click());
  expect(submit).toHaveBeenCalledTimes(1);
  expect(connect().disabled).toBe(true);
  act(() => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
  expect(connect().disabled).toBe(false);
  expect(connect().textContent).toBe("Conectar TikTok");
  submit.mockRestore();
});
