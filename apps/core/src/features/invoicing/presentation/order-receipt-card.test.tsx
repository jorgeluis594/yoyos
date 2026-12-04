// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import resources from "@core/app/locales";
import { OrderReceiptCard, type OrderReceiptCardProps } from "@core/src/features/invoicing/presentation/order-receipt-card";
import type { ReceiptApi } from "@core/src/features/invoicing/presentation/receipt-client";
import type { ReceiptCardJson } from "@core/src/features/invoicing/presentation/receipt-card-json";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

type Attempt = Extract<ReceiptCardJson, { kind: "attempt" }>;
const attempt = (receipt: Partial<Attempt["receipt"]> = {}, over: Partial<Omit<Attempt, "receipt">> = {}): Attempt => ({
  kind: "attempt", blocking: null, canIssueAgain: false,
  receipt: { id: "00000000-0000-4000-8000-000000000124", receiptKind: "consumer", series: "B001", number: 124, status: "issued", issuedAt: "2026-11-30T15:15:00.000Z", buyer: { kind: "anonymous" },
    totals: { taxable: 75.42, tax: 13.58, total: 89 }, taxAuthority: { kind: "accepted", description: null }, rejection: null, checksStopped: false, ...receipt }, ...over });
const none = (blocking: Extract<ReceiptCardJson, { kind: "none" }>["blocking"] = null): ReceiptCardJson => ({ kind: "none", blocking });

function fakeApi(over: Partial<ReceiptApi> = {}): ReceiptApi {
  return {
    read: vi.fn(async () => ok<ReceiptCardJson>(none())),
    preview: vi.fn(async (receiptKind) => ok({ receiptKind, series: receiptKind === "consumer" ? "B001" : "F001", issueDate: "2026-11-30", buyerRequiredAbove: 700, digest: "d",
      lines: [{ description: "Traje", unit: "product" as const, quantity: 1, unitPrice: 89, total: 89, base: 75.42, tax: 13.58 }], totals: { taxable: 75.42, tax: 13.58, total: 89 } })),
    issue: vi.fn(async () => ok(attempt())),
    check: vi.fn(async () => ok(attempt())),
    download: vi.fn(async () => ok(null)),
    ...over,
  };
}

let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.useRealTimers(); vi.restoreAllMocks(); });

const base = { orderCancelled: false, unsavedChanges: false, settingsHref: "/es-PE/settings/invoicing", money: (amount: number) => `S/ ${amount.toFixed(2)}`, date: () => "30 nov, 10:15",
  payments: { confirmed: 89, total: 89 }, deliveryUndefined: false };
async function mount(props: Partial<OrderReceiptCardProps> & { card: ReceiptCardJson | null }) {
  const full = { ...base, api: fakeApi(), onChange: vi.fn(), ...props };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(<I18nextProvider i18n={i18n}><OrderReceiptCard {...full} /></I18nextProvider>));
  return full;
}
const text = () => (document.body.textContent ?? "").replaceAll(" ", " ");
const buttons = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")];
const button = (name: string) => buttons().find((element) => (element.getAttribute("aria-label") ?? element.textContent)?.trim() === name);
const click = (element: Element | undefined) => { expect(element).toBeDefined(); return act(async () => { (element as HTMLElement).click(); }); };
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
const polite = () => document.body.querySelector('[aria-live=polite]')?.textContent;
const alerts = () => [...document.body.querySelectorAll('[role=alert], [aria-live=assertive]')].map((node) => node.textContent).join("|");

describe("OrderReceiptCard", () => {
  test("a company outside Peru sees no card", async () => {
    await mount({ card: { kind: "unavailable" } });
    expect(document.body.textContent).toBe("");
  });

  test("without a complete profile it only invites to configure the invoicing, cancelled or not", async () => {
    await mount({ card: { kind: "no_profile" } });
    expect(text()).toContain("Para emitir boletas y facturas, completa tus datos de facturación.");
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/es-PE/settings/invoicing");
    expect(button("Emitir boleta o factura")).toBeUndefined();
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: { kind: "no_profile" }, orderCancelled: true });
    expect(document.querySelector("a")?.getAttribute("href")).toBe("/es-PE/settings/invoicing");
  });

  test("a cancelled order without a receipt shows the button again, and issuing asks first", async () => {
    const { api } = await mount({ card: none(), orderCancelled: true });
    expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBeNull();
    await click(button("Emitir boleta o factura"));
    expect(document.querySelector('[role=dialog]')?.textContent).toContain("El pedido está cancelado; la boleta o factura se emitirá igual.");
    expect(api.preview).not.toHaveBeenCalled();
  });

  test("nothing issued: the button is enabled and opens the dialog on Boleta", async () => {
    const { api } = await mount({ card: none() });
    expect(text()).toContain("Este pedido no tiene boleta ni factura.");
    expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBeNull();
    await click(button("Emitir boleta o factura"));
    await settle();
    expect(api.preview).toHaveBeenCalledWith("consumer");
    expect(document.querySelector('[role=dialog]')?.textContent).toContain("Emitir boleta");
  });

  describe("the confirmation before issuing", () => {
    const unpaid = { payments: { confirmed: 40, total: 89 } };
    const dialog = () => document.querySelector('[role=dialog]');

    test("the button is enabled and asks for confirmation before the issue dialog, with no note", async () => {
      const { api } = await mount({ card: none(), ...unpaid });
      expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBeNull();
      expect(text()).not.toContain("registra los pagos");
      await click(button("Emitir boleta o factura"));
      expect(dialog()?.textContent).toContain("¿Emitir de todos modos?");
      expect(dialog()?.textContent).toContain("Los pagos confirmados (S/ 40.00) no cubren el total del pedido (S/ 89.00). La boleta o factura se emite por el total.");
      expect(api.preview).not.toHaveBeenCalled();
    });

    test("Volver cancels, the issue dialog never opens and the focus returns to the button", async () => {
      const { api } = await mount({ card: none(), ...unpaid });
      await click(button("Emitir boleta o factura"));
      await click(button("Volver"));
      await settle();
      expect(dialog()).toBeNull();
      expect(api.preview).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button("Emitir boleta o factura"));
    });

    test("Escape cancels like Volver", async () => {
      await mount({ card: none(), ...unpaid });
      await click(button("Emitir boleta o factura"));
      await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await settle();
      expect(dialog()).toBeNull();
    });

    test("Emitir de todos modos opens the issue dialog", async () => {
      const { api } = await mount({ card: none(), ...unpaid });
      await click(button("Emitir boleta o factura"));
      await click(button("Emitir de todos modos"));
      await settle();
      expect(api.preview).toHaveBeenCalledWith("consumer");
      expect(dialog()?.textContent).not.toContain("¿Emitir de todos modos?");
      expect(dialog()?.textContent).toContain("Emitir boleta");
    });

    test("covered payments, a defined delivery and a live order open the issue dialog directly", async () => {
      const { api } = await mount({ card: none() });
      await click(button("Emitir boleta o factura"));
      await settle();
      expect(document.body.textContent).not.toContain("¿Emitir de todos modos?");
      expect(api.preview).toHaveBeenCalledWith("consumer");
    });

    test("an order without delivery is no longer blocked: it asks first and says the receipt carries no delivery", async () => {
      const { api } = await mount({ card: none(), deliveryUndefined: true });
      expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBeNull();
      await click(button("Emitir boleta o factura"));
      expect(dialog()?.textContent).toContain("El pedido no tiene entrega definida; el comprobante no incluirá entrega.");
      expect(dialog()?.textContent).not.toContain("no cubren el total");
      await click(button("Emitir de todos modos"));
      await settle();
      expect(api.preview).toHaveBeenCalledWith("consumer");
    });

    test("every reason that applies is its own sentence in one dialog, with no bullets", async () => {
      await mount({ card: none(), ...unpaid, deliveryUndefined: true, orderCancelled: true });
      await click(button("Emitir boleta o factura"));
      expect(dialog()?.querySelectorAll("p")).toHaveLength(3);
      expect(dialog()?.querySelector("ul, li")).toBeNull();
      expect(dialog()?.textContent).toContain("El pedido está cancelado; la boleta o factura se emitirá igual.");
    });
  });

  test("an order without amount cannot be issued, and unsaved changes block the button under their note", async () => {
    await mount({ card: none("nothing_to_invoice") });
    expect(text()).toContain("Este pedido no tiene importe para emitir.");
    expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBe("true");
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: none(), unsavedChanges: true });
    expect(text()).toContain("Tienes cambios sin guardar. Guarda o descarta los cambios primero.");
    expect(button("Emitir boleta o factura")!.getAttribute("aria-disabled")).toBe("true");
  });

  test("closing the dialog issues nothing and the card still says there is no receipt", async () => {
    const { api } = await mount({ card: none() });
    await click(button("Emitir boleta o factura"));
    await settle();
    await click(button("Cancelar"));
    await settle();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(api.issue).not.toHaveBeenCalled();
    expect(text()).toContain("Este pedido no tiene boleta ni factura.");
    expect(document.activeElement).toBe(button("Emitir boleta o factura"));
  });

  test("an issued boleta shows its number, date, buyer, amounts, downloads and the tax authority's answer", async () => {
    await mount({ card: attempt({ buyer: { kind: "person", document: { type: "national_id", number: "45678912" }, name: "Rosa Quispe" }, taxAuthority: { kind: "accepted", description: "La boleta B001-124 ha sido aceptada" } }) });
    expect(text()).toContain("Boleta B001-124");
    expect(text()).toContain("Emitida");
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    expect(text()).toContain("DNI 45678912 · Rosa Quispe");
    expect(text()).toContain("Op. gravada S/ 75.42 · IGV S/ 13.58 · Total S/ 89.00");
    expect(text()).toContain("SUNAT: aceptada · La boleta B001-124 ha sido aceptada");
    expect(button("Descargar PDF")).toBeDefined();
    expect(button("Descargar XML")).toBeDefined();
    expect(button("Comprobar ahora")).toBeUndefined();
    expect(document.querySelector('[class*="min-h-touch"]')).not.toBeNull();
  });

  test("a factura is shown with the buyer's RUC and razón social", async () => {
    await mount({ card: attempt({ receiptKind: "business", series: "F001", number: 12, buyer: { kind: "business", taxId: "20601234567", legalName: "Bodega Rosita S.A.C.", address: null } }) });
    expect(text()).toContain("Factura F001-12");
    expect(text()).toContain("RUC 20601234567 · Bodega Rosita S.A.C.");
  });

  test("the tax authority not confirmed yet says it can be sent and offers Comprobar ahora, then stops and says to review it in the provider", async () => {
    await mount({ card: attempt({ taxAuthority: { kind: "pending", description: null } }) });
    expect(text()).toContain("SUNAT: por confirmar. Puedes enviarla al comprador; te avisaremos aquí si SUNAT la rechaza.");
    expect(button("Comprobar ahora")).toBeDefined();
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: attempt({ taxAuthority: { kind: "stopped", description: null } }) });
    expect(text()).toContain("SUNAT: por confirmar. Revísala en Factpro.");
    expect(button("Comprobar ahora")).toBeDefined();
    act(() => root?.unmount()); document.body.innerHTML = "";
    await mount({ card: attempt({ taxAuthority: { kind: "voided", description: "Anulada por comunicación de baja" } }) });
    expect(text()).toContain("SUNAT: anulada · Anulada por comunicación de baja");
  });

  test("a pending receipt only says it is being sent, without actions", async () => {
    await mount({ card: attempt({ status: "pending", issuedAt: null, taxAuthority: null }) });
    expect(text()).toContain("Enviando la boleta a Factpro…");
    expect(buttons().filter((element) => element.textContent && element.textContent !== "Boleta o factura")).toHaveLength(0);
  });

  test("an unconfirmed receipt shows Sin confirmar without issue button and Emitida after Comprobar ahora", async () => {
    const unconfirmed = attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null });
    const api = fakeApi({ check: vi.fn(async () => ok<ReceiptCardJson>(attempt({ taxAuthority: { kind: "pending", description: null } }))) });
    const { onChange } = await mount({ card: unconfirmed, api });
    expect(text()).toContain("Sin confirmar");
    expect(text()).toContain("No sabemos si Factpro la emitió. Lo estamos comprobando; no la emitas en Factpro mientras tanto.");
    expect(button("Emitir boleta o factura")).toBeUndefined();
    expect(button("Emitir de nuevo")).toBeUndefined();
    await click(button("Comprobar ahora"));
    expect(api.check).toHaveBeenCalledWith(unconfirmed.receipt.id);
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    expect(polite()).toBe("Boleta emitida.");
    expect(onChange).toHaveBeenCalledOnce();
  });

  test("Comprobar ahora reads «Comprobando…» while it runs and says it could not check when the provider is unreachable", async () => {
    let finish: (value: Awaited<ReturnType<ReceiptApi["check"]>>) => void = () => {};
    const api = fakeApi({ check: vi.fn(() => new Promise<Awaited<ReturnType<ReceiptApi["check"]>>>((resolve) => { finish = resolve; })) });
    await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }), api });
    await click(button("Comprobar ahora"));
    expect(button("Comprobando…")!.disabled).toBe(true);
    await act(async () => finish(err({ code: "CHECK_INCONCLUSIVE", message: "x" })));
    expect(alerts()).toContain("No pudimos comprobarlo. Inténtalo en unos minutos.");
    expect(text()).toContain("Sin confirmar");
    expect(button("Comprobar ahora")).toBeDefined();
  });

  test("a check in progress answers the same text, and an unconfirmed receipt whose checks ended says to review it in the provider", async () => {
    const api = fakeApi({ check: vi.fn(async () => err({ code: "CHECK_IN_PROGRESS", message: "x" })) });
    await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null, checksStopped: true }), api });
    expect(text()).toContain("Ya no lo comprobamos solos. Pulsa Comprobar ahora o revísala en Factpro. Mientras tanto, los productos del pedido siguen bloqueados.");
    await click(button("Comprobar ahora"));
    expect(alerts()).toContain("No pudimos comprobarlo. Inténtalo en unos minutos.");
  });

  test("a rejection shows its plain reason, the provider's detail and Emitir de nuevo", async () => {
    const rejected = attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "provider_rejected", providerMessage: "El RUC del cliente no existe" } }, { canIssueAgain: true });
    await mount({ card: rejected });
    expect(text()).toContain("Rechazada");
    expect(text()).toContain("Factpro rechazó la boleta. Corrige los datos y emítela de nuevo.");
    expect(text()).toContain("Detalle de Factpro: El RUC del cliente no existe");
    expect(button("Emitir de nuevo")).toBeDefined();
  });

  test("a rejection without the provider's message shows no detail line", async () => {
    await mount({ card: attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "not_registered", providerMessage: null } }, { canIssueAgain: true }) });
    expect(text()).toContain("Factpro no registró esta boleta. Puedes emitirla de nuevo.");
    expect(text()).not.toContain("Detalle de Factpro");
  });

  test("a used number points to the settings", async () => {
    await mount({ card: attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "duplicate_number", providerMessage: "Documento duplicado" } }, { canIssueAgain: true }) });
    expect(text()).toContain("Ese número ya se usó en Factpro. Sube el próximo número en Configurar facturación y emítela de nuevo.");
    const link = [...document.querySelectorAll("a")].find((anchor) => anchor.textContent === "Configurar facturación")!;
    expect(link.getAttribute("href")).toBe("/es-PE/settings/invoicing");
    expect(link.getAttribute("target")).toBe("_blank");
  });

  test("the tax authority rejecting an issued factura shows the alert, and Emitir de nuevo reopens the dialog on Factura with the previous data and address", async () => {
    const rejected = attempt({ receiptKind: "business", series: "F001", number: 7, status: "rejected", issuedAt: null, taxAuthority: null,
      buyer: { kind: "business", taxId: "20601234567", legalName: "Bodega Rosita S.A.C.", address: "Av. Lima 123" }, rejection: { reason: "tax_authority_rejected", providerMessage: "RUC dado de baja" } }, { canIssueAgain: true });
    const { api } = await mount({ card: rejected });
    expect(alerts()).toContain("SUNAT rechazó la factura F001-7 después de emitida. No es válida: avísale al comprador y emite una nueva.");
    await click(button("Emitir de nuevo"));
    await settle();
    expect(api.preview).toHaveBeenCalledWith("business");
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.querySelector('[role=tab][aria-selected=true]')?.textContent).toBe("Factura");
    expect((document.getElementById("receipt-tax-id") as HTMLInputElement).value).toBe("20601234567");
    expect((document.getElementById("receipt-legal-name") as HTMLInputElement).value).toBe("Bodega Rosita S.A.C.");
    expect((document.getElementById("receipt-address") as HTMLInputElement).value).toBe("Av. Lima 123");
  });

  test("a rejected receipt of a cancelled order shows its reason and Emitir de nuevo, which asks first", async () => {
    await mount({ card: attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "tax_authority_rejected", providerMessage: "x" } }, { canIssueAgain: true }), orderCancelled: true });
    expect(alerts()).toContain("SUNAT rechazó la boleta B001-124 después de emitida.");
    await click(button("Emitir de nuevo"));
    expect(document.querySelector('[role=dialog]')?.textContent).toContain("El pedido está cancelado; la boleta o factura se emitirá igual.");
  });

  test("a cancelled order keeps showing its live receipt, with the downloads and the note that it stays valid", async () => {
    await mount({ card: attempt(), orderCancelled: true });
    expect(text()).toContain("El pedido se canceló; esta boleta sigue vigente. Anúlala en Factpro si corresponde.");
    expect(button("Descargar PDF")).toBeDefined();
  });

  test("Descargar PDF hands the file to the browser, and a failed download says so and leaves the card unchanged", async () => {
    const download = vi.fn(async () => ok(null));
    await mount({ card: attempt(), api: fakeApi({ download }) });
    await click(button("Descargar PDF"));
    expect(download).toHaveBeenCalledWith("00000000-0000-4000-8000-000000000124", "pdf", "B001-124.pdf");
    expect(alerts()).toBe("");
    download.mockResolvedValueOnce(err({ code: "FILE_UNAVAILABLE", message: "x" }) as never);
    await click(button("Descargar PDF"));
    expect(alerts()).toContain("No se pudo descargar el PDF. Inténtalo de nuevo.");
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    download.mockResolvedValueOnce(err({ code: "FILE_UNAVAILABLE", message: "x" }) as never);
    await click(button("Descargar XML"));
    expect(alerts()).toContain("No se pudo descargar el XML. Inténtalo de nuevo.");
  });

  test("a card that could not be read says so and offers Reintentar, never «no tiene boleta ni factura»", async () => {
    const api = fakeApi({ read: vi.fn().mockResolvedValueOnce(err({ code: "no_answer", message: "x" })).mockResolvedValueOnce(ok<ReceiptCardJson>(attempt())) });
    await mount({ card: null, api });
    expect(text()).toContain("No pudimos cargar la boleta o factura.");
    expect(text()).not.toContain("no tiene boleta ni factura");
    await click(button("Reintentar"));
    expect(text()).toContain("No pudimos cargar la boleta o factura.");
    await click(button("Reintentar"));
    expect(text()).toContain("Boleta B001-124");
  });

  test("issuing from the dialog closes it, shows the receipt, announces it and moves focus to the heading", async () => {
    const issued = attempt({ taxAuthority: { kind: "pending", description: null } });
    const api = fakeApi({ issue: vi.fn(async () => ok<ReceiptCardJson>(issued)) });
    const { onChange } = await mount({ card: none(), api });
    await click(button("Emitir boleta o factura"));
    await settle();
    await click(button("Emitir boleta"));
    await settle();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    expect(polite()).toBe("Boleta emitida.");
    expect(document.activeElement?.id).toBe("order-receipt-title");
    expect(onChange).toHaveBeenCalledWith(issued);
  });

  test("a rejection that arrives by the card's refresh is announced as an alert", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const rejected = attempt({ status: "rejected", issuedAt: null, taxAuthority: null, rejection: { reason: "tax_authority_rejected", providerMessage: null } }, { canIssueAgain: true });
    const api = fakeApi({ read: vi.fn(async () => ok<ReceiptCardJson>(rejected)) });
    await mount({ card: attempt({ taxAuthority: { kind: "pending", description: null } }), api });
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(api.read).toHaveBeenCalledTimes(1);
    expect(alerts()).toContain("La boleta B001-124 fue rechazada.");
    expect(button("Emitir de nuevo")).toBeDefined();
  });

  test("the card stops refreshing while the tab is hidden and refreshes once when shown", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const api = fakeApi({ read: vi.fn(async () => ok<ReceiptCardJson>(attempt({ status: "pending", issuedAt: null, taxAuthority: null }))) });
    await mount({ card: attempt({ status: "pending", issuedAt: null, taxAuthority: null }), api });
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

  test("a poll that started before Comprobar ahora and answers after it does not put the older state back", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let finishPoll: (value: Awaited<ReturnType<ReceiptApi["read"]>>) => void = () => {};
    const api = fakeApi({ read: vi.fn(() => new Promise<Awaited<ReturnType<ReceiptApi["read"]>>>((resolve) => { finishPoll = resolve; })),
      check: vi.fn(async () => ok<ReceiptCardJson>(attempt())) });
    const { onChange } = await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }), api });
    await act(async () => { vi.advanceTimersByTime(10000); });
    await click(button("Comprobar ahora"));
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    await act(async () => finishPoll(ok<ReceiptCardJson>(attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null }))));
    expect(text()).toContain("Emitida el 30 nov, 10:15");
    expect(text()).not.toContain("No sabemos si Factpro la emitió");
    expect(onChange).toHaveBeenCalledOnce();
  });

  test("an unconfirmed receipt whose checks ended does not refresh", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const api = fakeApi();
    await mount({ card: attempt({ status: "unconfirmed", issuedAt: null, taxAuthority: null, checksStopped: true }), api });
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(api.read).not.toHaveBeenCalled();
  });

  test("a resolved receipt never refreshes", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const api = fakeApi();
    await mount({ card: attempt(), api });
    await act(async () => { vi.advanceTimersByTime(60000); });
    expect(api.read).not.toHaveBeenCalled();
  });

  test("the tax authority accepting a receipt by the refresh is announced politely", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const api = fakeApi({ read: vi.fn(async () => ok<ReceiptCardJson>(attempt({ taxAuthority: { kind: "accepted", description: null } }))) });
    await mount({ card: attempt({ taxAuthority: { kind: "pending", description: null } }), api });
    await act(async () => { vi.advanceTimersByTime(10000); });
    expect(polite()).toBe("SUNAT aceptó la boleta B001-124.");
  });
});
