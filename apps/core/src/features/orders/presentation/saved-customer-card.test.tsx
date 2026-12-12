// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { SavedCustomerCard } from "@core/src/features/orders/presentation/saved-customer-card";
import type { SaveChangesResult } from "@core/src/features/orders/presentation/order-edit-schemas";
import { order1042, revisions, savedState } from "@core/src/features/orders/presentation/order-1042.fixture";

const read = vi.hoisted(() => vi.fn());
vi.mock("@core/src/features/orders/presentation/cancellation-client", () => ({ readCancellationOrder: read }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

describe("SavedCustomerCard", () => {
  let root: Root | undefined;
  const onSaved = vi.fn();
  const sent: unknown[] = [];
  let answer: () => SaveChangesResult = () => ({ operation: "save_changes", code: "INTERNAL_ERROR" });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; sent.length = 0; vi.clearAllMocks(); });

  async function mount(patch: Partial<OrderAggregateResponse> = {}) {
    const state = savedState({ order: order1042(patch) });
    const router = createMemoryRouter([{ path: "/", element: <SavedCustomerCard state={state} onSaved={onSaved} />, loader: () => null,
      action: async ({ request }) => { sent.push(await request.json()); return answer(); } }]);
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(<I18nextProvider i18n={i18n}><RouterProvider router={router} /></I18nextProvider>));
  }
  const card = () => document.getElementById("order-customer")!;
  const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
  const button = (name: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLButtonElement>("button")].find(item => item.textContent?.trim() === name || item.getAttribute("aria-label") === name);
  const click = (element: HTMLElement | undefined) => act(async () => { element!.click(); });
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  async function type(id: string, value: string) {
    const element = input(id);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    await act(async () => { setter.call(element, value); element.dispatchEvent(new Event("input", { bubbles: true })); });
  }
  const save = () => act(async () => { dialog()!.querySelector<HTMLFormElement>("form")!.requestSubmit(); });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

  test("shows the customer, a phone link and the link to add billing data", async () => {
    await mount();
    expect(card().textContent).toContain("Jorge Gonzalez");
    expect(card().querySelector("a[href='tel:+51977909427']")?.textContent).toBe("+51 977 909 427");
    expect(button("Agregar datos de facturación", card())).toBeDefined();
    expect(button("Editar cliente", card())).toBeDefined();
  });

  test("shows the billing document over its name", async () => {
    await mount({ billing: { documentType: "tax_id", number: "20601234567", name: "Kira Store SAC", address: null } });
    expect(card().textContent).toContain("RUC 20601234567");
    expect(card().textContent).toContain("Kira Store SAC");
    expect(button("Agregar datos de facturación", card())).toBeUndefined();
  });

  test("names an order without a customer, and a cancelled order offers no edit", async () => {
    await mount({ buyer: null, cancelled: true, status: "cancelled" });
    expect(card().textContent).toContain("Público general");
    expect(button("Editar cliente", card())).toBeUndefined();
    expect(button("Agregar datos de facturación", card())).toBeUndefined();
  });

  test("names a chat order's contact without a name as the WhatsApp chat's customer", async () => {
    await mount({ source: "whatsapp", buyer: { contactId: "00000000-0000-4000-8000-000000000077", name: null, phone: null } });
    expect(card().textContent).toContain("Cliente del chat de WhatsApp");
    expect(card().textContent).not.toContain("Público general");
  });

  test("checks the form before sending anything", async () => {
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-number", "123");
    await save();
    expect(sent).toEqual([]);
    expect(dialog()!.textContent).toContain("El DNI tiene 8 dígitos.");
    expect(dialog()!.textContent).toContain("Completa este campo.");
    expect(document.activeElement).toBe(input("edit-customer-number"));
  });

  test("saves only the customer and billing data on the customer's revision and says so", async () => {
    answer = () => ({ operation: "save_changes", order: order1042({ billing: { documentType: "national_id", number: "12345678", name: "Jorge Gonzalez", address: null } }), revisions, lineCatalog: null, applied: ["customer"] });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-number", "12345678");
    await type("edit-customer-billing-name", "Jorge Gonzalez");
    await save();
    await settle();
    expect(sent).toEqual([{ operation: "save_changes", customer: { base: revisions.customer, value: { name: "Jorge Gonzalez", phone: "+51977909427" },
      billing: { documentType: "national_id", number: "12345678", name: "Jorge Gonzalez", address: null } } }]);
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ applied: ["customer"] }));
    expect(dialog()).toBeNull();
    expect(card().querySelector("[role=status]")?.textContent).toBe("Cliente guardado.");
  });

  test("a customer changed meanwhile keeps the dialog open with its message", async () => {
    answer = () => ({ operation: "save_changes", code: "ORDER_CHANGED", parts: ["customer"] });
    await mount();
    await click(button("Editar cliente", card()));
    await save();
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("cambió mientras lo editabas");
    expect(onSaved).not.toHaveBeenCalled();
  });

  test("an order cancelled meanwhile closes the dialog and says nothing was saved", async () => {
    answer = () => ({ operation: "save_changes", code: "ORDER_CANCELLED" });
    await mount();
    await click(button("Editar cliente", card()));
    await save();
    await settle();
    expect(dialog()).toBeNull();
    expect(card().querySelector("[role=alert]")?.textContent).toContain("El pedido está cancelado");
  });

  test("a save lost offline keeps the data to try again", async () => {
    answer = () => ({ operation: "save_changes", lost: "offline" });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-name", "Ana Torres");
    await save();
    await settle();
    expect(dialog()!.querySelector("[role=alert]")?.textContent).toContain("Revisa tu conexión");
    expect(input("edit-customer-name").value).toBe("Ana Torres");
  });

  test("an answer lost in doubt reads the order and closes when it holds what was sent", async () => {
    answer = () => ({ operation: "save_changes", lost: "in-doubt" });
    read.mockResolvedValue({ success: true, data: order1042({ buyer: { contactId: null, name: "Ana Torres", phone: "+51977909427" } }) });
    await mount();
    await click(button("Editar cliente", card()));
    await type("edit-customer-name", "Ana Torres");
    await save();
    await settle();
    expect(read).toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(card().querySelector("[role=status]")?.textContent).toBe("Cliente guardado.");
  });
});
