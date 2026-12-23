// @vitest-environment jsdom
import type { ReactNode } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { describe, expect, test } from "vitest";
import { CheckoutReviewFields } from "@core/app/components/checkout-sections";
import { CheckoutDocumentField, CheckoutInvoiceFields, CheckoutLookupStatus } from "@core/app/components/checkout-customer-fields";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const ptI18n = createInstance();
await ptI18n.use(initReactI18next).init({ lng: "pt", resources });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Options = Partial<{ needed: boolean; numberError: string; taxIdError: string; businessNameError: string; searching: boolean; delivery: ReactNode }>;
function render(options: Options = {}, language = i18n) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  void act(() => root.render(<I18nextProvider i18n={language}>
    <CheckoutReviewFields message={null} name={{ defaultValue: "Ana" }} phone={{ defaultValue: "+51977909427" }} delivery={options.delivery ?? null}
      document={<CheckoutDocumentField type={{ name: "documentType", value: "national_id", onChange: () => undefined, onBlur: () => undefined }}
        number={{ defaultValue: "" }} numberError={options.numberError} />}
      lookupStatus={<CheckoutLookupStatus searching={options.searching ?? false} />}
      invoice={<CheckoutInvoiceFields needed={options.needed ?? false} onNeededChange={() => undefined} taxId={{ defaultValue: "" }} taxIdError={options.taxIdError}
        businessName={{ defaultValue: "" }} businessNameError={options.businessNameError} address={{ defaultValue: "" }} />} /></I18nextProvider>));
  return { container, unmount: () => act(() => root.unmount()) };
}
const labels = (container: HTMLElement) => [...container.querySelectorAll("label, #document-title")].map((label) => label.textContent);
const open = async (trigger: HTMLElement) => { await act(async () => trigger.click()); return [...document.querySelectorAll<HTMLElement>("[role=option]")].map((option) => option.textContent); };

describe("the checkout customer fields", () => {
  test("ask the document first under one visible label, then Nombre and Celular, then Necesito factura, with the reason for the document said once", async () => {
    const { container, unmount } = render();
    expect(labels(container)).toEqual(["Documento (opcional)", "Nombre", "Celular", "Necesito factura"]);
    expect(container.querySelector("#document-hint")?.textContent).toBe("Para tu boleta y para completar tus datos.");
    const group = container.querySelector("fieldset:has(> legend#document-title)")!;
    const trigger = group.querySelector<HTMLElement>("#buyer-document-type")!;
    const number = group.querySelector<HTMLInputElement>("#buyer-document-number")!;
    expect(trigger.getAttribute("aria-label")).toBe("Tipo de documento");
    expect(trigger.textContent).toMatch(/^DNI/);
    expect(number.getAttribute("aria-label")).toBe("Número");
    expect(group.querySelector<HTMLInputElement>("input[name=documentType]")?.value).toBe("national_id");
    expect(await open(trigger)).toEqual(["DNI", "Carné de extranjería", "Pasaporte"]);
    expect(container.querySelector("#need-invoice")).not.toBeNull();
    unmount();
  });

  test("open the selects inside the card, so their lists take the store theme", async () => {
    const { container, unmount } = render();
    await open(container.querySelector<HTMLElement>("#buyer-document-type")!);
    expect(container.querySelector("[data-store-part=card] [data-slot=select-content]")).not.toBeNull();
    unmount();
  });

  test("open a select of the delivery inside the delivery card", async () => {
    const { container, unmount } = render({ delivery: <Select><SelectTrigger id="delivery-rate"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="a">Motorizado</SelectItem></SelectContent></Select> });
    await open(container.querySelector<HTMLElement>("#delivery-rate")!);
    const card = container.querySelector("#delivery-rate")!.closest("[data-store-part=card]")!;
    expect(card.querySelector("[data-slot=select-content]")).not.toBeNull();
    unmount();
  });

  test("show RUC, Razón social and Dirección fiscal (opcional) only once Necesito factura is checked", () => {
    const closed = render({ needed: false });
    expect(closed.container.querySelector("#invoice-tax-id")).toBeNull();
    closed.unmount();
    const open = render({ needed: true });
    expect(labels(open.container).slice(-4)).toEqual(["Necesito factura", "RUC", "Razón social", "Dirección fiscal (opcional)"]);
    open.unmount();
  });

  test("show each format error next to its field and describe the field by it", () => {
    const { container, unmount } = render({ needed: true, numberError: "El DNI tiene 8 dígitos.", taxIdError: "El RUC tiene 11 dígitos y empieza con 1 o 2.", businessNameError: "Escribe la razón social." });
    for (const [field, error, text] of [["buyer-document-number", "document-error", "El DNI tiene 8 dígitos."], ["invoice-tax-id", "tax-id-error", "El RUC tiene 11 dígitos y empieza con 1 o 2."],
      ["invoice-name", "invoice-name-error", "Escribe la razón social."]] as const) {
      const input = container.querySelector(`#${field}`)!;
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(input.getAttribute("aria-describedby")).toContain(error);
      expect(container.querySelector(`#${error}`)?.textContent).toBe(text);
    }
    unmount();
  });

  test("announce the search politely to screen readers, in a region that is always in the page, and never show an autocomplete note", () => {
    const quiet = render();
    const region = quiet.container.querySelector("#buyer-lookup-status")!;
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.className).toContain("sr-only");
    expect(region.textContent).toBe("");
    quiet.unmount();
    const searching = render({ searching: true });
    expect(searching.container.querySelector("#buyer-lookup-status")?.textContent).toBe("Buscando tus datos…");
    expect(searching.container.textContent).not.toContain("Completamos tus datos");
    searching.unmount();
  });

  test("speak the buyer's language", () => {
    const { container, unmount } = render({ needed: true }, ptI18n);
    expect(container.textContent).toContain("Preciso de fatura");
    expect(container.textContent).toContain("Razão social");
    expect(labels(container)).toContain("Celular");
    unmount();
  });
});
