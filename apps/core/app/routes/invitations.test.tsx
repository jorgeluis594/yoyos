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
vi.mock("@core/src/shared/infrastructure/auth-client", () => ({ authClient: { signOut: vi.fn() } }));
const list = vi.fn();
vi.mock("@core/src/features/team/composition", () => ({ myInvitations: { list } }));
const joinCompany = vi.fn<typeof fetch>();
const { default: Invitations, loader } = await import("./invitations");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => { resolveCurrentAccess.mockReset(); list.mockReset(); joinCompany.mockReset(); vi.stubGlobal("fetch", joinCompany); });
afterEach(() => { act(() => root?.unmount()); root = undefined; container?.remove(); container = undefined; });

const invited = { success: true, data: { status: "company_required", user: { id: "u" }, company: null } };
const ana = { companyId: "c1", companyName: "Kira Store", role: "seller" as const };
const listed = (invitations: readonly object[], currentCompanyName: string | null = null) =>
  ({ success: true, data: { email: "ana@gmail.com", currentCompanyName, invitations } });
const load = (search = "") => loader({ request: new Request(`https://app.test/invitations${search}`), params: {}, context: {} } as never);
const redirectOf = async (run: Promise<unknown>) => run.then(() => { throw new Error("No redirect"); }, (thrown: Response) => thrown.headers.get("Location"));

async function mount(search = "") {
  const Stub = createRoutesStub([{ path: "/invitations", Component: Invitations, loader: (() => load(search)) as never }]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/invitations"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(container!.querySelector("h1")).not.toBeNull());
}
const buttons = () => [...container!.querySelectorAll("a, button")].map((element) => element.textContent);
const click = (label: string) => act(async () => { [...container!.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });

test("sends someone without a session to register, and someone with a business and nothing to read to the home", async () => {
  resolveCurrentAccess.mockResolvedValue({ success: false, error: { code: "UNAUTHENTICATED" } });
  expect(await redirectOf(load())).toBe("/register?from=invitation");
  expect(await redirectOf(load("?from=app"))).toBe("/register");
  resolveCurrentAccess.mockResolvedValue({ success: true, data: { status: "ready", user: { id: "u" }, company: { country: "PE" } } });
  list.mockResolvedValue(listed([], "Moda Ana"));
  expect(await redirectOf(load())).toBe("/es-PE/dashboard");
});

test("the invitation replaces the company form", async () => {
  resolveCurrentAccess.mockResolvedValue(invited);
  list.mockResolvedValue(listed([ana]));
  await mount();
  expect(container!.querySelector("h1")?.textContent).toBe("Kira Store te invitó como Vendedor");
  expect(container!.textContent).toContain("Atiende chats, vende, registra pagos y despacha. No ve costos ni configuración.");
  expect(buttons()).toEqual(["Unirme", "Crear mi propia empresa", "Cerrar sesión"]);
  expect(container!.querySelector("form")).toBeNull();
  expect([...container!.querySelectorAll("a")][0]?.getAttribute("href")).toBe("/register?create=1");
});

test("a failed invitation read does not show the company form", async () => {
  resolveCurrentAccess.mockResolvedValue(invited);
  list.mockResolvedValue({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
  await mount();
  expect(container!.textContent).toContain("No pudimos revisar si tienes invitaciones.");
  expect(buttons()).toEqual(["Reintentar", "Cerrar sesión"]);
  expect(container!.querySelector("form")).toBeNull();
});

test("without invitations it says so and the company form follows", async () => {
  resolveCurrentAccess.mockResolvedValue(invited);
  list.mockResolvedValue(listed([]));
  await mount();
  expect(container!.textContent).toContain("No hay invitaciones para ana@gmail.com.");
  expect(container!.querySelector("#companyName")).not.toBeNull();
  expect(buttons()).toContain("Cerrar sesión");
});

test("someone who did not come from the email reads nothing about invitations above the company form", async () => {
  resolveCurrentAccess.mockResolvedValue(invited);
  list.mockResolvedValue(listed([]));
  await mount("?from=app");
  expect(container!.querySelector("#companyName")).not.toBeNull();
  expect(container!.textContent).not.toContain("invitaciones");
  expect(buttons()).not.toContain("Cerrar sesión");
});

test("someone with a business reads why another one cannot be joined", async () => {
  resolveCurrentAccess.mockResolvedValue({ success: true, data: { status: "ready", user: { id: "u" }, company: { country: "PE" } } });
  list.mockResolvedValue(listed([ana], "Moda Ana"));
  await mount();
  expect(container!.textContent).toContain("Tu cuenta ya pertenece a Moda Ana.");
  expect(container!.textContent).toContain("Para unirte a Kira Store, pide que te inviten con otro correo.");
});

test("an invitation cancelled while on screen says it is no longer available", async () => {
  resolveCurrentAccess.mockResolvedValue(invited);
  list.mockResolvedValueOnce(listed([ana])).mockResolvedValue(listed([]));
  joinCompany.mockResolvedValue(Response.json({ code: "INVITATION_UNAVAILABLE", error: "gone" }, { status: 409 }));
  await mount();
  await click("Unirme");
  expect(joinCompany).toHaveBeenCalledWith("/api/invitations/join", expect.objectContaining({ method: "POST", body: JSON.stringify({ companyId: "c1" }) }));
  await vi.waitFor(() => expect(container!.textContent).toContain("Esta invitación ya no está disponible. Pide que te la envíen de nuevo."));
});
