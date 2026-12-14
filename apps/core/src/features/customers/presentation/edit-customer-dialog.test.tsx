// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, data, RouterProvider, useLoaderData } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { CustomerDetailJson } from "@shared/contracts/customer-detail";
import { EditCustomer } from "@core/src/features/customers/presentation/edit-customer-dialog";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const carlaId = "00000000-0000-4000-8000-0000000000c1";
const rosaId = "00000000-0000-4000-8000-0000000000c2";
const anaId = "00000000-0000-4000-8000-0000000000c3";
const revision = (n: number) => `${String(n).repeat(43)}`;
const carla: CustomerDetailJson = { id: carlaId, name: "Carla Ríos", phone: "+51977909427", document: { type: "national_id", number: "45678912" }, lastDelivery: null, lastBilling: null, revision: revision(1) };

describe("EditCustomer", () => {
  let root: Root | undefined;
  const sent: unknown[] = [];
  let answer: (body: unknown) => Promise<unknown> | unknown = () => data({ kind: "unavailable" }, { status: 503 });
  let stored: { customer: CustomerDetailJson; failed: boolean } = { customer: carla, failed: false };
  let loads = 0;
  beforeEach(() => { stored = { customer: carla, failed: false }; loads = 0; });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; sent.length = 0; vi.clearAllMocks(); });

  function Probe() {
    const loaded = useLoaderData<{ customer: CustomerDetailJson; failed: boolean }>();
    const [opened] = useState(0);
    return <EditCustomer key={opened} customer={loaded.customer} reload={{ token: loaded, failed: loaded.failed }} />;
  }
  async function mount() {
    const router = createMemoryRouter([{ path: "/es-PE/customers/:customerId", element: <Probe />, loader: () => { loads += 1; return { ...stored }; },
      action: async ({ request }) => { const body: unknown = await request.json(); sent.push(body); return answer(body); } }], { initialEntries: [`/es-PE/customers/${carlaId}`] });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  }
  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
  const toast = () => document.querySelector("[data-slot=toast-message]")?.textContent;
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent?.trim() === name || item.getAttribute("aria-label") === name);
  const click = (element: HTMLElement | undefined) => act(async () => { element!.click(); });
  const field = (label: string) => dialog()!.querySelector<HTMLInputElement>(`input[aria-label="${label}"], input#${CSS.escape(dialog()!.querySelector<HTMLLabelElement>(`label`) ? [...dialog()!.querySelectorAll("label")].find((item) => item.textContent === label)?.htmlFor ?? "none" : "none")}`)!;
  async function type(element: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const save = () => act(async () => { dialog()!.querySelector<HTMLFormElement>("form")!.requestSubmit(); });
  const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
  async function open() { await click(button("Editar datos del cliente")); }

  test("sends only the fields the seller changed", async () => {
    answer = () => data({ kind: "saved", customer: { ...carla, name: "Carla R. Ríos" } });
    await mount(); await open();
    await type(field("Nombre"), "  Carla R. Ríos ");
    await save(); await settle();
    expect(sent).toEqual([{ revision: carla.revision, name: "Carla R. Ríos" }]);
    expect(dialog()).toBeNull();
    await open();
    await type(field("Celular"), "");
    await type(field("Número"), "");
    await save();
    expect(dialog()!.textContent).toContain("Escribe el documento o el celular.");
    expect(sent).toHaveLength(1);
    await type(field("Número"), "");
    await type(field("Número"), "45678921");
    await save(); await settle();
    expect(sent[1]).toEqual({ revision: carla.revision, phone: null, document: { type: "national_id", number: "45678921" } });
  });

  test("shows both conflict messages with links that open in a new tab", async () => {
    answer = () => data({ kind: "taken", phoneOwner: { id: rosaId, name: "Rosa Díaz" }, documentOwner: { id: anaId, name: "Ana Paz" } }, { status: 409 });
    await mount(); await open();
    await type(field("Celular"), "988114567");
    await save(); await settle();
    const text = dialog()!.textContent!;
    expect(text).toContain("Este celular ya es de Rosa Díaz.");
    expect(text).toContain("Este documento ya es de Ana Paz.");
    const links = [...dialog()!.querySelectorAll<HTMLAnchorElement>("a[target=_blank]")];
    expect(links.map((link) => [link.textContent, link.getAttribute("aria-label"), link.getAttribute("href"), link.rel])).toEqual([
      ["Ver Rosa Díaz", "Ver Rosa Díaz (se abre en otra pestaña)", `/es-PE/customers/${rosaId}`, "noreferrer"],
      ["Ver Ana Paz", "Ver Ana Paz (se abre en otra pestaña)", `/es-PE/customers/${anaId}`, "noreferrer"],
    ]);
    expect(field("Celular").value).toBe("988114567");
    expect(document.activeElement).toBe(field("Celular"));
  });

  test("shows the current data after a concurrent change", async () => {
    answer = () => data({ kind: "changed", customer: { ...carla, phone: "+51900000001", revision: revision(2) } }, { status: 409 });
    await mount(); await open();
    await type(field("Nombre"), "Carla R. Ríos");
    await save(); await settle();
    expect(dialog()!.textContent).toContain("Este cliente cambió mientras lo editabas. Revisa los datos actuales y guarda de nuevo.");
    expect(field("Celular").value).toBe("900000001");
    expect(field("Nombre").value).toBe("Carla Ríos");
    answer = () => data({ kind: "saved", customer: carla });
    await type(field("Nombre"), "Carla R. Ríos");
    await save(); await settle();
    expect(sent[1]).toEqual({ revision: revision(2), name: "Carla R. Ríos" });
  });

  test("closes as saved when the in-doubt check finds what was typed", async () => {
    answer = () => { stored = { customer: { ...carla, name: "Carla R. Ríos" }, failed: false }; return data({ lost: "in-doubt" }, { status: 503 }); };
    await mount(); await open();
    await type(field("Nombre"), "Carla R. Ríos");
    await save(); await settle(); await settle();
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Cliente guardado.");
    expect(sent).toHaveLength(1);
  });

  test("stays open with the not-saved message when the in-doubt check fails", async () => {
    answer = () => { stored = { customer: carla, failed: true }; return data({ lost: "in-doubt" }, { status: 503 }); };
    await mount(); await open();
    await type(field("Nombre"), "Carla R. Ríos");
    await save(); await settle(); await settle();
    expect(dialog()!.textContent).toContain("No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.");
    expect(field("Nombre").value).toBe("Carla R. Ríos");
    expect(toast()).toBeUndefined();
  });

  test("ignores an answer that arrives after the dialog closed", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    answer = async () => { await gate; return data({ kind: "saved", customer: { ...carla, name: "Carla R. Ríos" } }); };
    await mount(); await open();
    await type(field("Nombre"), "Carla R. Ríos");
    await save();
    await click(button("Cancelar"));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(button("Editar datos del cliente"));
    release(); await settle();
    expect(dialog()).toBeNull();
    expect(toast()).toBeUndefined();
  });

  test("refuses a 121-character name under Nombre without sending", async () => {
    await mount(); await open();
    await type(field("Nombre"), "a".repeat(121));
    await save();
    expect(sent).toHaveLength(0);
    expect(dialog()!.textContent).toContain("El nombre admite hasta 120 caracteres.");
    expect(field("Nombre").getAttribute("aria-describedby")).toBe(dialog()!.querySelector("[id$=-name-error]")!.id);
    expect(document.activeElement).toBe(field("Nombre"));
  });

  test("keeps the form and shows the not-saved message when the save was not sent, and saves once on Guardar", async () => {
    answer = () => data({ lost: "offline" }, { status: 503 });
    await mount(); await open();
    await type(field("Nombre"), "Carla R. Ríos");
    await save(); await settle();
    expect(dialog()!.textContent).toContain("No se pudo guardar el cliente. Revisa tu conexión e inténtalo de nuevo.");
    expect(field("Nombre").value).toBe("Carla R. Ríos");
    answer = () => data({ kind: "saved", customer: { ...carla, name: "Carla R. Ríos" } });
    await save(); await settle();
    expect(sent).toHaveLength(2);
    expect(dialog()).toBeNull();
    expect(toast()).toBe("Cliente guardado.");
    expect(loads).toBeGreaterThan(0);
  });
});
