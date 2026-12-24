// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { TeamMember, TeamResponse } from "@shared/contracts/team";
import { TeamScreen } from "@core/src/features/team/presentation/team-screen";
import { renderWithQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
let root: Root | undefined;
let container: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const person = (id: string, name: string, extra: Partial<TeamMember> = {}): TeamMember =>
  ({ id, name, email: `${id}@example.test`, role: "seller", active: true, isSelf: false, hasAssistants: false, branchIds: [], warehouseIds: [], ...extra });
const team: TeamResponse = {
  members: [person("rosa", "Rosa Díaz", { role: "admin", isSelf: true }), person("ana", "Ana Pérez"), person("luis", "Luis Soto", { role: "admin", hasAssistants: true })],
  invitations: [{ id: "00000000-0000-4000-8000-000000000001", email: "eva@gmail.com", role: "seller", branchIds: [], warehouseIds: [], expiresAt: "2026-12-29T15:00:00.000Z", expired: false },
    { id: "00000000-0000-4000-8000-000000000002", email: "leo@gmail.com", role: "admin", branchIds: [], warehouseIds: [], expiresAt: "2026-12-01T15:00:00.000Z", expired: true }],
  paymentReaderOffered: true,
  places: null,
};

type Answer = () => Response | Promise<Response>;
type Server = Partial<Record<"load" | "invite" | "resend" | "cancel" | "role" | "access", Answer>>;
const operation = (method: string, url: string) => method === "DELETE" ? "cancel"
  : method === "GET" ? "load" : url.endsWith("/invitations") ? "invite" : url.split("/").at(-1) as keyof Server;
const refused = (code: string): Answer => () => Response.json({ code, error: code }, { status: 409 });
const lost: Answer = () => Promise.reject(new TypeError("network"));

async function mount(overrides: Server = {}, loaded: TeamResponse = team) {
  const server: Server = { load: () => Response.json(loaded), ...overrides };
  const sent: [keyof Server, string, unknown][] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    const name = operation(init.method ?? "GET", url);
    sent.push([name, url, init.body ? JSON.parse(init.body as string) : undefined]);
    return server[name]!();
  }));
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await renderWithQueries(root, <I18nextProvider i18n={i18n}><TeamScreen store="Kira Store" /></I18nextProvider>);
  return (name: keyof Server) => sent.filter(([sentName]) => sentName === name).map(([, url, body]) => ({ url, body }));
}
const rowOf = (text: string) => [...container.querySelectorAll("li")].find((row) => row.textContent?.includes(text))!;
const buttonsOf = (element: Element) => [...element.querySelectorAll("button")].map((button) => button.textContent);
const click = (scope: Element, label: string) => act(async () => { [...scope.querySelectorAll("button")].find((button) => button.textContent === label)!.click(); });
const dialog = () => document.body.querySelector('[role="dialog"]')!;

test("the own row says Tú and has no actions", async () => {
  await mount();
  expect(rowOf("Rosa Díaz").textContent).toContain("Tú");
  expect(buttonsOf(rowOf("Rosa Díaz"))).toEqual([]);
  expect(buttonsOf(rowOf("Ana Pérez"))).toEqual(["Editar acceso", "Desactivar"]);
});

test("a deactivated person can only be reactivated", async () => {
  await mount({}, { ...team, members: [person("ana", "Ana Pérez", { active: false })] });
  expect(rowOf("Ana Pérez").textContent).toContain("Acceso desactivado");
  expect(buttonsOf(rowOf("Ana Pérez"))).toEqual(["Reactivar"]);
});

test("an expired invitation stays listed", async () => {
  await mount();
  expect(rowOf("eva@gmail.com").textContent).toContain("Vence el 29/12/2026");
  expect(rowOf("leo@gmail.com").textContent).toContain("Vencida");
  expect(buttonsOf(rowOf("leo@gmail.com"))).toEqual(["Reenviar", "Cancelar invitación"]);
});

test("alone in the team, says to invite", async () => {
  await mount({}, { members: [team.members[0]!], invitations: [], paymentReaderOffered: false, places: null });
  expect(container.textContent).toContain("Por ahora solo estás tú.");
  expect(container.textContent).not.toContain("Invitaciones pendientes");
});

test("a list that cannot be read offers to retry", async () => {
  await mount({ load: lost });
  expect(container.textContent).toContain("No pudimos cargar tu equipo.");
  expect(buttonsOf(container)).toContain("Reintentar");
});

test("the deactivation dialog warns about chats and pending sales", async () => {
  await mount();
  await click(rowOf("Ana Pérez"), "Desactivar");
  expect(dialog().textContent).toContain("¿Desactivar a Ana Pérez?");
  expect([...dialog().querySelectorAll("p")].map((paragraph) => paragraph.textContent)).toEqual([
    "No podrá entrar a Kira Store desde ningún dispositivo. Sus ventas ya registradas se conservan.",
    "Si Yoyos recibe los chats de WhatsApp desde su celular, dejará de recibirlos. Para no perderlos, vincula antes WhatsApp en el celular de otra persona del equipo.",
    "Antes de desactivar, pídele que abra la app con conexión para enviar las ventas que tenga pendientes.",
  ]);
  expect(dialog().querySelector("ul")).toBeNull();
});

test("the payment reader sentence appears only for an administrator in a country with reader", async () => {
  const sentence = "Si Yoyos lee los pagos de Yape y Plin en su celular";
  await mount();
  await click(rowOf("Luis Soto"), "Desactivar");
  expect(dialog().textContent).toContain(sentence);
  expect(dialog().textContent).toContain("Sus asistentes de IA se desconectarán.");
  await click(dialog(), "Mantener acceso");
  await click(rowOf("Luis Soto"), "Editar acceso");
  expect(dialog().textContent).not.toContain(sentence);
  await act(async () => { dialog().querySelector<HTMLButtonElement>('button[role="radio"][value="seller"]')!.click(); });
  expect(dialog().textContent).toContain(sentence);
  expect(dialog().textContent).toContain("Sus asistentes de IA se desconectarán.");
  expect(dialog().textContent).not.toContain("WhatsApp");
  act(() => root?.unmount()); root = undefined; container.remove(); document.body.innerHTML = "";

  await mount({}, { ...team, paymentReaderOffered: false });
  await click(rowOf("Luis Soto"), "Desactivar");
  expect(dialog().textContent).not.toContain(sentence);
});

test("an answer that never came reloads the list before another action", async () => {
  let answer: () => void = () => undefined;
  const after: TeamResponse = { ...team, members: [team.members[0]!, person("ana", "Ana Pérez", { active: false })] };
  let loads = 0;
  const load: Answer = () => {
    loads += 1;
    return loads === 1 ? Response.json(team) : new Promise<Response>((resolve) => { answer = () => resolve(Response.json(after)); });
  };
  const sent = await mount({ load, access: lost });
  await click(rowOf("Ana Pérez"), "Desactivar");
  await click(dialog(), "Desactivar a Ana Pérez");
  expect(document.body.textContent).toContain("No sabemos si se guardó.");
  expect(sent("load")).toHaveLength(2);
  expect([...rowOf("Ana Pérez").querySelectorAll("button")].every((button) => button.disabled)).toBe(true);
  await act(async () => answer());
  expect(rowOf("Ana Pérez").textContent).toContain("Acceso desactivado");
});

test("the last administrator refusal is said and nothing changes", async () => {
  await mount({ role: refused("LAST_ADMINISTRATOR") });
  await click(rowOf("Luis Soto"), "Editar acceso");
  await act(async () => { dialog().querySelector<HTMLElement>('[role="radio"][aria-checked="false"]')!.click(); });
  await click(dialog(), "Guardar acceso");
  expect(document.body.textContent).toContain("La tienda necesita al menos un administrador activo.");
});

test("saving the role the person already has changes nothing and says nothing", async () => {
  const sent = await mount();
  await click(rowOf("Luis Soto"), "Editar acceso");
  await click(dialog(), "Guardar acceso");
  expect(sent("role")).toEqual([]);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

test("inviting an address already in the team offers to reactivate it", async () => {
  const sent = await mount({ access: () => Response.json({ member: { id: "ana", name: "Ana Pérez", email: "ana@example.test", role: "seller", active: true } }),
    invite: () => Response.json({ status: "already_in_team", member: { id: "ana", name: "Ana Pérez", email: "ana@example.test", role: "seller", active: false } }) });
  await click(container, "Invitar persona");
  await act(async () => { dialog().querySelector("form")!.requestSubmit(); });
  expect(sent("invite")[0]!.body).toEqual({ email: "", role: "seller", language: "es", branchIds: [], warehouseIds: [] });
  expect(dialog().textContent).toContain("El acceso de Ana Pérez está desactivado.");
  await click(dialog(), "Reactivar");
  expect(sent("access")).toEqual([{ url: "/api/team/members/ana/access", body: { active: true } }]);
  expect(document.body.textContent).toContain("Ana Pérez puede entrar de nuevo como Vendedor.");
});

test("a list that cannot be read after a change offers no action on the old one", async () => {
  let loads = 0;
  await mount({ load: () => (loads += 1) === 1 ? Response.json(team) : lost(), access: () => Response.json({ member: { id: "ana", name: "Ana Pérez", email: "ana@example.test", role: "seller", active: false } }) });
  await click(rowOf("Ana Pérez"), "Desactivar");
  await click(dialog(), "Desactivar a Ana Pérez");
  expect(container.textContent).toContain("No pudimos cargar tu equipo.");
  expect(container.querySelector("li[data-member], li[data-invitation]")).toBeNull();
});

test("a change after a failed re-read keeps the list while the new one is read", async () => {
  let loads = 0;
  let answer: () => void = () => undefined;
  const role: Answer[] = [refused("LAST_ADMINISTRATOR"), () => Response.json({ member: { id: "luis", name: "Luis Soto", email: "luis@example.test", role: "seller", active: true } })];
  await mount({ role: () => role.shift()!(), load: () => {
    loads += 1;
    if (loads === 1) return Response.json(team);
    return loads === 2 ? lost() : new Promise<Response>((resolve) => { answer = () => resolve(Response.json(team)); });
  } });
  for (let change = 0; change < 2; change += 1) {
    await click(rowOf("Luis Soto"), "Editar acceso");
    await act(async () => { dialog().querySelector<HTMLElement>('[role="radio"][aria-checked="false"]')!.click(); });
    await click(dialog(), "Guardar acceso");
  }
  expect(container.textContent).not.toContain("No pudimos cargar tu equipo.");
  await act(async () => answer());
  expect(rowOf("Luis Soto")).toBeDefined();
});

const places: NonNullable<TeamResponse["places"]> = {
  branches: [{ id: "00000000-0000-4000-8000-00000000000a", name: "Principal", isMain: true }, { id: "00000000-0000-4000-8000-00000000000b", name: "Surco", isMain: false }],
  warehouses: [{ id: "00000000-0000-4000-8000-00000000000c", name: "Principal" }],
};

test("with branches, each person shows where they work and a seller cannot be saved without one", async () => {
  const sent = await mount({}, { ...team, places, members: [team.members[0]!, person("ana", "Ana Pérez", { branchIds: [places.branches[1]!.id] })] });
  expect(rowOf("Rosa Díaz").textContent).toContain("Todas las sucursales");
  expect(rowOf("Ana Pérez").textContent).toContain("Surco");
  await click(rowOf("Ana Pérez"), "Editar acceso");
  await act(async () => { dialog().querySelector<HTMLElement>('[role="checkbox"][aria-checked="true"]')!.click(); });
  await click(dialog(), "Guardar acceso");
  expect(dialog().textContent).toContain("Elige al menos una sucursal.");
  expect(sent("role")).toEqual([]);
});

test("choosing almacenero takes the only warehouse and warns about the chats", async () => {
  const sent = await mount({ role: () => Response.json({ member: { id: "ana", name: "Ana Pérez", email: "ana@example.test", role: "warehouse_keeper", active: true } }) },
    { ...team, places });
  await click(rowOf("Ana Pérez"), "Editar acceso");
  await act(async () => { dialog().querySelector<HTMLButtonElement>('button[role="radio"][value="warehouse_keeper"]')!.click(); });
  expect(dialog().textContent).toContain("WhatsApp");
  await click(dialog(), "Guardar acceso");
  expect(sent("role")[0]!.body).toEqual({ role: "warehouse_keeper", branchIds: [], warehouseIds: [places.warehouses[0]!.id] });
});
