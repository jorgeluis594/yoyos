// @vitest-environment jsdom
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";

vi.mock("@core/src/shared/infrastructure/current-user", () => ({ resolveCurrentAccess: vi.fn() }));
vi.mock("@core/src/shared/infrastructure/auth", () => ({ auth: { api: { signOut: vi.fn() } } }));
vi.mock("@core/src/features/account-deletion/composition", () => ({ accountDeletion: {} }));
const authClient = { requestPasswordReset: vi.fn(), resetPassword: vi.fn(), signIn: { email: vi.fn() } };
vi.mock("@core/src/shared/infrastructure/auth-client", () => ({ authClient }));

const route = await import("@core/app/routes/delete-account");
const { default: ForgotPassword } = await import("@core/app/routes/forgot-password");
const { default: ResetPassword } = await import("@core/app/routes/reset-password");
const { AuthForm } = await import("@core/app/components/auth-form");
const { default: CheckEmail } = await import("@core/app/routes/check-email");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
beforeEach(() => { for (const mock of [authClient.requestPasswordReset, authClient.resetPassword, authClient.signIn.email]) mock.mockReset(); });
afterEach(async () => { act(() => root?.unmount()); root = undefined; container.remove(); vi.unstubAllGlobals(); await i18n.changeLanguage("es"); });

async function render(routes: Parameters<typeof createRoutesStub>[0], entry: string) {
  const Stub = createRoutesStub(routes);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={[entry]} /></I18nextProvider>));
}
const ready = (preview: Record<string, unknown>) => ({ state: "ready", userId: "user-1", preview: { email: "rosa@example.com", ...preview }, whatsapp: "+51 993 585 722" });
const business = { scope: "company", companyName: "Kira Store", otherPeople: true, taxDocuments: { any: true, unconfirmed: 2 } };
/** The page with the route's own `shouldRevalidate`, so a loaded text changes only when the route asks for it. */
const page = (path: string, loader: () => unknown, action?: () => unknown) =>
  render([{ path, Component: route.default as ComponentType, loader, action: action as never, shouldRevalidate: route.shouldRevalidate as never }], path);

const buttons = () => [...container.querySelectorAll("button")].map((element) => element.textContent);
const button = (label: string) => [...container.querySelectorAll("button")].find((element) => element.textContent === label)!;
const link = (label: string) => [...container.querySelectorAll("a")].find((element) => element.textContent === label)!;
const click = (element: HTMLElement) => act(async () => { element.click(); });
const type = (selector: string, value: string) => act(async () => {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const confirm = async (label: string) => { await type("#password", "secret-123"); await click(button(label)); };

test("without a session explains who can ask, what stays and how to write, and offers to sign in", async () => {
  await page("/delete-account", () => ({ state: "signed_out", whatsapp: "+51 993 585 722" }));
  expect(container.querySelector("h1")?.textContent).toBe("Eliminar tu cuenta de Yoyos");
  expect(container.textContent).toContain("los datos se borran en un máximo de 30 días");
  expect(container.textContent).toContain("las copias de las boletas y facturas que tienen la SUNAT");
  expect(container.textContent).toContain("las conversaciones de venta contigo por WhatsApp y TikTok");
  expect(container.querySelectorAll("li")).toHaveLength(0);
  expect(link("administracion@yoyos.lat").getAttribute("href")).toBe("mailto:administracion@yoyos.lat");
  expect(link("+51 993 585 722").getAttribute("href")).toBe("https://wa.me/51993585722");
  expect(link("Iniciar sesión para continuar").getAttribute("href")).toBe("/login?from=account-deletion");
});

test("tells each case only the lines that apply, with the count in singular and plural", async () => {
  await page("/delete-account", () => ready({ scope: "membership", companyName: "Kira Store", otherAdministrator: false, attendsChats: true, readsPayments: false, assistants: false }));
  expect(container.textContent).toContain("tu acceso a Kira Store");
  expect(container.textContent).toContain("los chats dejarán de llegar a Yoyos");
  expect(container.textContent).not.toContain("asistentes de IA");
  expect(container.textContent).not.toContain("Yape");
  expect(container.textContent).toContain("Cuenta: rosa@example.com");
  expect(button("Eliminar mi cuenta").disabled).toBe(true);
  act(() => root?.unmount()); container.remove();
  await page("/delete-account", () => ready({ ...business, taxDocuments: { any: true, unconfirmed: 1 } }));
  expect(container.textContent).toContain("1 boleta o factura todavía no está confirmada.");
  expect(container.textContent).toContain("También se eliminarán las cuentas de tu equipo");
  expect(button("Eliminar cuenta y negocio")).toBeDefined();
  // «Escríbenos» comes with where to write.
  expect(link("administracion@yoyos.lat").getAttribute("href")).toBe("mailto:administracion@yoyos.lat");
  expect(link("+51 993 585 722").getAttribute("href")).toBe("https://wa.me/51993585722");
});

test("the public page and its confirmation are in Portuguese under its language", async () => {
  await i18n.changeLanguage("pt");
  await page("/pt-BR/delete-account", () => ({ state: "signed_out", whatsapp: null }));
  expect(container.querySelector("h1")?.textContent).toBe("Excluir sua conta do Yoyos");
  expect(link("Entrar para continuar").getAttribute("href")).toBe("/pt-BR/login?from=account-deletion");
  expect(container.textContent).not.toContain("WhatsApp: ");
  act(() => root?.unmount()); container.remove();

  const action = vi.fn().mockReturnValueOnce({ error: "password" }).mockReturnValue({ done: "company" });
  await page("/pt-BR/delete-account", () => ready(business), action);
  expect(container.textContent).toContain("2 boletas ou facturas ainda não estão confirmadas.");
  await confirm("Excluir conta e negócio");
  expect(container.querySelector("#password-error")?.textContent).toBe("A senha não está correta.");
  await confirm("Excluir conta e negócio");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("A Kira Store foi excluída. Terminaremos de apagar os dados em até 30 dias.");
  expect(link("Voltar ao início").getAttribute("href")).toBe("/pt-BR/login");
});

test("when the case changed meanwhile, loads the new text and deletes nothing by itself", async () => {
  const loader = vi.fn()
    .mockReturnValueOnce(ready({ scope: "membership", companyName: "Kira Store", otherAdministrator: true, attendsChats: false, readsPayments: false, assistants: false }))
    .mockReturnValue(ready(business));
  // As the route answers: a 409 does not reload unless the route asks for it.
  const { data } = await import("react-router");
  const action = vi.fn(() => data({ error: "changed" }, { status: 409 }));
  await page("/delete-account", loader, action);
  await confirm("Eliminar mi cuenta");
  expect(container.textContent).toContain("Tu equipo cambió. Revisa qué se eliminará.");
  expect(button("Eliminar cuenta y negocio").disabled).toBe(true);
  expect(action).toHaveBeenCalledTimes(1);
});

test("after a lost answer the page offers only Comprobar and never repeats the deletion", async () => {
  const action = vi.fn(async () => (await route.clientAction({
    request: new Request("http://localhost/delete-account", { method: "POST", body: new URLSearchParams({ intent: "delete" }) }),
    serverAction: (async () => { throw new TypeError("connection lost"); }) as never,
  } as never)));
  const check = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockResolvedValue(Response.json({ exists: false }));
  vi.stubGlobal("fetch", check);
  await page("/delete-account", () => ready({ scope: "account" }), action);
  await confirm("Eliminar mi cuenta");
  expect(container.textContent).toContain("No sabemos si tu cuenta se eliminó.");
  expect(container.textContent).not.toContain("Tu cuenta fue eliminada.");
  expect(buttons()).toEqual(["Comprobar"]);
  expect(container.querySelector("#password")).toBeNull();
  await click(button("Comprobar"));
  expect(container.textContent).toContain("No pudimos comprobarlo.");
  await click(button("Comprobar"));
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Tu cuenta fue eliminada.");
  expect(check).toHaveBeenLastCalledWith("/api/account-deletion/check", expect.objectContaining({ body: JSON.stringify({ userId: "user-1" }) }));
  expect(action).toHaveBeenCalledTimes(1);
});

test("a check that finds the account returns to the screen", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ exists: true })));
  await page("/delete-account", () => ready({ scope: "account" }), () => ({ error: "in_doubt" }));
  await confirm("Eliminar mi cuenta");
  await click(button("Comprobar"));
  expect(container.textContent).toContain("Se eliminarán tu nombre, tu correo y tu contraseña.");
  expect(button("Eliminar mi cuenta")).toBeDefined();
});

test("a phone known to be offline says that nothing was deleted and sends nothing", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const serverAction = vi.fn();
  const answer = await route.clientAction({ request: new Request("http://localhost/delete-account", { method: "POST", body: new URLSearchParams({ intent: "delete" }) }), serverAction } as never);
  expect(answer).toMatchObject({ data: { error: "offline" } });
  expect(serverAction).not.toHaveBeenCalled();
});

test("recovering the password from the page returns to it after signing in", async () => {
  authClient.requestPasswordReset.mockResolvedValue({ error: null });
  authClient.resetPassword.mockResolvedValue({ error: null, data: { status: true } });
  authClient.signIn.email.mockResolvedValue({ error: null, data: { token: "session" } });
  const Login = () => <AuthForm mode="login" />;
  const routes = [
    { path: "/delete-account", Component: () => <p>deletion page</p> },
    { path: "/login", Component: Login },
    { path: "/forgot-password", Component: ForgotPassword },
    { path: "/reset-password", Component: ResetPassword },
  ];
  await render(routes, "/login?from=account-deletion");
  await click(link("¿Olvidaste tu contraseña?"));
  await type("#email", "rosa@example.com");
  await click(button("Enviar enlace"));
  const { redirectTo } = authClient.requestPasswordReset.mock.calls[0]![0] as { redirectTo: string };
  expect(redirectTo).toBe(`${window.location.origin}/reset-password?from=account-deletion`);
  act(() => root?.unmount()); container.remove();

  // The email's link comes back to that address with its token.
  await render(routes, "/reset-password?from=account-deletion&token=reset-token");
  await type("#password", "new-password-123");
  await click(button("Cambiar contraseña"));
  await click(link("Iniciar sesión"));
  await type("#email", "rosa@example.com");
  await type("#password", "new-password-123");
  await click(button("Entrar"));
  expect(container.textContent).toBe("deletion page");
});

test("recovering the password from the unverified email page keeps the way back", async () => {
  await render([{ path: "/check-email", Component: CheckEmail }], "/check-email?from=account-deletion");
  expect(link("Recuperar contraseña").getAttribute("href")).toBe("/forgot-password?from=account-deletion");
});
