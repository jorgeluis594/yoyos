// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";

const checkActivation = vi.fn();
vi.mock("@core/src/composition/account-signups", () => ({ checkActivation }));
const post = vi.fn<typeof fetch>();
const { default: ActivateAccount, loader } = await import("./activate-account");

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement | undefined;
beforeEach(() => { checkActivation.mockReset(); post.mockReset(); vi.stubGlobal("fetch", post); });
const unmount = () => { act(() => root?.unmount()); root = undefined; container?.remove(); container = undefined; };
afterEach(unmount);

const usable = (needsName = false) => ok({ state: "usable", email: "rosa@example.com", needsName });
const load = () => loader({ request: new Request("https://app.test/activate-account?token=abc"), params: {}, context: {} } as never);

async function mount() {
  const Stub = createRoutesStub([
    { path: "/activate-account", Component: ActivateAccount, loader: (() => load()) as never },
    { path: "/dashboard", Component: () => <h1>Inicio</h1> },
  ]);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub initialEntries={["/activate-account?token=abc"]} /></I18nextProvider>));
  await vi.waitFor(() => expect(container!.querySelector("h1")).not.toBeNull());
}
const heading = () => container!.querySelector("h1")?.textContent;
const actions = () => [...container!.querySelectorAll("a, button:not([aria-pressed])")].map((element) => element.textContent);
const field = (id: string) => container!.querySelector<HTMLInputElement>(`#${id}`)!;
const alerts = () => [...container!.querySelectorAll('[role="alert"]')].map((element) => element.textContent);
const type = (id: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(id), value);
  field(id).dispatchEvent(new Event("input", { bubbles: true }));
});
const submit = () => act(async () => { container!.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(); });
const answer = (body: unknown, status = 200) => post.mockImplementationOnce(async () => Response.json(body, { status }));

test("the page shows each link state with its actions", async () => {
  checkActivation.mockResolvedValue(ok({ state: "active" }));
  await mount();
  expect(heading()).toBe("Tu cuenta ya está activa");
  expect(container!.textContent).toContain("Inicia sesión con tu correo y tu contraseña.");
  expect(actions()).toEqual(["Iniciar sesión", "¿Olvidaste tu contraseña?"]);
  unmount();
  checkActivation.mockResolvedValue(ok({ state: "unusable" }));
  await mount();
  expect(heading()).toBe("Este enlace ya no sirve");
  expect(container!.textContent).toContain("¿Ya activaste tu cuenta?");
  expect(actions()).toEqual(["Iniciar sesión"]);
  unmount();
  checkActivation.mockResolvedValue(usable());
  await mount();
  expect(heading()).toBe("Elige tu contraseña");
  expect(container!.textContent).toContain("Entrarás a Yoyos con rosa@example.com.");
  expect(actions()).toEqual(["Activar y entrar"]);
  expect(checkActivation).toHaveBeenLastCalledWith("abc");
  expect(post).not.toHaveBeenCalled();
});

test("a link that could not be checked offers Reintentar and never the form", async () => {
  checkActivation.mockResolvedValueOnce(err({ code: "PERSISTENCE_UNAVAILABLE", message: "down" }));
  let finish: (value: unknown) => void = () => {};
  checkActivation.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  await mount();
  expect(heading()).toBe("No pudimos revisar tu enlace.");
  expect(container!.querySelector("form")).toBeNull();
  await act(async () => { [...container!.querySelectorAll("button")].find((button) => button.textContent === "Reintentar")!.click(); });
  expect(heading()).toBe("Revisando tu enlace…");
  expect(container!.querySelector("form")).toBeNull();
  await act(async () => finish(usable()));
  await vi.waitFor(() => expect(heading()).toBe("Elige tu contraseña"));
});

test("the page asks for the name only when the account has none and focuses the first field with an error", async () => {
  checkActivation.mockResolvedValue(usable());
  await mount();
  expect(field("name")).toBeNull();
  await type("password", "short");
  await submit();
  expect(alerts()).toEqual(["La contraseña debe tener entre 8 y 128 caracteres."]);
  expect(document.activeElement).toBe(field("password"));
  unmount();
  checkActivation.mockResolvedValue(usable(true));
  await mount();
  await type("name", "   ");
  await type("password", "short");
  await submit();
  expect(alerts()).toEqual(["Escribe tu nombre.", "La contraseña debe tener entre 8 y 128 caracteres."]);
  expect(field("name").getAttribute("aria-invalid")).toBe("true");
  expect(field("name").getAttribute("aria-describedby")).toBe("name-error");
  expect(field("name").maxLength).toBe(120);
  expect(document.activeElement).toBe(field("name"));
  expect(post).not.toHaveBeenCalled();
  await type("name", "Rosa Díaz");
  await type("password", "secret-password");
  answer({ status: "activated" });
  await submit();
  expect(post).toHaveBeenCalledWith("/api/account-activations", expect.objectContaining({ method: "POST", body: JSON.stringify({ token: "abc", password: "secret-password", name: "Rosa Díaz" }) }));
  await vi.waitFor(() => expect(heading()).toBe("Inicio"));
});

test("the page keeps what was typed when the account could not be activated", async () => {
  checkActivation.mockResolvedValue(usable(true));
  await mount();
  await type("name", "Rosa");
  await type("password", "secret-password");
  answer({ code: "SERVICE_UNAVAILABLE", error: "down" }, 503);
  await submit();
  expect(alerts()).toEqual(["No pudimos activar tu cuenta. Inténtalo de nuevo."]);
  expect([field("name").value, field("password").value]).toEqual(["Rosa", "secret-password"]);
  answer({ code: "INVALID_INPUT", error: "bad", issues: [{ field: "name", reason: "INVALID_VALUE" }] }, 400);
  await submit();
  expect(alerts()).toEqual(["Escribe tu nombre."]);
  expect(field("password").value).toBe("secret-password");
});

test("the page says it could not confirm the activation when the answer is lost", async () => {
  checkActivation.mockResolvedValue(usable());
  await mount();
  await type("password", "secret-password");
  for (const lose of [() => Promise.reject(new TypeError("offline")), async () => new Response("<html>"), async () => Response.json({ status: "maybe" })]) {
    post.mockImplementationOnce(lose);
    await submit();
    expect(alerts()).toEqual(["No pudimos confirmar si tu cuenta se activó. Inténtalo de nuevo."]);
    expect(field("password").value).toBe("secret-password");
  }
});

test("the page shows the already active state when saving a second time", async () => {
  checkActivation.mockResolvedValue(usable());
  for (const [status, title] of [["already_active", "Tu cuenta ya está activa"], ["unusable", "Este enlace ya no sirve"]]) {
    await mount();
    await type("password", "secret-password");
    answer({ status });
    await submit();
    expect(heading()).toBe(title);
    unmount();
  }
  expect(checkActivation).toHaveBeenCalledTimes(2);
});
