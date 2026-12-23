// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";

const resolveCurrentAccess = vi.fn();
vi.mock("@core/src/shared/infrastructure/current-user", () => ({ resolveCurrentAccess }));
const signOut = vi.fn(async () => ({ error: null }));
vi.mock("@core/src/shared/infrastructure/auth-client", () => ({ authClient: { signOut } }));
vi.mock("@core/app/components/auth-form", () => ({ AuthForm: () => null }));
const { default: AccessDeactivated, loader } = await import("./access-deactivated");
const { loader: registerLoader } = await import("./register");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
const company = { id: "7d3c2a9e-0f43-4c61-9f0e-2d1b8a5c6e11", name: "Kira Store", country: "PE" };
const deactivated = { success: true, data: { status: "deactivated", company } };
let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => { resolveCurrentAccess.mockReset(); signOut.mockClear(); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); vi.unstubAllGlobals(); });

const call = (run: unknown, path: string) => (run as (args: never) => Promise<unknown>)({ request: new Request(`https://app.test${path}`), params: {}, context: {} } as never);
const redirectOf = async (result: Promise<unknown>) => (await result.then((value) => value, (thrown) => thrown) as Response).headers.get("location");
const button = (label: string) => [...container!.querySelectorAll("button")].find((element) => element.textContent === label)!;

test("the deactivated page names the store and offers to retry and sign out", async () => {
  resolveCurrentAccess.mockResolvedValue(deactivated);
  expect(await call(loader, "/es-PE/access-deactivated")).toEqual({ company: "Kira Store" });
  const Stub = createRoutesStub([{ path: "/es-PE/access-deactivated", Component: AccessDeactivated, loader: () => ({ company: "Kira Store" }) }, { path: "/es-PE/login", Component: () => <p>Entrar</p> }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/es-PE/access-deactivated"]} /></I18nextProvider>));
  expect(container.querySelector("h1")?.textContent).toBe("Tu acceso a Kira Store está desactivado");
  expect(container.textContent).toContain("Si crees que es un error, habla con quien administra la tienda.");

  vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("offline"); }));
  await act(async () => button("Volver a intentar").click());
  expect(container.textContent).toContain("No hay conexión. Inténtalo de nuevo.");
  expect(container.querySelector("h1")?.textContent).toBe("Tu acceso a Kira Store está desactivado");

  await act(async () => button("Cerrar sesión").click());
  expect(signOut).toHaveBeenCalled();
  expect(container.textContent).toBe("Entrar");
});

test("an active person is sent on from the deactivated page", async () => {
  resolveCurrentAccess.mockResolvedValue({ success: true, data: { status: "ready", company } });
  expect(await redirectOf(call(loader, "/access-deactivated"))).toBe("/es-PE/dashboard");
});

test("register sends a deactivated person to that page and not to the company form", async () => {
  resolveCurrentAccess.mockResolvedValue(deactivated);
  expect(await redirectOf(call(registerLoader, "/es-PE/register"))).toBe("/es-PE/access-deactivated");
  resolveCurrentAccess.mockResolvedValue({ success: true, data: { status: "company_required", company: null } });
  // A verified account without company reads its invitations first; the form is opened on purpose.
  expect(await redirectOf(call(registerLoader, "/register"))).toBe("/invitations?from=app");
  expect(await redirectOf(call(registerLoader, "/register?from=invitation"))).toBe("/invitations");
  expect(await call(registerLoader, "/register?create=1")).toEqual({ pendingCompany: true });
});
