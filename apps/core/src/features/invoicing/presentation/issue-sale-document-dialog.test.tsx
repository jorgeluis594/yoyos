// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import { IssueSaleDocumentDialog, type IssueSaleDocumentDialogProps } from "@core/src/features/invoicing/presentation/issue-sale-document-dialog";
import type { SaleDocumentCardJson } from "@core/src/features/invoicing/presentation/sale-document-card-json";
import type { SaleDocumentPreviewJson } from "@core/src/features/invoicing/presentation/schemas";
import { saleDocumentsPath, serveSaleDocuments, type SaleDocumentServer } from "@core/tests/sale-document-server";
import { withQueries } from "@core/tests/render-with-queries";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const preview = (over: Partial<SaleDocumentPreviewJson> = {}, total = 89): SaleDocumentPreviewJson => ({
  kind: "consumer", series: "B001", issueDate: "2026-11-30", buyerRequiredAbove: 700, digest: `digest-${total}`,
  lines: [{ description: "Traje de Príncipe Azul · M", unit: "product", quantity: 1, unitPrice: total, total, base: 75.42, tax: 13.58 }],
  totals: { taxable: 75.42, tax: 13.58, total }, ...over,
});
const attempt = (id: string, status: "issued" | "rejected" = "issued"): SaleDocumentCardJson => ({ kind: "tax_document",
  taxDocument: { id, kind: "consumer", series: "B001", number: 124, status, issuedAt: "2026-11-30T15:15:00.000Z", buyer: { kind: "anonymous" }, totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: null, rejection: null, overdue: false }, salesNote: null });

function fakeApi(over: Partial<SaleDocumentServer> = {}): SaleDocumentServer {
  return {
    read: vi.fn(async () => ok<SaleDocumentCardJson>({ kind: "open", profileComplete: true, salesNote: null, blocking: null })),
    preview: vi.fn(async (kind) => ok(preview({ kind, series: kind === "consumer" ? "B001" : "F001" }))),
    issue: vi.fn(async (request) => ok(attempt(request.saleDocumentId))),
    check: vi.fn(async () => err({ code: "x", message: "x" })),
    download: vi.fn(async () => ok(null)),
    ...over,
  };
}

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.unstubAllGlobals(); });

async function mount(api: SaleDocumentServer, over: Partial<IssueSaleDocumentDialogProps> = {}) {
  const handlers = { onCancel: vi.fn(), onIssued: vi.fn(), onHasTaxDocument: vi.fn(), onOrderCancelled: vi.fn() };
  serveSaleDocuments(api);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(withQueries(<I18nextProvider i18n={i18n}>
    <IssueSaleDocumentDialog path={saleDocumentsPath} type="consumer" settingsHref="/es-PE/settings/invoicing" money={(amount) => `S/ ${amount.toFixed(2)}`} {...handlers} {...over} /></I18nextProvider>)));
  await settle();
  return handlers;
}
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const text = () => (dialog().textContent ?? "").replaceAll(" ", " ");
const buttons = () => [...dialog().querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim() === name)!;
const click = (element: Element) => act(async () => { (element as HTMLElement).click(); await new Promise((resolve) => setTimeout(resolve, 5)); });
const field = (id: string) => document.getElementById(id) as HTMLInputElement & HTMLSelectElement;
async function type(id: string, value: string) {
  await act(async () => {
    const element = field(id);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value")!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
const title = () => dialog().querySelector("h2")?.textContent;
const issueButton = (type: "consumer" | "business" = "consumer") => button(type === "consumer" ? "Emitir boleta" : "Emitir factura");

describe("IssueSaleDocumentDialog", () => {
  test("a boleta opens as «Emitir boleta» with only its buyer fields, the detail, Clientes Varios and focus on the document number", async () => {
    const api = fakeApi();
    await mount(api);
    expect(api.preview).toHaveBeenCalledWith("consumer");
    expect(title()).toBe("Emitir boleta");
    expect(dialog().querySelector('[role="tab"]')).toBeNull();
    expect(field("sale-document-tax-id")).toBeNull();
    expect(document.activeElement).toBe(field("sale-document-document-number"));
    expect(text()).toContain("Déjalo vacío para emitirla a Clientes Varios.");
    expect(text()).toContain("Traje de Príncipe Azul · M");
    expect(text()).toContain("Op. gravada");
    expect(text()).toContain("S/ 75.42");
    expect(text()).toContain("IGV (18 %)");
    expect(text()).toContain("S/ 13.58");
    expect(text()).toContain("S/ 89.00");
    expect(text()).toContain("Se emitirá con la serie B001.");
    expect(text()).toContain("Fecha de emisión: 30/11/2026");
    expect(field("sale-document-document-type").textContent).toContain("DNI");
  });

  test("a boleta without buyer data is sent with the digest the seller saw", async () => {
    const api = fakeApi();
    const { onIssued } = await mount(api);
    await click(issueButton());
    expect(api.issue).toHaveBeenCalledWith({ saleDocumentId: expect.stringMatching(/^[0-9a-f-]{36}$/), kind: "consumer",
      buyer: { documentType: "national_id", documentNumber: "", name: "" }, expectedDigest: "digest-89" });
    expect(onIssued).toHaveBeenCalledWith(expect.objectContaining({ kind: "tax_document" }));
  });

  test("a factura whose RUC the server refuses marks the field with the server's issue", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "INVALID_BUYER", message: "x", issues: [{ field: "taxId", rule: "format" }] })) });
    await mount(api, { type: "business" });
    await type("sale-document-tax-id", "2060123456");
    await type("sale-document-legal-name", "Bodega Rosita S.A.C.");
    await click(issueButton("business"));
    expect(text()).toContain("El RUC tiene 11 dígitos y empieza con 1 o 2.");
    expect(text()).toContain("No se emitió: revisa 1 campo marcado.");
    expect(field("sale-document-tax-id").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(field("sale-document-tax-id"));
    expect(api.issue).toHaveBeenCalledTimes(1);
  });

  test("a factura needs the RUC and the razón social, and its address is optional", async () => {
    const api = fakeApi();
    const { onIssued } = await mount(api, { type: "business" });
    await click(issueButton("business"));
    expect(text()).toContain("No se emitió: revisa 2 campos marcados.");
    expect(api.issue).not.toHaveBeenCalled();
    await type("sale-document-tax-id", "20601234567");
    await type("sale-document-legal-name", "Bodega Rosita S.A.C.");
    await click(issueButton("business"));
    expect(api.issue).toHaveBeenCalledWith(expect.objectContaining({ kind: "business", buyer: { taxId: "20601234567", legalName: "Bodega Rosita S.A.C.", address: "" } }));
    expect(onIssued).toHaveBeenCalled();
  });

  test("a pasaporte the server refuses is marked with its own text and one of only a number asks for both without sending", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "INVALID_BUYER", message: "x", issues: [{ field: "documentNumber", rule: "format" }] })) });
    await mount(api, { initialBuyer: { kind: "person", document: { type: "passport", number: "ABCDEFGHIJKLM" }, name: "Rosa Quispe" } });
    expect(field("sale-document-document-type").textContent).toContain("Pasaporte");
    await click(issueButton());
    expect(text()).toContain("El pasaporte tiene hasta 12 letras o números.");
    expect(api.issue).toHaveBeenCalledTimes(1);
    await type("sale-document-document-number", "AB123456");
    await type("sale-document-name", "");
    await click(issueButton());
    expect(text()).toContain("Completa documento y nombre, o deja ambos vacíos.");
    expect(api.issue).toHaveBeenCalledTimes(1);
  });

  test("a boleta of S/ 700.00 needs no buyer and one of S/ 700.01 marks the block as required", async () => {
    const api = fakeApi({ preview: vi.fn(async (kind) => ok(preview({ kind }, 700.01))) });
    await mount(api);
    expect(text()).toContain("Para boletas de más de S/ 700.00 se necesita el documento y el nombre del comprador.");
    await click(issueButton());
    expect(field("sale-document-document-number").getAttribute("aria-invalid")).toBe("true");
    expect(field("sale-document-name").getAttribute("aria-invalid")).toBe("true");
    expect(api.issue).not.toHaveBeenCalled();
  });

  test("a factura opens as «Emitir factura» with only the business fields and focus on the RUC", async () => {
    const api = fakeApi();
    await mount(api, { type: "business" });
    expect(api.preview).toHaveBeenCalledWith("business");
    expect(title()).toBe("Emitir factura");
    expect(field("sale-document-document-number")).toBeNull();
    expect(document.activeElement).toBe(field("sale-document-tax-id"));
    expect(text()).toContain("Se emitirá con la serie F001.");
  });

  test("while sending the button reads Emitiendo… and Cancelar, the close icon and Esc are locked", async () => {
    let finish: (value: Awaited<ReturnType<SaleDocumentServer["issue"]>>) => void = () => {};
    const api = fakeApi({ issue: vi.fn(() => new Promise<Awaited<ReturnType<SaleDocumentServer["issue"]>>>((resolve) => { finish = resolve; })) });
    const { onCancel } = await mount(api);
    await click(issueButton());
    expect(button("Emitiendo…").getAttribute("aria-busy")).toBe("true");
    expect(button("Cancelar").disabled).toBe(true);
    expect(button("Cerrar").disabled).toBe(true);
    await act(async () => { dialog().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => finish(ok(attempt("r"))));
  });

  test("Cancelar closes without issuing", async () => {
    const api = fakeApi();
    const { onCancel } = await mount(api);
    await type("sale-document-name", "Rosa Quispe");
    await click(button("Cancelar"));
    expect(onCancel).toHaveBeenCalledOnce();
    expect(api.issue).not.toHaveBeenCalled();
  });

  test("an order that changed refreshes the detail, keeps the buyer data and says so", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "ORDER_CHANGED", message: "changed", preview: preview({}, 99) })) });
    const { onIssued } = await mount(api);
    await type("sale-document-document-number", "45678912");
    await type("sale-document-name", "Rosa Quispe");
    await click(issueButton());
    expect(text()).toContain("El pedido cambió mientras emitías. Revisa el detalle actualizado y emite de nuevo.");
    expect(text()).toContain("S/ 99.00");
    expect(field("sale-document-document-number").value).toBe("45678912");
    expect(field("sale-document-name").value).toBe("Rosa Quispe");
    expect(onIssued).not.toHaveBeenCalled();
    await click(issueButton());
    expect(api.issue).toHaveBeenLastCalledWith(expect.objectContaining({ expectedDigest: "digest-99" }));
  });

  test("while the detail of a changed order loads, the old one is gone and nothing can be sent", async () => {
    const read = vi.fn().mockResolvedValueOnce(ok(preview())).mockImplementation(() => new Promise<never>(() => {}));
    await mount(fakeApi({ preview: read, issue: vi.fn(async () => err({ code: "ORDER_CHANGED", message: "changed" })) }));
    await click(issueButton());
    expect(read).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain("S/ 89.00");
    expect(issueButton().disabled).toBe(true);
  });

  test("an order change that pushes a boleta over S/ 700.00 marks the buyer block and counts the marked fields", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "ORDER_CHANGED", message: "changed", preview: preview({}, 800) })) });
    await mount(api);
    await click(issueButton());
    expect(text()).toContain("El pedido cambió mientras emitías.");
    expect(text()).toContain("No se emitió: revisa 2 campos marcados.");
    expect(field("sale-document-document-number").getAttribute("aria-invalid")).toBe("true");
  });

  test("an INVALID_BUYER without issues says the send failed instead of staying silent", async () => {
    await mount(fakeApi({ issue: vi.fn(async () => err({ code: "INVALID_BUYER", message: "x", issues: [] })) }));
    await click(issueButton());
    expect(text()).toContain("No se pudo enviar.");
  });

  test("the field errors of INVALID_BUYER replace an earlier alert", async () => {
    const issue = vi.fn().mockResolvedValueOnce(err({ code: "no_answer", message: "x" }))
      .mockResolvedValueOnce(err({ code: "INVALID_BUYER", message: "x", issues: [{ field: "documentNumber", rule: "incomplete" }] }));
    await mount(fakeApi({ issue }));
    await click(issueButton());
    expect(text()).toContain("No se pudo enviar.");
    await click(issueButton());
    expect(text()).not.toContain("No se pudo enviar.");
    expect(text()).toContain("Completa documento y nombre, o deja ambos vacíos.");
    expect(text()).toContain("No se emitió: revisa 1 campo marcado.");
  });

  test("a refused or missing token keeps the dialog open with a neutral text and no Configurar facturación", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "TOKEN_REFUSED", message: "refused" })) });
    const { onCancel, onIssued } = await mount(api);
    await type("sale-document-document-number", "45678912");
    await type("sale-document-name", "Rosa Quispe");
    await click(issueButton());
    expect(text()).toContain("La facturación electrónica no está disponible en este momento. Escríbenos para revisarlo.");
    expect(text()).not.toMatch(/Factpro|token/i);
    expect([...dialog().querySelectorAll("a")].some((anchor) => anchor.textContent === "Configurar facturación")).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();
    expect(onIssued).not.toHaveBeenCalled();
    expect(field("sale-document-name").value).toBe("Rosa Quispe");
    await click(issueButton());
    expect(api.issue).toHaveBeenCalledTimes(2);
  });

  test("the order has no amount any more: nothing issued and the dialog stays", async () => {
    for (const [code, message] of [["NOTHING_TO_INVOICE", "Este pedido no tiene importe para emitir."]] as const) {
      const api = fakeApi({ issue: vi.fn(async () => err({ code, message: code })) });
      await mount(api);
      await click(issueButton());
      expect(text()).toContain(message);
      act(() => root?.unmount()); document.body.innerHTML = "";
    }
  });

  test("another tab already issued: the dialog hands over to the card", async () => {
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "ORDER_HAS_TAX_DOCUMENT", message: "live" })) });
    const { onHasTaxDocument } = await mount(api);
    await click(issueButton());
    expect(onHasTaxDocument).toHaveBeenCalledOnce();
  });

  test("a lost answer says it is in doubt while the order is read again, and the dialog stays when no document exists", async () => {
    let release: (value: Awaited<ReturnType<SaleDocumentServer["read"]>>) => void = () => undefined;
    const read = vi.fn(() => new Promise<Awaited<ReturnType<SaleDocumentServer["read"]>>>((resolve) => { release = resolve; }));
    const api = fakeApi({ issue: vi.fn(async () => err({ code: "no_answer", message: "x" })), read });
    await mount(api);
    await click(issueButton());
    expect(text()).toContain("No sabemos si se creó la boleta. Verificando…");
    await act(async () => { release(ok({ kind: "open", profileComplete: true, salesNote: null, blocking: null } as never)); });
    expect(text()).not.toContain("Verificando…");
    expect(issueButton()).toBeDefined();
  });

  test("a lost answer reads the card: an attempt of this dialog is shown, otherwise the send failure", async () => {
    let id = "";
    const found = fakeApi({ issue: vi.fn(async (request) => { id = request.saleDocumentId; return err({ code: "no_answer", message: "x" }); }), read: vi.fn(async () => ok(attempt(id))) });
    const first = await mount(found);
    await click(issueButton());
    expect(first.onIssued).toHaveBeenCalledWith(expect.objectContaining({ kind: "tax_document" }));
    act(() => root?.unmount()); document.body.innerHTML = "";
    const missing = fakeApi({ issue: vi.fn(async () => err({ code: "no_answer", message: "x" })) });
    const second = await mount(missing);
    await click(issueButton());
    expect(text()).toContain("No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.");
    expect(second.onIssued).not.toHaveBeenCalled();
    await click(issueButton());
    const ids = vi.mocked(missing.issue).mock.calls.map(([request]) => request.saleDocumentId);
    expect(ids[0]).toBe(ids[1]);
  });

  test("Emitir de nuevo reopens on Factura with the previous buyer, address included", async () => {
    const api = fakeApi();
    await mount(api, { type: "business", initialBuyer: { kind: "business", taxId: "20601234567", legalName: "Bodega Rosita S.A.C.", address: "Av. Lima 123" } });
    expect(api.preview).toHaveBeenCalledWith("business");
    expect(title()).toBe("Emitir factura");
    expect(field("sale-document-tax-id").value).toBe("20601234567");
    expect(field("sale-document-legal-name").value).toBe("Bodega Rosita S.A.C.");
    expect(field("sale-document-address").value).toBe("Av. Lima 123");
  });

  test("a detail that cannot load offers Reintentar and blocks the send", async () => {
    const preview = vi.fn().mockResolvedValueOnce(err({ code: "no_answer", message: "x" })).mockResolvedValueOnce(ok(fakeApi() && { kind: "consumer", series: "B001", issueDate: "2026-11-30", buyerRequiredAbove: 700, digest: "d", lines: [], totals: { taxable: 1, tax: 1, total: 2 } }));
    await mount(fakeApi({ preview }));
    expect(text()).toContain("No pudimos cargar el detalle del comprobante.");
    expect(issueButton().disabled).toBe(true);
    await click(button("Reintentar"));
    expect(issueButton().disabled).toBe(false);
  });

  test("while the card cannot be read after a lost answer nothing is sent again, only read", async () => {
    let id = "";
    const read = vi.fn().mockResolvedValueOnce(err({ code: "no_answer", message: "x" })).mockImplementation(async () => ok(attempt(id)));
    const issue = vi.fn(async (request: { saleDocumentId: string }) => { id = request.saleDocumentId; return err({ code: "no_answer", message: "x" }); });
    const { onIssued } = await mount(fakeApi({ issue, read }));
    await click(issueButton());
    expect(text()).toContain("No sabemos si se creó la boleta.");
    expect(issueButton()).toBeUndefined();
    await click(button("Verificar de nuevo"));
    expect(issue).toHaveBeenCalledTimes(1);
    expect(onIssued).toHaveBeenCalledOnce();
  });

  test("an expired session is said and what was typed stays", async () => {
    await mount(fakeApi());
    await type("sale-document-name", "Rosa Quispe");
    await type("sale-document-document-number", "45678912");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ code: "UNAUTHENTICATED", error: "x" }, { status: 401 })));
    await click(issueButton());
    expect(text()).toContain("Tu sesión venció.");
    expect(text()).not.toContain("No sabemos");
    expect(field("sale-document-name").value).toBe("Rosa Quispe");
  });

  test("pressing Emitir twice sends one issue", async () => {
    const api = fakeApi({ issue: vi.fn(() => new Promise<Awaited<ReturnType<SaleDocumentServer["issue"]>>>(() => {})) });
    await mount(api);
    const send = issueButton();
    await act(async () => { send.click(); });
    await act(async () => { send.click(); });
    expect(api.issue).toHaveBeenCalledTimes(1);
  });
});
