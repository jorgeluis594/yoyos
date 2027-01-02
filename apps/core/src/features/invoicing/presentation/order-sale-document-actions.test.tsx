// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@core/app/components/ui/dropdown-menu";
import { billingBuyerOf } from "@core/src/features/invoicing/domain/billing-buyer";
import { useOrderSaleDocumentActions, type OrderSaleDocumentActionsProps } from "@core/src/features/invoicing/presentation/order-sale-document-actions";
import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import type { SalesNotePreviewJson } from "@core/src/features/invoicing/presentation/schemas";
import { saleDocumentsPath, salesNotePath, serveSaleDocuments, type SaleDocumentServer, type SalesNoteServer, type TaxDocumentServer } from "@core/tests/sale-document-server";
import type { OrderTaxDocumentJson } from "@shared/contracts/order-tax-document";
import "@core/tests/render-with-queries";
import { QueryClientProvider } from "@tanstack/react-query";
import { createQueryClient } from "@core/app/lib/query-client";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

type Attempt = Extract<SaleDocumentCardJson, { kind: "tax_document" }>;
const attempt = (taxDocument: Partial<Attempt["taxDocument"]> = {}, over: Partial<Omit<Attempt, "taxDocument">> = {}): Attempt => ({
  kind: "tax_document",
  taxDocument: { id: "00000000-0000-4000-8000-000000000124", kind: "consumer", series: "B001", number: 124, status: "issued", issuedAt: "2026-11-30T15:15:00.000Z", buyer: { kind: "anonymous" },
    totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: { kind: "accepted", description: null }, rejection: null, overdue: false, ...taxDocument }, salesNote: null, ...over });
const none = (blocking: Extract<SaleDocumentCardJson, { kind: "open" }>["blocking"] = null): SaleDocumentCardJson => ({ kind: "open", profileComplete: true, salesNote: null, blocking });
const rejectedWith = (reason: "tax_authority_rejected" | "provider_rejected" | "duplicate_number", providerMessage: string | null = null) =>
  attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason, providerMessage, afterIssue: false } });

const noteRow = { id: "00000000-0000-4000-8000-000000000a15", series: "NV01", number: 15 };
const salesNotePreview = (over: Partial<SalesNotePreviewJson> = {}): SalesNotePreviewJson => ({ series: "NV01", issueDate: "2026-12-18", total: 89, digest: "digest-89",
  lines: [{ description: "Traje", quantity: 1, unitPrice: 89, total: 89 }], ...over });

function fakeApi(over: Partial<SaleDocumentServer> = {}): SaleDocumentServer {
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
    {taxDocument.send}
    {taxDocument.button}
    {taxDocument.menuItems.length > 0 && <DropdownMenu><DropdownMenuTrigger>Más acciones</DropdownMenuTrigger><DropdownMenuContent>{taxDocument.menuItems}</DropdownMenuContent></DropdownMenu>}
    <div data-testid="notices">{taxDocument.notices}</div>
    {taxDocument.overlays}
  </div>;
}

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const fakeSalesNoteApi = (): SalesNoteServer => ({ preview: vi.fn(async () => ok(salesNotePreview())), issue: vi.fn(async () => ok(noteRow)) });
const base = { orderId: "o", saleDocumentsPath, salesNotePath, customerName: "Carla Ríos", orderCancelled: false, settingsHref: "/es-PE/settings/invoicing", money: (amount: number) => `S/ ${amount.toFixed(2)}`,
  payments: { confirmed: 89, total: 89 }, deliveryUndefined: false, billing: null };
async function mount({ api = fakeApi(), salesNoteApi = fakeSalesNoteApi(), taxApi, ...props }: Partial<OrderSaleDocumentActionsProps> & { card: SaleDocumentCardJson | null; api?: SaleDocumentServer; salesNoteApi?: SalesNoteServer; taxApi?: TaxDocumentServer }) {
  const full = { ...base, onChange: vi.fn(), ...props };
  const fetchStub = serveSaleDocuments(api, salesNoteApi, taxApi);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  const client = createQueryClient();
  const render = (next: Partial<OrderSaleDocumentActionsProps> = {}) => act(async () => root!.render(
    <QueryClientProvider client={client}><I18nextProvider i18n={i18n}><Harness {...full} {...next} /></I18nextProvider></QueryClientProvider>));
  await render();
  return { ...full, api, salesNoteApi, fetchStub, render };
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
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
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
    await mount({ card: { kind: "open", profileComplete: false, salesNote: null, blocking: null } });
    await open("Emitir comprobante");
    expect(text()).toContain("Completa tus datos de facturación para emitir.");
    expect(item("Configurar facturación")?.getAttribute("href")).toBe("/es-PE/settings/invoicing");
    expect(item("Boleta")).toBeUndefined();
  });

  test("nothing issued: Emitir comprobante › Boleta opens «Emitir boleta» and no number shows", async () => {
    const { api } = await mount({ card: none() });
    expect(number()).toBe("");
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    expect(api.preview).toHaveBeenCalledWith("consumer");
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Emitir boleta");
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
      expect(text()).toContain("El pedido está cancelado: no se puede emitir un comprobante.");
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
    const saved: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { saved.push(this.download); });
    await click(button("Imprimir comprobante"));
    await settle();
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf");
    expect(saved).toEqual(["B001-124.pdf"]);
    await open("Más acciones");
    expect(item("Comprobar en SUNAT")).toBeUndefined();
    download.mockResolvedValueOnce(err({ code: "FILE_UNAVAILABLE", message: "x" }) as never);
    await click(item("Descargar XML"));
    expect(download).toHaveBeenLastCalledWith("00000000-0000-4000-8000-000000000124", "xml");
    expect(alerts()).toContain("No se pudo descargar el XML. Inténtalo de nuevo.");
  });

  test("a download that fails is said although another one was asked meanwhile", async () => {
    let fail!: () => void;
    const download = vi.fn(async () => ok(null)).mockImplementationOnce(() => new Promise<never>((resolve) => { fail = () => resolve(err({ code: "FILE_UNAVAILABLE", message: "x" }) as never); }));
    await mount({ card: attempt(), api: fakeApi({ download }) });
    await click(button("Imprimir comprobante"));
    await open("Más acciones");
    await click(item("Descargar XML"));
    await settle();
    await act(async () => fail());
    await settle();
    expect(alerts()).toContain("No se pudo descargar el PDF. Inténtalo de nuevo.");
    await click(button("Imprimir comprobante"));
    await settle();
    expect(alerts()).not.toContain("No se pudo descargar");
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
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf");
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
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf");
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
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf");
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
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf");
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
    expect(alerts()).toContain("El pedido está cancelado: no se puede emitir un comprobante.");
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
      await act(async () => { document.dispatchEvent(new Event("visibilitychange", { bubbles: true })); });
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

describe("reads of the sale document", () => {
  test("opening an order does not read its sale document again", async () => {
    const { api } = await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }) });
    await settle();
    expect(api.read).not.toHaveBeenCalled();
  });

  test("a sale document read that started before issuing never replaces the issued one", async () => {
    let release!: () => void;
    const read = vi.fn(() => new Promise<ReturnType<typeof ok<SaleDocumentCardJson>>>((resolve) => { release = () => resolve(ok(none())); }));
    const issued = attempt({ status: "queued", issuedAt: null, taxAuthority: null });
    await mount({ card: none(), api: fakeApi({ read, issue: vi.fn(async () => ok<SaleDocumentCardJson>(issued)) }),
      salesNoteApi: { ...fakeSalesNoteApi(), issue: vi.fn(async () => err({ code: "ORDER_HAS_SALES_NOTE", message: "x" })) } });
    await open("Emitir comprobante");
    await click(item("Nota de venta"));
    await settle();
    await click(button("Emitir nota de venta"));
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    await open("Emitir comprobante");
    await click(item("Boleta"));
    await settle();
    await click(button("Emitir boleta"));
    await settle();
    await act(async () => release());
    await settle();
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
  });

  test("a sale document read that started before a check never replaces its answer", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const unconfirmed = attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null });
    let release!: () => void;
    const read = vi.fn(() => new Promise<ReturnType<typeof ok<SaleDocumentCardJson>>>((resolve) => { release = () => resolve(ok(unconfirmed)); }));
    await mount({ card: unconfirmed, api: fakeApi({ read }) });
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(read).toHaveBeenCalledTimes(1);
    await open("Más acciones");
    await click(item("Comprobar ahora"));
    await settle();
    await act(async () => release());
    await settle();
    expect(number()).toBe("Boleta B001-124");
  });

  test("a loader that could not read the card says so and Reintentar reads it again", async () => {
    const view = await mount({ card: attempt(), api: fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(attempt())) }) });
    await view.render({ card: null });
    await settle();
    expect(number()).toBe("");
    await open("Emitir comprobante");
    expect(text()).toContain("No pudimos cargar la boleta o factura.");
    await click(item("Reintentar"));
    await settle();
    expect(number()).toBe("Boleta B001-124");
  });
});

describe("useOrderSaleDocumentActions with a nota de venta", () => {
  const withNote = (over: Partial<Extract<SaleDocumentCardJson, { kind: "open" }>> = {}): SaleDocumentCardJson => ({ kind: "open", profileComplete: true, salesNote: noteRow, blocking: null, ...over });
  const issueNote = async () => { await open("Emitir comprobante"); await click(item("Nota de venta")); await settle(); };

  test("offers Boleta, Factura and Nota de venta on an order without documents", async () => {
    await mount({ card: none() });
    await open("Emitir comprobante");
    for (const name of ["Boleta", "Factura", "Nota de venta"]) expect(item(name)?.hasAttribute("data-disabled")).toBe(false);
    expect(item("Imprimir nota de venta")).toBeUndefined();
  });
  test("disables Boleta, Factura and Nota de venta on a cancelled order without documents and says it is cancelled", async () => {
    await mount({ card: none("cancelled") });
    await open("Emitir comprobante");
    expect(text()).toContain("El pedido está cancelado: no se puede emitir un comprobante.");
    for (const name of ["Boleta", "Factura", "Nota de venta"]) expect(item(name)?.hasAttribute("data-disabled")).toBe(true);
  });
  test("shows Imprimir nota de venta as the button on a cancelled order with only a sales note", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: withNote({ blocking: "cancelled" }), orderCancelled: true, api: fakeApi({ download }) });
    expect(number()).toBe("Nota de venta NV01-15");
    await click(button("Imprimir nota de venta"));
    expect(download).toHaveBeenCalledWith(noteRow.id, "pdf");
  });
  test("offers Nota de venta and the billing setup line when the fiscal profile is missing", async () => {
    await mount({ card: { kind: "open", profileComplete: false, salesNote: null, blocking: null } });
    await open("Emitir comprobante");
    expect(text()).toContain("Completa tus datos de facturación para emitir.");
    expect(item("Configurar facturación")).toBeDefined();
    expect(item("Boleta")).toBeUndefined();
    expect(item("Nota de venta")?.hasAttribute("data-disabled")).toBe(false);
  });
  test("offers Boleta, Factura and Imprimir nota de venta when the order has only a sales note", async () => {
    await mount({ card: withNote() });
    expect(number()).toBe("Nota de venta NV01-15");
    await open("Emitir comprobante");
    expect(item("Boleta")?.hasAttribute("data-disabled")).toBe(false);
    expect(item("Factura")?.hasAttribute("data-disabled")).toBe(false);
    expect(item("Imprimir nota de venta")).toBeDefined();
    expect(item("Nota de venta")).toBeUndefined();
  });
  test("shows Imprimir comprobante and adds Imprimir nota de venta to Más acciones when the order has a boleta and a sales note", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: attempt({}, { salesNote: noteRow }), api: fakeApi({ download }) });
    expect(button("Imprimir comprobante")).toBeDefined();
    await open("Más acciones");
    await click(item("Imprimir nota de venta"));
    expect(download).toHaveBeenCalledWith(noteRow.id, "pdf");
  });
  test("shows the tax document first and the sales note after it in the info line", async () => {
    await mount({ card: attempt({ status: "queued", issuedAt: null, taxAuthority: null }, { salesNote: noteRow }) });
    expect(number().replaceAll("\u00a0", " ")).toBe("Boleta B001-124 · enviando a SUNAT · Nota de venta NV01-15");
  });
  test("asks ¿Emitir de todos modos? before a sales note on an unpaid order, saying it is issued for the total", async () => {
    const { salesNoteApi } = await mount({ card: none(), payments: { confirmed: 10, total: 89 } });
    await open("Emitir comprobante");
    await click(item("Nota de venta"));
    expect(dialog()?.textContent).toContain("¿Emitir de todos modos?");
    expect(dialog()?.textContent).toContain("La nota de venta se emite por el total.");
    expect(salesNoteApi.preview).not.toHaveBeenCalled();
    await click(button("Emitir de todos modos"));
    await settle();
    expect(salesNoteApi.preview).toHaveBeenCalled();
  });
  test("issues a sales note, closes the dialog, downloads the PDF and announces it", async () => {
    const download = vi.fn(async () => ok(null));
    const { salesNoteApi, onChange } = await mount({ card: none(), api: fakeApi({ download }) });
    await issueNote();
    expect(dialog()?.textContent).toContain("Emitir nota de venta");
    expect((document.getElementById("sales-note-customer") as HTMLInputElement).value).toBe("Carla Ríos");
    expect(dialog()?.textContent).toContain("Se emitirá con la serie NV01.");
    expect(dialog()?.textContent).not.toContain("IGV");
    await click(button("Emitir nota de venta"));
    await settle();
    expect(salesNoteApi.issue).toHaveBeenCalledWith({ documentId: expect.any(String), customerName: "Carla Ríos", expectedDigest: "digest-89" });
    expect(dialog()).toBeNull();
    expect(download).toHaveBeenCalledWith(noteRow.id, "pdf");
    expect(polite()).toBe("Nota de venta NV01-15 lista.");
    expect(number()).toBe("Nota de venta NV01-15");
    expect(onChange).toHaveBeenCalled();
  });
  test("adds the sales note to the card the page brought while it was being issued", async () => {
    let release!: () => void;
    const issue = vi.fn(() => new Promise<ReturnType<typeof ok<typeof noteRow>>>((resolve) => { release = () => resolve(ok(noteRow)); }));
    const view = await mount({ card: none(), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
    await issueNote();
    await click(button("Emitir nota de venta"));
    await view.render({ card: attempt() });
    await settle();
    await act(async () => release());
    await settle();
    expect(number().replaceAll("\u00a0", " ")).toBe("Boleta B001-124 · Nota de venta NV01-15");
  });

  test("keeps the dialog open with the customer and a refreshed detail when the order changed", async () => {
    const issue = vi.fn(async () => err({ code: "ORDER_CHANGED", message: "x", salesNotePreview: salesNotePreview({ total: 99, digest: "digest-99", lines: [{ description: "Traje", quantity: 1, unitPrice: 99, total: 99 }] }) }));
    await mount({ card: none(), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
    await issueNote();
    const input = document.getElementById("sales-note-customer") as HTMLInputElement;
    expect(input.value).toBe("Carla Ríos");
    await click(button("Emitir nota de venta"));
    await settle();
    expect(dialog()?.textContent).toContain("El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.");
    expect(dialog()?.textContent).toContain("S/ 99.00");
    expect((document.getElementById("sales-note-customer") as HTMLInputElement).value).toBe("Carla Ríos");
  });
  test("while the detail of a changed order loads, the old one is gone and no sales note can be sent", async () => {
    const preview = vi.fn().mockResolvedValueOnce(ok(salesNotePreview())).mockImplementation(() => new Promise<never>(() => {}));
    await mount({ card: none(), salesNoteApi: { preview, issue: vi.fn(async () => err({ code: "ORDER_CHANGED", message: "x" })) } });
    await issueNote();
    await click(button("Emitir nota de venta"));
    await settle();
    expect(preview).toHaveBeenCalledTimes(2);
    expect(dialog()?.textContent).not.toContain("S/ 89.00");
    expect((button("Emitir nota de venta") as HTMLButtonElement).disabled).toBe(true);
  });

  test("reads the order again when the issue answer is lost and shows Imprimir nota de venta", async () => {
    let attemptId = "";
    const issue = vi.fn(async (request: { documentId: string }) => { attemptId = request.documentId; return err({ code: "no_answer", message: "No answer" }); });
    const read = vi.fn(async () => ok<SaleDocumentCardJson>(withNote({ salesNote: { ...noteRow, id: attemptId } })));
    await mount({ card: none(), api: fakeApi({ read }), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
    await issueNote();
    await click(button("Emitir nota de venta"));
    await settle();
    expect(read).toHaveBeenCalled();
    expect(dialog()).toBeNull();
    expect(button("Emitir comprobante")).toBeDefined();
    expect(number()).toBe("Nota de venta NV01-15");
  });
  test("keeps the dialog with the send failure when the lost answer left no sales note", async () => {
    const issue = vi.fn(async () => err({ code: "no_answer", message: "No answer" }));
    await mount({ card: none(), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
    await issueNote();
    await click(button("Emitir nota de venta"));
    await settle();
    expect(dialog()?.textContent).toContain("No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.");
  });
  test("closes with the order's reason when it already has a sales note, a boleta or is cancelled", async () => {
    for (const [code, message] of [["ORDER_HAS_SALES_NOTE", "Este pedido ya tiene una nota de venta."], ["ORDER_HAS_TAX_DOCUMENT", "Este pedido ya tiene una boleta o factura."],
      ["ORDER_CANCELLED", "El pedido está cancelado: no se puede emitir un comprobante."]] as const) {
      const issue = vi.fn(async () => err({ code, message: "x" }));
      await mount({ card: none(), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
      await issueNote();
      await click(button("Emitir nota de venta"));
      await settle();
      expect(dialog()).toBeNull();
      expect(alerts()).toContain(message);
      act(() => root?.unmount()); document.body.innerHTML = "";
    }
  });
  test("refuses a customer over 200 characters at the field", async () => {
    const issue = vi.fn(async () => err({ code: "INVALID_CUSTOMER", message: "x" }));
    await mount({ card: none(), salesNoteApi: { ...fakeSalesNoteApi(), issue } });
    await issueNote();
    expect((document.getElementById("sales-note-customer") as HTMLInputElement).maxLength).toBe(200);
    await click(button("Emitir nota de venta"));
    await settle();
    expect(dialog()?.textContent).toContain("Usa hasta 200 caracteres.");
  });
});

const automatic = (over: Partial<OrderTaxDocumentJson> = {}): OrderTaxDocumentJson => ({ version: 1, document: null, send: null, notIssued: null, preparing: false, ...over });
const beingIssued = automatic({ preparing: true });
const toSend = automatic({ document: { kind: "consumer", number: "B001-124", status: "queued", voided: false },
  send: { line: "to_send", at: null, sendUrl: "https://wa.me/51999111222?text=x" } });
const queued = attempt({ status: "queued", issuedAt: null, taxAuthority: null });
const fakeTaxApi = (over: Partial<TaxDocumentServer> = {}): TaxDocumentServer => ({ read: vi.fn(async () => ok(toSend)), handedOver: vi.fn(async () => ok(null)), ...over });
const noAnswer = async () => err({ code: "no_answer", message: "lost" });
/** One pause between reads of a document being issued, with the answers it brings. */
const pause = async () => { await act(async () => { vi.advanceTimersByTime(5000); }); await settle(); };

describe("the document Yoyos issues by itself", () => {
  test("the document being issued appears with its number without reading the order again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const taxApi = fakeTaxApi();
    const { onChange } = await mount({ card: none(), taxDocument: beingIssued, taxApi, api: fakeApi({ read: vi.fn(async () => ok<SaleDocumentCardJson>(queued)) }) });
    await pause();
    expect(taxApi.read).toHaveBeenCalledTimes(1);
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
    expect(notices()).toContain("Envíale la boleta a tu cliente.");
    expect(button("Enviar boleta")).toBeDefined();
    expect(onChange).not.toHaveBeenCalled();
  });

  test("a failed read of the document or of its card is asked again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const read = vi.fn<TaxDocumentServer["read"]>(async () => ok(toSend)).mockImplementationOnce(noAnswer);
    const card = vi.fn<SaleDocumentServer["read"]>(async () => ok<SaleDocumentCardJson>(queued)).mockImplementationOnce(noAnswer);
    await mount({ card: none(), taxDocument: beingIssued, taxApi: fakeTaxApi({ read }), api: fakeApi({ read: card }) });
    await pause();
    await pause();
    expect(number()).toBe("");
    expect(notices()).toBe("");
    await pause();
    expect(read).toHaveBeenCalledTimes(3);
    expect(card).toHaveBeenCalledTimes(2);
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
    expect(notices()).toContain("Envíale la boleta a tu cliente.");
  });

  test("the document being issued is read at most 12 times", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const read = vi.fn<TaxDocumentServer["read"]>(async () => ok(beingIssued)).mockImplementationOnce(noAnswer);
    await mount({ card: none(), taxDocument: beingIssued, taxApi: fakeTaxApi({ read }) });
    for (let tick = 0; tick < 15; tick += 1) await pause();
    expect(read).toHaveBeenCalledTimes(12);
  });

  test("a card that keeps failing to be read is said once the reads run out, and can be retried", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const card = vi.fn<SaleDocumentServer["read"]>(noAnswer);
    await mount({ card: none(), taxDocument: beingIssued, taxApi: fakeTaxApi(), api: fakeApi({ read: card }) });
    for (let tick = 0; tick < 11; tick += 1) await pause();
    expect(notices()).toBe("");
    for (let tick = 0; tick < 4; tick += 1) await pause();
    expect(card).toHaveBeenCalledTimes(12);
    expect(notices()).toContain("No pudimos cargar la boleta o factura.");
    card.mockImplementation(async () => ok<SaleDocumentCardJson>(queued));
    await click(button("Reintentar"));
    await settle();
    expect(number()).toBe("Boleta B001-124 · enviando a SUNAT");
    expect(notices()).not.toContain("No pudimos cargar");
  });

  test("a loader answer without the document keeps the one on screen", async () => {
    const { render } = await mount({ card: queued, taxDocument: toSend });
    await render({ taxDocument: null });
    await settle();
    expect(notices()).toContain("Envíale la boleta a tu cliente.");
    expect(button("Enviar boleta")).toBeDefined();
  });

  test.each([
    ["buyer_document_missing", "No se emitió la boleta: el pedido pasa de S/ 700 y falta el documento del cliente."],
    ["business_data_missing", "No se emitió la boleta: falta el RUC o la razón social."],
    ["invoicing_unavailable", "No se emitió la boleta: revisa tu facturación electrónica."],
    ["failed", "No se pudo emitir la boleta."],
  ] as const)("each reason shows its line and its action: %s", async (reason, line) => {
    await mount({ card: none(), taxDocument: automatic({ notIssued: { kind: "consumer", reason } }) });
    expect(notices().replace(/\u00a0/g, " ")).toBe(line);
    expect(button("Emitir comprobante")).toBeDefined();
    expect(button("Enviar boleta")).toBeUndefined();
  });

  test("an order without a phone says so and offers no send button", async () => {
    await mount({ card: queued, taxDocument: automatic({ document: toSend.document, send: { line: "no_phone", at: null, sendUrl: null } }) });
    expect(notices()).toContain("El pedido no tiene el celular del cliente.");
    expect(button("Enviar boleta")).toBeUndefined();
  });

  test("a blocked tab records nothing, and an opened chat records it and removes the line", async () => {
    const tab = { opener: window } as unknown as Window;
    const opened = vi.spyOn(window, "open").mockReturnValueOnce(null).mockReturnValue(tab);
    const taxApi = fakeTaxApi();
    await mount({ card: queued, taxDocument: toSend, taxApi });
    await click(button("Enviar boleta"));
    await settle();
    expect(taxApi.handedOver).not.toHaveBeenCalled();
    expect(notices()).toContain("Envíale la boleta a tu cliente.");
    await click(button("Enviar boleta"));
    await settle();
    expect(opened).toHaveBeenLastCalledWith("https://wa.me/51999111222?text=x", "_blank");
    expect(tab.opener).toBeNull();
    expect(taxApi.handedOver).toHaveBeenCalledTimes(1);
    expect(notices()).toBe("");
    expect(button("Enviar boleta")).toBeDefined();
  });
});
