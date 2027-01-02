// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, Outlet, RouterProvider, type ErrorResponse } from "react-router";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import InvoicingSettings, { clientAction, clientLoader, ErrorBoundary, shouldRevalidate } from "@core/app/routes/invoicing-settings";
import type { FiscalProfileResponse } from "@core/src/features/invoicing/presentation/schemas";
import type { AutomaticIssue } from "@core/src/features/invoicing/application/change-automatic-issue";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const stored: NonNullable<FiscalProfileResponse["profile"]> = {
  issuer: { taxId: "20601234567", legalName: "Kira Store SAC", tradeName: null, address: "Av. Larco 123", districtCode: "150122", establishmentCode: "0000" },
  series: { consumer: { series: "B001", nextNumber: 124 }, business: { series: "F001", nextNumber: 1 } }, connected: true };
const salesNoteSeries = { series: "NV01", nextNumber: 1 };
const automaticIssue: AutomaticIssue = { on: false, availability: "available" };
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); });

type Lost = "offline" | "gateway";
const lose = (how: Lost): never => { if (how === "offline") throw new TypeError("Failed to fetch"); throw new Response("", { status: 502 }); };

/**
 * The page where it lives: root (with its error boundary) > private layout (a loader that fails when the connection does, no boundary) > the real route,
 * with its real clientLoader, clientAction and shouldRevalidate. The server read works `workingReads` times and the action never gets its answer back.
 */
async function mount(workingReads: number, how: Lost = "offline", reread?: () => FiscalProfileResponse) {
  let reads = 0;
  let layoutReads = 0;
  const serverLoader = async () => { if (reads++ >= workingReads) return lose(how); return { automaticIssue, ...reread && reads > 1 ? reread() : { profile: structuredClone(stored), salesNoteSeries } }; };
  const router = createMemoryRouter([{ path: "/", ErrorBoundary: () => <p>ROOT_BOUNDARY</p>, children: [{ id: "layout", Component: Outlet,
    loader: () => { layoutReads++; if (layoutReads > 1 && reads > workingReads) return lose(how); return null; },
    children: [{ path: "settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
      loader: (args) => clientLoader({ ...args, serverLoader } as never),
      action: (args) => clientAction({ ...args, serverAction: async () => lose(how) } as never) },
    { path: "other", Component: () => <p>OTHER_PAGE</p> }] }] }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  return { layoutReads: () => layoutReads, router };
}
const type = async (id: string, value: string) => act(async () => {
  const input = container.querySelector(`[id="${id}"]`) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const button = (name: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === name);

test.each<Lost>(["offline", "gateway"])("a save lost to %s, inside the private layout, keeps the form with what was typed", async (how) => {
  const page = await mount(1, how);
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await type("issuer.legalName", "Kira Perú SAC");
  await act(async () => { button("Guardar")?.click(); });
  await expect.poll(() => container.textContent).toContain("No se pudieron guardar los datos. Revisa tu conexión e inténtalo de nuevo.");
  expect(container.textContent).not.toContain("ROOT_BOUNDARY");
  expect(container.textContent).not.toContain("No pudimos cargar tus datos");
  expect(container.textContent).not.toContain("Datos guardados.");
  expect(page.layoutReads()).toBe(1);
  expect((container.querySelector("[id='issuer.legalName']") as HTMLInputElement).value).toBe("Kira Perú SAC");
  expect(button("Guardar")?.disabled).toBe(false);
});

test("a save without answer whose re-read finds it stored shows Datos guardados, reading the layout once", async () => {
  const saved = { ...stored, issuer: { ...stored.issuer, legalName: "Kira Perú SAC" } };
  const page = await mount(5, "offline", () => ({ profile: structuredClone(saved), salesNoteSeries }));
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await type("issuer.legalName", "Kira Perú SAC");
  await act(async () => { button("Guardar")?.click(); });
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  expect(container.textContent).not.toContain("ROOT_BOUNDARY");
  expect(page.layoutReads()).toBe(1);
});

test("clientAction answers a lost save as in_doubt with the 503 that spares the other loaders, and lets client errors through", async () => {
  const run = (serverAction: () => Promise<unknown>) => clientAction({ serverAction } as never);
  for (const lost of [new TypeError("Failed to fetch"), { status: 503, statusText: "", data: null, internal: false } as ErrorResponse, new Response("", { status: 502 })]) {
    const answer = await run(async () => { throw lost; }) as { init: { status: number }; data: unknown };
    expect(answer.init.status).toBe(503);
    expect(answer.data).toEqual({ error: "in_doubt" });
  }
  await expect(run(async () => { throw new Response("", { status: 404 }); })).rejects.toMatchObject({ status: 404 });
});

test("a profile read that fails on a client navigation shows the load error with Reintentar", async () => {
  await mount(0);
  await expect.poll(() => container.textContent).toContain("No pudimos cargar tus datos de facturación.");
  expect(container.textContent).toContain("Reintentar");
  expect(button("Guardar")).toBeUndefined();
});

test("the profile is read again after a save, and also after one whose setup at the provider did not finish, but not after other failures", () => {
  const revalidates = (actionResult?: unknown) => shouldRevalidate({ actionResult, defaultShouldRevalidate: true });
  expect(revalidates({ saved: true })).toBe(true);
  expect(revalidates({ error: "company_exists" })).toBe(true);
  expect(revalidates({ error: "setup_incomplete" })).toBe(true);
  for (const error of ["save_failed", "in_doubt", "invalid"]) expect(revalidates({ error })).toBe(false);
});

/** The dialog is drawn in a portal, outside the page container. */
const dialogButton = (name: string) => [...document.querySelectorAll("[role=dialog] button")].find((element) => element.textContent === name) as HTMLButtonElement | undefined;
const leave = async (router: { navigate: (to: string) => Promise<void> }) => act(async () => { await router.navigate("/other"); });

test.each([["business data", "issuer.legalName", "Kira Perú SAC"], ["sales note series", "salesNote.nextNumber", "20"]])("leaving with only the %s card typed asks ¿Descartar los cambios?; Seguir editando keeps it and Descartar cambios leaves", async (_card, id, value) => {
  const { router } = await mount(5);
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await type(id, value);
  await leave(router);
  await expect.poll(() => document.body.textContent).toContain("¿Descartar los cambios?");
  expect(container.textContent).not.toContain("OTHER_PAGE");
  await act(async () => { dialogButton("Seguir editando")?.click(); });
  await expect.poll(() => document.body.textContent).not.toContain("¿Descartar los cambios?");
  expect((container.querySelector(`[id='${id}']`) as HTMLInputElement).value).toBe(value);
  await leave(router);
  await act(async () => { dialogButton("Descartar cambios")?.click(); });
  await expect.poll(() => container.textContent).toContain("OTHER_PAGE");
});

test("leaving with neither card typed asks nothing", async () => {
  const { router } = await mount(5);
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await leave(router);
  await expect.poll(() => container.textContent).toContain("OTHER_PAGE");
  expect(document.body.textContent).not.toContain("¿Descartar los cambios?");
});

const issueSwitch = () => container.querySelector("[id='automatic-issue']") as HTMLElement;

/** The page with a switch whose save answers `action`; each read after it says what core holds. */
async function mountSwitch(action: () => Promise<unknown>, held: () => AutomaticIssue | Promise<AutomaticIssue>) {
  let reads = 0;
  const router = createMemoryRouter([{ path: "/", children: [{ path: "settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
    loader: async () => ({ profile: structuredClone(stored), salesNoteSeries, country: "PE", automaticIssue: reads++ === 0 ? automaticIssue : await held() }),
    action: (args) => clientAction({ ...args, serverAction: action } as never) }] }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => issueSwitch()).toBeTruthy();
}
const touch = async () => act(async () => { issueSwitch().click(); });

test("the switch returns to the saved value when it was not saved", async () => {
  await mountSwitch(async () => ({ error: "save_failed", current: automaticIssue }), () => automaticIssue);
  await touch();
  await expect.poll(() => container.textContent).toContain("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.");
  expect(issueSwitch().getAttribute("aria-checked")).toBe("false");
});

test("a saved switch stays as set, with its notice", async () => {
  const saved: AutomaticIssue = { on: true, availability: "available" };
  await mountSwitch(async () => ({ saved }), () => saved);
  await touch();
  await expect.poll(() => document.body.textContent).toContain("Emisión automática activada.");
  expect(issueSwitch().getAttribute("aria-checked")).toBe("true");
});

test("a lost answer leaves the switch blocked until the real value is read", async () => {
  let answer: (value: AutomaticIssue) => void = () => undefined;
  const held = new Promise<AutomaticIssue>((resolve) => { answer = resolve; });
  await mountSwitch(async () => { throw new TypeError("Failed to fetch"); }, () => held);
  await touch();
  await expect.poll(() => container.textContent).toContain("No sabemos si se guardó. Verificando…");
  expect(issueSwitch().hasAttribute("data-disabled")).toBe(true);
  await act(async () => { answer({ on: true, availability: "available" }); });
  await expect.poll(() => document.body.textContent).toContain("Emisión automática activada.");
  expect(issueSwitch().getAttribute("aria-checked")).toBe("true");
  expect(issueSwitch().hasAttribute("data-disabled")).toBe(false);
});

test("a switch that cannot be used says why, and one already on can be switched off", async () => {
  for (const [state, text, disabled] of [
    [{ on: false, availability: "profile_incomplete" }, "Completa y guarda tus datos para activarla.", true],
    [{ on: false, availability: "not_active" }, "Se podrá activar cuando tu facturación electrónica esté activa.", true],
    [{ on: true, availability: "not_active" }, "Emitir al entregar", false],
  ] as const) {
    const router = createMemoryRouter([{ path: "/", Component: InvoicingSettings, loader: () => ({ profile: null, salesNoteSeries, country: "PE", automaticIssue: state }) }]);
    container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
    await expect.poll(() => container.textContent).toContain(text);
    expect(issueSwitch().hasAttribute("data-disabled")).toBe(disabled);
    act(() => root?.unmount());
    root = undefined;
    container.remove();
  }
});

test("saving the switch after a doubtful profile save keeps what is being typed", async () => {
  const saved = { ...stored, issuer: { ...stored.issuer, legalName: "Kira Perú SAC" } };
  const on: AutomaticIssue = { on: true, availability: "available" };
  let reads = 0;
  const router = createMemoryRouter([{ path: "/", children: [{ path: "settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
    loader: async () => ({ profile: structuredClone(reads++ === 0 ? stored : saved), salesNoteSeries, country: "PE", automaticIssue }),
    action: async ({ request }) => (await request.json() as { intent?: string }).intent === "automatic_issue" ? { saved: on } : { error: "in_doubt" } }] }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await type("issuer.legalName", "Kira Perú SAC");
  await act(async () => { button("Guardar")?.click(); });
  await expect.poll(() => container.textContent).toContain("Datos guardados.");
  await type("issuer.address", "Jr. Nuevo 456");
  const readsBefore = reads;
  await touch();
  await expect.poll(() => document.body.textContent).toContain("Emisión automática activada.");
  await expect.poll(() => reads).toBeGreaterThan(readsBefore + 1);
  expect((container.querySelector("[id='issuer.address']") as HTMLInputElement).value).toBe("Jr. Nuevo 456");
});

test("a refusal because the business cannot issue shows its reason alone, and the page stops saying it is ready", async () => {
  const notActive: AutomaticIssue = { on: false, availability: "not_active" };
  let reads = 0;
  const router = createMemoryRouter([{ path: "/", children: [{ path: "settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
    loader: async () => reads++ === 0 ? { profile: structuredClone(stored), salesNoteSeries, country: "PE", automaticIssue }
      : { profile: { ...structuredClone(stored), connected: false }, salesNoteSeries, country: "PE", automaticIssue: notActive },
    action: async () => ({ error: "unavailable", current: notActive }) }] }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => container.textContent).toContain("Listo para emitir boletas y facturas.");
  await touch();
  await expect.poll(() => container.textContent).toContain("Se podrá activar cuando tu facturación electrónica esté activa.");
  expect(container.textContent).not.toContain("Listo para emitir boletas y facturas.");
  expect(container.textContent).not.toContain("No se pudo guardar.");
});

test("a switch refused, with the business able to issue by the time it is read, says it was not saved", async () => {
  await mountSwitch(async () => ({ error: "unavailable", current: automaticIssue }), () => automaticIssue);
  await touch();
  await expect.poll(() => container.textContent).toContain("No se pudo guardar.");
  expect(issueSwitch().getAttribute("aria-checked")).toBe("false");
});

test.each([["matched", "Datos guardados."], ["did not match", "No se pudieron guardar los datos."]])("a later save of the switch changes nothing once the re-read of a doubtful profile save %s", async (outcome, notice) => {
  const doubtful = { ...stored, issuer: { ...stored.issuer, legalName: "Kira Perú SAC" } };
  const on: AutomaticIssue = { on: true, availability: "available" };
  // The first re-read finds what was sent, or not; the reads after the switch find the opposite.
  const other = { ...stored, issuer: { ...stored.issuer, legalName: "Otra SAC" } };
  const first = outcome === "matched" ? doubtful : other;
  const later = outcome === "matched" ? other : doubtful;
  let reads = 0;
  const router = createMemoryRouter([{ path: "/", children: [{ path: "settings/invoicing", Component: InvoicingSettings, ErrorBoundary, shouldRevalidate,
    loader: async () => { const read = reads++; return { profile: structuredClone(read === 0 ? stored : read === 1 ? first : later), salesNoteSeries, country: "PE", automaticIssue }; },
    action: async ({ request }) => (await request.json() as { intent?: string }).intent === "automatic_issue" ? { saved: on } : { error: "in_doubt" } }] }], { initialEntries: ["/settings/invoicing"] });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  await expect.poll(() => button("Guardar")).toBeTruthy();
  await type("issuer.legalName", "Kira Perú SAC");
  await act(async () => { button("Guardar")?.click(); });
  await expect.poll(() => container.textContent).toContain(notice);
  // Typing after a match would be lost by a second reset. After a mismatch nothing is typed: a second verdict would flip the notice.
  if (outcome === "matched") await type("issuer.address", "Jr. Nuevo 456");
  const readsBefore = reads;
  await touch();
  await expect.poll(() => document.body.textContent).toContain("Emisión automática activada.");
  await expect.poll(() => reads).toBeGreaterThan(readsBefore + 1);
  await expect.poll(() => router.state.fetchers.size === 0 || [...router.state.fetchers.values()].every((fetcher) => fetcher.state === "idle")).toBe(true);
  await act(async () => {});
  expect(container.textContent).toContain(notice);
  expect((container.querySelector("[id='issuer.address']") as HTMLInputElement).value).toBe(outcome === "matched" ? "Jr. Nuevo 456" : stored.issuer.address);
});

test("the notice of the previous change goes away when the next one fails", async () => {
  const on: AutomaticIssue = { on: true, availability: "available" };
  let changes = 0;
  await mountSwitch(async () => changes++ === 0 ? { saved: on } : { error: "save_failed", current: on }, () => on);
  await touch();
  await expect.poll(() => document.body.textContent).toContain("Emisión automática activada.");
  await touch();
  await expect.poll(() => container.textContent).toContain("No se pudo guardar.");
  expect(document.body.textContent).not.toContain("Emisión automática activada.");
});
