// @vitest-environment jsdom
import type { BuyerPaymentView } from "@shared/contracts/orders";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { createRoutesStub } from "react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { BuyerPaymentContent } from "@core/src/features/orders/presentation/buyer-payment-content";
import { checkoutScreen } from "@core/src/features/orders/presentation/buyer-checkout-screen";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const orderId = "00000000-0000-4000-8000-000000000001";
const imageId = "00000000-0000-4000-8000-000000000002";
const pen = (amount: number) => ({ amount, currency: "PEN" as const });
const wallet = { id: "00000000-0000-4000-8000-0000000000a1", name: "Plin Jorge", method: "digital_wallet", provider: "Plin", holder: "Jorge", imageUrl: "https://cdn.example/qr.png" } as const;
const bank = { id: "00000000-0000-4000-8000-0000000000a2", name: "BCP Tienda", method: "bank_transfer", bank: "BCP", holder: "Tienda", accountNumber: "194-123", cci: "00200000000000000001", imageUrl: null } as const;
const base: BuyerPaymentView = { orderId, total: pen(70), deliveryCharge: pen(10), extraFeeCharge: pen(0), availability: "available", paidAmount: pen(0),
  balanceDue: pen(70), paymentStatus: "pending", methods: [wallet, bank], payments: [] };
const i18n = createInstance();
void i18n.use(initReactI18next).init({ lng: "es", resources });

describe("BuyerPaymentContent", () => {
  let root: Root | undefined;
  beforeEach(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn().mockResolvedValue(undefined) }, configurable: true }); });
  afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ""; vi.restoreAllMocks(); });

  async function mount(view: BuyerPaymentView) {
    const screen = checkoutScreen({ state: "confirmed", view });
    if (screen.kind !== "payment" && screen.kind !== "paid" && screen.kind !== "payment_unavailable") throw new Error(`No payment content for ${screen.kind}`);
    const Stub = createRoutesStub([{ path: "/", Component: () => <BuyerPaymentContent screen={screen} /> }]);
    const container = document.body.appendChild(document.createElement("div"));
    root = createRoot(container);
    await act(async () => root!.render(<I18nextProvider i18n={i18n}><Stub /></I18nextProvider>));
    return container;
  }
  const button = (container: HTMLElement, name: string) => [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name || candidate.getAttribute("aria-label") === name);
  const pick = (container: HTMLElement, file: File) => act(async () => {
    const input = container.querySelector<HTMLInputElement>("input[type=file]")!;
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const png = (size = 248 * 1024) => new File([new Uint8Array(size)], "pago.png", { type: "image/png" });
  const mockUpload = () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ id: imageId, url: "https://cdn.example/r.png" }), { status: 201 }));

  test("lays the payment methods in one wrapping row instead of a two-column grid", async () => {
    const container = await mount(base);
    const group = container.querySelector("fieldset")!;
    expect(group.className).toContain("flex-wrap");
    expect(group.className).not.toContain("grid");
    expect([...group.querySelectorAll("input[type=radio]")]).toHaveLength(2);
  });

  test("offers one option per method by its name, in order, with the first selected and long names wrapping", async () => {
    const longName = "Cuenta de ahorros en soles del Banco Interbancario de Lima para pagos";
    const methods = [{ ...bank, id: "00000000-0000-4000-8000-0000000000b1", name: "Interbank" }, { ...wallet, id: "00000000-0000-4000-8000-0000000000b2", name: "Yape Rosa" },
      { ...bank, id: "00000000-0000-4000-8000-0000000000b3", name: longName }, { ...wallet, id: "00000000-0000-4000-8000-0000000000b4", name: "Yape Carla" }];
    const container = await mount({ ...base, methods });
    const options = [...container.querySelectorAll("[data-store-part=payment-method]")];
    expect(options.map((option) => option.textContent)).toEqual(["Interbank", "Yape Rosa", longName, "Yape Carla"]);
    expect(options.every((option) => option.className.includes("break-words"))).toBe(true);
    expect(options.map((option) => option.querySelector<HTMLInputElement>("input")!.checked)).toEqual([true, false, false, false]);
    expect(container.querySelector("[data-store-part=payment-details] h3")?.textContent).toBe("Interbank");
  });

  test("offers no options row in the checkout when a single method is visible", async () => {
    const container = await mount({ ...base, methods: [{ ...wallet, name: "Yape Rosa" }] });
    expect(container.querySelector("fieldset")).toBeNull();
    expect(container.querySelector("input[type=radio]")).toBeNull();
    const details = container.querySelector("[data-store-part=payment-details]")!;
    expect(details.querySelector("h3")?.textContent).toBe("Yape Rosa");
    expect(details.textContent).toContain("Plin");
    expect(details.querySelector("img")?.getAttribute("alt")).toBe("Instrucciones de Yape Rosa");
  });

  test("shows the contained QR beside the wallet data and the amounts, without a separate summary card", async () => {
    const container = await mount(base);
    expect(container.querySelector("section[aria-label='Resumen del pedido']")).toBeNull();
    const details = container.querySelector("[data-store-part=payment-details]")!;
    const qr = details.querySelector("[data-store-part=payment-image] img")!;
    expect(qr.getAttribute("src")).toBe("https://cdn.example/qr.png");
    const plate = details.querySelector("[data-store-part=payment-image]")!;
    expect(plate.className).toContain("size-[8.5rem]");
    expect(qr.className).toContain("size-full");
    const row = (label: string) => [...details.querySelectorAll("dt")].find((term) => term.textContent === label)?.nextElementSibling?.textContent;
    expect(row("Proveedor")).toBe("Plin");
    expect(row("Titular")).toBe("Jorge");
    expect(row("Monto a pagar")).toContain("70");
    expect(row("Total del pedido")).toBeUndefined();
    expect(row("Incluye entrega")).toBeUndefined();
    expect(row("Saldo pendiente")).toBeUndefined();
  });

  test("switches the method and copies the account and CCI", async () => {
    const container = await mount(base);
    await act(async () => container.querySelector<HTMLInputElement>("input[value='00000000-0000-4000-8000-0000000000a2']")!.click());
    expect(container.textContent).toContain("BCP");
    await act(async () => button(container, "Copiar cuenta")!.click());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("194-123");
    expect(container.querySelector("[role=status]")?.textContent).toBe("Cuenta copiada.");
    await act(async () => button(container, "Copiar CCI")!.click());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("00200000000000000001");
  });

  test("shows a wallet's phone number with its copy button only when it has one", async () => {
    const container = await mount({ ...base, methods: [{ ...wallet, phone: "987 654 321" }, { ...wallet, id: "00000000-0000-4000-8000-0000000000b2", name: "Yape Rosa" }] });
    expect(container.textContent).toContain("987 654 321");
    await act(async () => button(container, "Copiar número")!.click());
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith("987 654 321");
    expect(container.querySelector("[role=status]")?.textContent).toBe("Número copiado.");
    await act(async () => container.querySelector<HTMLInputElement>("input[value='00000000-0000-4000-8000-0000000000b2']")!.click());
    expect(button(container, "Copiar número")).toBeUndefined();
  });

  test("keeps the focus on the copy button after copying", async () => {
    const container = await mount(base);
    await act(async () => container.querySelector<HTMLInputElement>("input[value='00000000-0000-4000-8000-0000000000a2']")!.click());
    const copy = button(container, "Copiar CCI") as HTMLButtonElement;
    act(() => copy.focus());
    await act(async () => copy.click());
    expect(container.querySelector("[role=status]")?.textContent).toBe("CCI copiada.");
    expect(document.activeElement).toBe(button(container, "Copiar CCI"));
    expect(document.activeElement).toBe(copy);
  });

  test("uploads the receipt, lists its name and size in the row and submits it", async () => {
    const fetchSpy = mockUpload();
    const container = await mount(base);
    const submit = button(container, "Ya pagué") as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    await pick(container, png());
    expect(fetchSpy).toHaveBeenCalledWith(`/api/buyer/orders/${orderId}/images`, expect.objectContaining({ method: "POST" }));
    const chosen = container.querySelector("[data-testid=receipt-file]")!;
    expect(chosen.textContent).toContain("pago.png");
    expect(chosen.textContent).toContain("248 KB");
    expect(container.textContent).toContain("Captura lista para enviar.");
    expect(submit.disabled).toBe(false);
    fetchSpy.mockImplementation(async (url) => String(url).endsWith("/reports") ? new Response(JSON.stringify({ paymentId: orderId, status: "reported" }), { status: 201 })
      : new Response(JSON.stringify(base), { status: 200 }));
    await act(async () => submit.click());
    expect(fetchSpy).toHaveBeenCalledWith(`/api/buyer/orders/${orderId}/reports`, expect.objectContaining({ method: "POST" }));
    // The pending notice comes from the refreshed view, not from the report answer: here only the sent file is cleared.
    expect(container.querySelector("[data-testid=receipt-file]")).toBeNull();
    expect(container.querySelector("[role=alert]")).toBeNull();
  });

  test("removes the chosen file and disables the submit button again", async () => {
    mockUpload();
    const container = await mount(base);
    await pick(container, png());
    await act(async () => button(container, "Quitar archivo")!.click());
    expect(container.querySelector("[data-testid=receipt-file]")).toBeNull();
    expect(container.textContent).not.toContain("Captura lista para enviar.");
    expect((button(container, "Ya pagué") as HTMLButtonElement).disabled).toBe(true);
  });

  test("moves the focus to the file control after removing the file", async () => {
    mockUpload();
    const container = await mount(base);
    await pick(container, png());
    await act(async () => button(container, "Quitar archivo")!.click());
    expect(document.activeElement).toBe(container.querySelector("input[type=file]"));
  });

  test("shows only the verification sentence below the attach row, not the format twice", async () => {
    const container = await mount(base);
    expect(container.textContent).toContain("La tienda verificará el pago.");
    expect(container.textContent?.match(/hasta 10 MB/g)).toHaveLength(1);
  });

  test("shows no amounts card once paid, keeps it while unavailable, and never a payment form", async () => {
    for (const view of [{ ...base, paymentStatus: "paid" as const, paidAmount: pen(70), balanceDue: pen(0) }, { ...base, availability: "checkout_pending" as const }]) {
      const container = await mount(view);
      const summary = container.querySelector("section[aria-label='Resumen del pedido']")?.textContent;
      if (view.paymentStatus === "paid") expect(summary).toBeUndefined(); else expect(summary).toContain("Total del pedido");
      expect(container.querySelector("input[type=file]")).toBeNull();
      act(() => root?.unmount());
    }
  });

  test("rejects an unsupported file and offers a retry when the upload fails", async () => {
    const container = await mount(base);
    await pick(container, new File(["x"], "nota.pdf", { type: "application/pdf" }));
    expect(container.querySelector("[role=alert]")?.textContent).toBe("Usa una imagen JPG, PNG o WEBP de hasta 10 MB.");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("down", { status: 502 }));
    await pick(container, png());
    expect(container.querySelector("[role=alert]")?.textContent).toContain("No se pudo subir la captura");
    mockUpload();
    await act(async () => button(container, "Reintentar subida")!.click());
    expect(container.textContent).toContain("Captura lista para enviar.");
  });

  test("keeps the amounts and the sent receipts when there is nothing to pay or no way to pay", async () => {
    const withReceipt = { ...base, methods: [], paidAmount: pen(20), balanceDue: pen(50),
      payments: [{ id: imageId, status: "confirmed" as const, amount: pen(20), receiptImageUrl: "https://cdn.example/r.png", reportedAt: null }] };
    const container = await mount(withReceipt);
    expect(container.textContent).toContain("El negocio aún no ha configurado sus datos de cobro");
    expect(container.textContent).toContain("Saldo pendiente");
    expect(container.querySelector("a[href='https://cdn.example/r.png']")?.textContent).toBe("Ver captura · Confirmado");
  });
});
