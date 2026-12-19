// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { billingBuyerOf, useOrderSaleDocumentActions, type OrderSaleDocumentActionsProps } from "@core/src/features/invoicing/presentation/order-sale-document-actions";
import type { SaleDocumentApi } from "@core/src/features/invoicing/presentation/sale-document-client";
import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

type Attempt = Extract<SaleDocumentCardJson, { kind: "tax_document" }>;
const attempt = (taxDocument: Partial<Attempt["taxDocument"]> = {}, over: Partial<Omit<Attempt, "taxDocument">> = {}): Attempt => ({
  kind: "tax_document",
  taxDocument: { id: "00000000-0000-4000-8000-000000000124", kind: "consumer", series: "B001", number: 124, status: "issued", issuedAt: "2026-11-30T15:15:00.000Z", buyer: { kind: "anonymous" },
    totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: { kind: "accepted", description: null }, rejection: null, overdue: false, ...taxDocument }, ...over });
const none = (blocking: Extract<SaleDocumentCardJson, { kind: "none" }>["blocking"] = null): SaleDocumentCardJson => ({ kind: "none", blocking });
const rejectedWith = (reason: "tax_authority_rejected" | "provider_rejected" | "duplicate_number", providerMessage: string | null = null) =>
  attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason, providerMessage, afterIssue: false } });

function fakeApi(over: Partial<SaleDocumentApi> = {}): SaleDocumentApi {
  return {
    read: vi.fn(async () => ok<SaleDocumentCardJson>(none())),
    preview: vi.fn(async (kind) => ok({ kind, series: kind === "consumer" ? "B001" : "F001", issueDate: "2026-11-30", buyerRequiredAbove: 700, digest: "d",
      lines: [{ description: "Traje", unit: "product" as const, quantity: 1, unitPrice: 89, total: 89, base: 75.42, tax: 13.58 }], totals: { taxable: 75.42, tax: 13.58, total: 89 } })),
    issue: vi.fn(async () => ok(attempt())),
    check: vi.fn(async () => ok(attempt())),
    download: vi.fn(async () => ok(null)),
    ...over,
  };
}

/** The header as the order view lays it out: the number line, the tax document button, **Más acciones**, the notices and the overlays. */
function Harness(props: OrderSaleDocumentActionsProps) {
  const taxDocument = useOrderSaleDocumentActions(props);
  return <div>
    <p data-testid="number">{taxDocument.number}</p>
    {taxDocument.button}
    {taxDocument.menuItems.length > 0 && <DropdownMenu><DropdownMenuTrigger>Más acciones</DropdownMenuTrigger><DropdownMenuContent>{taxDocument.menuItems}</DropdownMenuContent></DropdownMenu>}
    <div data-testid="notices">{taxDocument.notices}</div>
    {taxDocument.overlays}
  </div>;
}

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.useRealTimers(); vi.restoreAllMocks(); });

const base = { orderCancelled: false, settingsHref: "/es-PE/settings/invoicing", money: (amount: number) => `S/ ${amount.toFixed(2)}`,
  payments: { confirmed: 89, total: 89 }, deliveryUndefined: false, billing: null };
async function mount(props: Partial<OrderSaleDocumentActionsProps> & { card: SaleDocumentCardJson | null }) {
  const full = { ...base, api: fakeApi(), onChange: vi.fn(), ...props };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><Harness {...full} /></I18nextProvider>));
  return full;
}
const text = () => (document.body.textContent ?? "").replaceAll(" ", " ");
const number = () => document.querySelector('[data-testid=number]')?.textContent ?? "";
const notices = () => document.querySelector('[data-testid=notices]')?.textContent ?? "";
const buttons = () => [...document.body.querySelectorAll<HTMLElement>("button, [role=menuitem]")];
/** Buttons read their visible text: the short 390 px label is hidden by CSS, so it is cut out here. */
const nameOf = (element: HTMLElement) => [...element.childNodes].filter((node) => !(node instanceof HTMLElement && node.classList.contains("sm:hidden"))).map((node) => node.textContent).join("").trim();
const button = (name: string) => buttons().find((element) => nameOf(element) === name);
const click = (element: Element | undefined) => { expect(element).toBeDefined(); return act(async () => { (element as HTMLElement).click(); }); };
const open = (name: string) => { const trigger = button(name); expect(trigger).toBeDefined(); return act(async () => { trigger!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }); };
const item = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((element) => element.textContent?.trim() === name);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const polite = () => document.body.querySelector('[aria-live=polite]')?.textContent;
const alerts = () => [...document.body.querySelectorAll('[role=alert], [aria-live=assertive]')].map((node) => node.textContent).join("|");
const dialog = () => document.querySelector('[role=dialog]');

describe("billingBuyerOf", () => {
  test("a RUC fills the factura with its address and leaves the boleta empty; a DNI fills only the boleta", () => {
    const ruc = { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Lima 123" };
    expect(billingBuyerOf(ruc, "business")).toEqual({ kind: "business", taxId: "20601234567", legalName: "Comercial Kira S.A.C.", address: "Av. Lima 123" });
    expect(billingBuyerOf(ruc, "consumer")).toBeNull();
    const dni = { documentType: "national_id" as const, number: "12345678", name: "Jorge Luis", address: null };
    expect(billingBuyerOf(dni, "consumer")).toEqual({ kind: "person", document: { type: "national_id", number: "12345678" }, name: "Jorge Luis" });
    expect(billingBuyerOf(dni, "business")).toBeNull();
    expect(billingBuyerOf(null, "consumer")).toBeNull();
  });
});

describe("useOrderSaleDocumentActions", () => {
  test("a company outside Peru or with invoicing off gets no button, no items and no number", async () => {
    await mount({ card: { kind: "unavailable" } });
    expect(document.querySelector("button")).toBeNull();
    expect(text()).toBe("");
  });

  test("without a complete profile Emitir comprobante says so and offers Configurar facturación", async () => {
    await mount({ card: { kind: "no_profile" } });
    await open("Emitir comprobante");
    expect(text()).toContain("Completa tus datos de facturación para emitir.");
    expect(item("Configurar facturación")?.getAttribute("href")).toBe("/es-PE/settings/invoicing");
    expect(item("Boleta")).toBeUndefined();
  });

  test("nothing issued: Emitir comprobante › Boleta opens the dialog on Boleta and no number shows", async () => {
    const { api } = await mount({ card: none() });
    expect(number()).toBe("");
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    expect(api.preview).toHaveBeenCalledWith("consumer");
    expect(dialog()?.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe("Boleta");
  });

  test("the order's RUC prefills Factura with its address; Boleta on the same order opens with the buyer empty", async () => {
    const billing = { documentType: "tax_id" as const, number: "20601234567", name: "Comercial Kira S.A.C.", address: "Av. Lima 123" };
    await mount({ card: none(), billing });
    await open("Emitir comprobante");
    await click(item("Factura"));
    await settle();
    expect((document.getElementById("sale-document-tax-id") as HTMLInputElement).value).toBe("20601234567");
    expect((document.getElementById("sale-document-legal-name") as HTMLInputElement).value).toBe("Comercial Kira S.A.C.");
    expect((document.getElementById("sale-document-address") as HTMLInputElement).value).toBe("Av. Lima 123");
    await click(button("Cancelar"));
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    expect((document.getElementById("sale-document-document-number") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("sale-document-name") as HTMLInputElement).value).toBe("");
  });

  describe("the confirmation before issuing", () => {
    const unpaid = { payments: { confirmed: 40, total: 89 } };

    test("an unpaid order asks first, in plain sentences, before the issue dialog", async () => {
      const { api } = await mount({ card: none(), ...unpaid, deliveryUndefined: true });
      await open("Emitir comprobante");
      await click(item("Boleta"));
      expect(dialog()?.textContent).toContain("¿Emitir de todos modos?");
      expect(dialog()?.textContent).toContain("Los pagos confirmados (S/ 40.00) no cubren el total del pedido (S/ 89.00). La boleta o factura se emite por el total.");
      expect(dialog()?.textContent).toContain("El pedido no tiene entrega definida; el comprobante no incluirá entrega.");
      expect(dialog()?.querySelector("ul, li")).toBeNull();
      expect(api.preview).not.toHaveBeenCalled();
    });

    test("Volver issues nothing and returns the focus to the tax document button; Emitir de todos modos opens the dialog", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout"] });
      const { api } = await mount({ card: none(), ...unpaid });
      await open("Emitir comprobante");
      await click(item("Factura"));
      await click(button("Volver"));
      await act(async () => { vi.runAllTimers(); });
      expect(dialog()).toBeNull();
      expect(document.activeElement?.id).toBe("order-sale-document-button");
      vi.useRealTimers();
      await open("Emitir comprobante");
      await click(item("Factura"));
      await click(button("Emitir de todos modos"));
      await settle();
      expect(api.preview).toHaveBeenCalledWith("business");
    });

    test("the confirmation has no line about a cancelled order, because it cannot be issued", async () => {
      await mount({ card: none(), payments: { confirmed: 10, total: 89 } });
      await open("Emitir comprobante");
      await click(item("Boleta"));
      expect(dialog()?.textContent).toContain("¿Emitir de todos modos?");
      expect(dialog()?.textContent).not.toContain("cancelado");
    });
  });

  test("disables Boleta and Factura on a cancelled order with its reason", async () => {
    for (const props of [{ card: none("cancelled") }, { card: none(), orderCancelled: true }]) {
      await mount(props);
      await open("Emitir comprobante");
      expect(text()).toContain("El pedido está cancelado: no se puede emitir boleta ni factura.");
      expect(item("Boleta")?.hasAttribute("data-disabled")).toBe(true);
      expect(item("Factura")?.hasAttribute("data-disabled")).toBe(true);
      act(() => root?.unmount()); document.body.innerHTML = "";
    }
  });

  test("an order without amount offers Boleta and Factura disabled, with the reason", async () => {
    await mount({ card: none("nothing_to_invoice") });
    await open("Emitir comprobante");
    expect(text()).toContain("Este pedido no tiene importe para emitir.");
    expect(item("Boleta")?.hasAttribute("data-disabled")).toBe(true);
    expect(item("Factura")?.hasAttribute("data-disabled")).toBe(true);
  });

  test("an issued boleta shows its number, Imprimir comprobante downloads the PDF and Más acciones offers Descargar XML", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: attempt(), api: fakeApi({ download }) });
    expect(number()).toBe("Boleta B001-124");
    await click(button("Imprimir comprobante"));
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
    await open("Más acciones");
    expect(item("Comprobar en SUNAT")).toBeUndefined();
    download.mockResolvedValueOnce(err({ code: "FILE_UNAVAILABLE", message: "x" }) as never);
    await click(item("Descargar XML"));
    expect(download).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000000124", "xml", "B001-124.xml");
    expect(alerts()).toContain("No se pudo descargar el XML. Inténtalo de nuevo.");
  });

  test("SUNAT not confirmed yet adds Comprobar en SUNAT; a tax document voided at SUNAT says so next to its number", async () => {
    const check = vi.fn(async () => ok<SaleDocumentCardJson>(attempt()));
    await mount({ card: attempt({ taxAuthority: { kind: "stopped", description: null } }), api: fakeApi({ check }) });
    expect(number()).toBe("Boleta B001-124");
    await open("Más acciones");
    await click(item("Comprobar en SUNAT"));
    expect(check).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: attempt({ taxAuthority: { kind: "voided", description: null } }) });
    expect(number()).toBe("Boleta B001-124 · anulada en SUNAT");
  });

  test("shows «Boleta B001-124 · enviando a SUNAT» and Imprimir comprobante for a queued tax document", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }), api: fakeApi({ download }) });
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
    expect(item("Boleta")).toBeUndefined();
    await click(button("Imprimir comprobante"));
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
    expect(alerts()).not.toContain("No se pudo descargar");
  });

  test("a failed PDF download says so under the header, whatever the tax document's state", async () => {
    const download = vi.fn(async () => err({ code: "PDF_RENDER_FAILED", message: "x" }));
    await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }), api: fakeApi({ download }) });
    await click(button("Imprimir comprobante"));
    expect(alerts()).toContain("No se pudo descargar el PDF. Inténtalo de nuevo.");
  });

  test("a rejected and an overdue tax document show the info line and no notice, nor an announcement", async () => {
    await mount({ card: rejectedWith("provider_rejected", "El DNI no existe") });
    expect(number()).toBe("Boleta B001-124 · rechazada");
    expect(button("Imprimir comprobante")).toBeDefined();
    expect(notices()).toBe("");
    expect(alerts()).toBe("");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null, overdue: true }) });
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
    expect(button("Imprimir comprobante")).toBeDefined();
    expect(notices()).toBe("");
    expect(alerts()).toBe("");
    expect(document.querySelector("[data-variant=warning]")).toBeNull();
  });

  test("an unconfirmed tax document prints, reads «· sin confirmar» and never offers Boleta or Factura", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }), api: fakeApi({ download }) });
    expect(number()).toBe("Boleta B001-124 · sin confirmar");
    expect(item("Boleta")).toBeUndefined();
    await click(button("Imprimir comprobante"));
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
  });

  test("an unconfirmed tax document offers Comprobar ahora in Más acciones, and says so when the check fails; a queued one offers nothing", async () => {
    const check = vi.fn(async () => err({ code: "UNAVAILABLE", message: "x" }));
    await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }), api: fakeApi({ check }) });
    await open("Más acciones");
    await click(item("Comprobar ahora"));
    expect(check).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124");
    expect(alerts()).toContain("No pudimos comprobarlo. Inténtalo en unos minutos.");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }) });
    expect(document.body.textContent).not.toContain("Comprobar ahora");
  });

  test("offers no issue for an order with a rejected tax document", async () => {
    const rejected = attempt({ kind: "business", series: "F001", number: 7, status: "rejected", issuedAt: "2026-11-30T15:15:00.000Z", taxAuthority: null,
      buyer: { kind: "business", taxId: "20601234567", legalName: "Bodega Rosita S.A.C.", address: "Av. Lima 123" }, rejection: { reason: "tax_authority_rejected", providerMessage: null, afterIssue: true } });
    await mount({ card: rejected, billing: { documentType: "tax_id", number: "20100000001", name: "Otra", address: null } });
    expect(number()).toBe("Factura F001-7 · rechazada");
    expect(button("Emitir comprobante")).toBeUndefined();
    expect(item("Factura")).toBeUndefined();
  });

  test("a tax document that could not be read says so in the menu and Reintentar reads it again", async () => {
    const api = fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(attempt())) });
    await mount({ card: null, api });
    await open("Emitir comprobante");
    expect(text()).toContain("No pudimos cargar la boleta o factura.");
    await click(item("Reintentar"));
    expect(number()).toBe("Boleta B001-124");
  });

  test("issuing closes the dialog, prints the tax document, announces it, focuses the tax document button and tells the order view", async () => {
    const issued = attempt({ taxAuthority: { kind: "pending", description: null } });
    const download = vi.fn(async () => ok(null));
    const api = fakeApi({ issue: vi.fn(async () => ok<SaleDocumentCardJson>(issued)), download });
    const { onChange } = await mount({ card: none(), api });
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    await click(button("Emitir boleta"));
    await settle();
    expect(dialog()).toBeNull();
    expect(number()).toBe("Boleta B001-124");
    expect(polite()).toBe("Boleta B001-124 emitida.");
    expect(document.activeElement?.id).toBe("order-sale-document-button");
    expect(onChange).toHaveBeenCalledWith(issued);
    // Issuing prints it at once.
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
  });

  test("closes the dialog, downloads the PDF and announces the boleta after issuing", async () => {
    const queued = attempt({ status: "queued", issuedAt: null, taxAuthority: null });
    const download = vi.fn(async () => ok(null));
    const api = fakeApi({ issue: vi.fn(async () => ok<SaleDocumentCardJson>(queued)), download });
    await mount({ card: none(), api });
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    await click(button("Emitir boleta"));
    await settle();
    expect(dialog()).toBeNull();
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
    expect(polite()).toBe("Boleta B001-124 lista. La estamos enviando a SUNAT.");
    expect(document.activeElement?.id).toBe("order-sale-document-button");
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
  });

  test("an order cancelled while the dialog was open closes it, says so and offers no issue", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "ORDER_CANCELLED", message: "x" })), read: vi.fn(async () => ok<SaleDocumentCardJson>(none("cancelled"))) });
    await mount({ card: none(), api });
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    await click(button("Emitir boleta"));
    await settle();
    expect(dialog()).toBeNull();
    expect(alerts()).toContain("El pedido está cancelado: no se puede emitir boleta ni factura.");
  });

  describe("the refresh while a tax document waits for an answer", () => {
    test("a rejection that arrives by the refresh shows no notice and no alert", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const api = fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(rejectedWith("tax_authority_rejected"))) });
      await mount({ card: attempt({ taxAuthority: { kind: "pending", description: null } }), api });
      await act(async () => { vi.advanceTimersByTime(10000); });
      expect(api.read).toHaveBeenCalledTimes(1);
      expect(number()).toBe("Boleta B001-124 · rechazada");
      expect(alerts()).toBe("");
      expect(notices()).toBe("");
    });

    test("it stops while the tab is hidden and reads once when shown", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const visibility = vi.spyOn(document, "visibilityState", "get");
      const pending = attempt({ status: "queued", issuedAt: null, taxAuthority: null });
      const api = fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(pending)) });
      await mount({ card: pending, api });
      visibility.mockReturnValue("visible");
      await act(async () => { vi.advanceTimersByTime(10000); });
      expect(api.read).toHaveBeenCalledTimes(1);
      visibility.mockReturnValue("hidden");
      await act(async () => { vi.advanceTimersByTime(60000); });
      expect(api.read).toHaveBeenCalledTimes(1);
      visibility.mockReturnValue("visible");
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      expect(api.read).toHaveBeenCalledTimes(2);
    });

    test("a queued or unconfirmed tax document keeps refreshing, and a resolved tax document never refreshes", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const api = fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }))) });
      await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }), api });
      await act(async () => { vi.advanceTimersByTime(10000); });
      expect(api.read).toHaveBeenCalledTimes(1);
      act(() => root?.unmount()); document.body.innerHTML = "";
      const quiet = fakeApi();
      await mount({ card: attempt(), api: quiet });
      await act(async () => { vi.advanceTimersByTime(60000); });
      expect(quiet.read).not.toHaveBeenCalled();
    });

    test("SUNAT accepting a tax document by the refresh is announced politely", async () => {
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      const api = fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(attempt({ taxAuthority: { kind: "accepted", description: null } }))) });
      await mount({ card: attempt({ taxAuthority: { kind: "pending", description: null } }), api });
      await act(async () => { vi.advanceTimersByTime(10000); });
      expect(polite()).toBe("SUNAT aceptó la boleta B001-124.");
    });
  });
});
