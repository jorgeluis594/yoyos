// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub, Link } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import OrderClosingSettingsPage, { clientAction } from "@core/app/routes/order-closing";

vi.mock("@core/src/features/orders/composition", () => ({ orders: {} }));
// jsdom lacks what the radios and checkboxes measure themselves with.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

async function mount(action: () => unknown = () => null) {
  const Page = () => <><OrderClosingSettingsPage /><Link to="/elsewhere">Salir</Link></>;
  const Stub = createRoutesStub([{ path: "/closing", Component: Page, loader: () => ({ version: 1, closing: "confirmation_or_payment" }), action: async () => action() },
    { path: "/elsewhere", Component: () => <p>Otra página</p> }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<QueryClientProvider client={new QueryClient()}><I18nextProvider i18n={i18n}>
    <Stub initialEntries={["/closing"]} /></I18nextProvider></QueryClientProvider>));
}
const option = (value: string) => container.querySelector<HTMLButtonElement>(`#closing-${value}`)!;
const checked = (value: string) => option(value).getAttribute("aria-checked") === "true";
const button = (label: string) => [...document.body.querySelectorAll("button")].find((found) => found.textContent === label)!;
const chooseDispatch = () => act(async () => option("dispatch").click());
const save = () => act(async () => button("Guardar").click());

test("the closing page saves the choice, keeps it on a failure and verifies it after a lost answer", async () => {
  let answer: unknown = { error: "save_failed" };
  await mount(() => answer);
  expect([checked("confirmation_or_payment"), button("Guardar").disabled]).toEqual([true, true]);
  expect(container.querySelector('[role="radiogroup"]')!.getAttribute("aria-labelledby")).toBe("closing-question");
  expect(container.textContent).not.toContain("Registra el pago y marca");
  await chooseDispatch();
  expect(container.textContent).toContain("Registra el pago y marca");

  await save();
  await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toBe("No se pudo guardar. Revisa tu conexión e inténtalo de nuevo."));
  expect(checked("dispatch")).toBe(true);
  expect(document.activeElement).toBe(button("Guardar"));

  let reply: (response: Response) => void = () => undefined;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { reply = resolve; })));
  answer = { error: "in_doubt" };
  await save();
  await vi.waitFor(() => expect(container.querySelector('[role="status"]')?.textContent).toBe("No sabemos si se guardó. Verificando…"));
  expect([option("dispatch").disabled, button("Guardar").disabled]).toEqual([true, true]);
  await act(async () => reply(Response.json({ version: 1, closing: "dispatch" })));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Cierre de pedidos guardado."));
  expect(container.textContent).not.toContain("Verificando");
  expect([checked("dispatch"), button("Guardar").disabled]).toEqual([true, true]);
});

test("leaving with an unsaved choice asks to discard it", async () => {
  await mount();
  await chooseDispatch();
  const leave = () => act(async () => container.querySelector<HTMLAnchorElement>('a[href="/elsewhere"]')!.click());
  await leave();
  expect(document.body.textContent).toContain("¿Descartar los cambios?");
  await act(async () => button("Seguir editando").click());
  expect(checked("dispatch")).toBe(true);
  await leave();
  await act(async () => button("Descartar").click());
  await vi.waitFor(() => expect(container.textContent).toContain("Otra página"));
});

test("a save without connection is not sent, and one with no usable answer is in doubt", async () => {
  const send = (serverAction: () => Promise<unknown>) => clientAction({ serverAction } as never) as Promise<unknown>;
  expect(await send(() => Promise.reject(new TypeError("Failed to fetch")))).toMatchObject({ data: { error: "in_doubt" } });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const serverAction = vi.fn(async () => ({}));
  expect(await send(serverAction)).toMatchObject({ data: { error: "save_failed" } });
  expect(serverAction).not.toHaveBeenCalled();
});
