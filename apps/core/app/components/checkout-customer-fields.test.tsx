// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { describe, expect, test } from "vitest";
import { CheckoutReviewFields } from "@core/app/components/checkout-sections";
import { CheckoutAutocompleteNote, CheckoutDocumentField, CheckoutInvoiceFields } from "@core/app/components/checkout-customer-fields";

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });
const ptI18n = createInstance();
await ptI18n.use(initReactI18next).init({ lng: "pt", resources });
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

type Options = Partial<{ needed: boolean; numberError: string; taxIdError: string; businessNameError: string; searching: boolean; noteVisible: boolean; noteSearching: boolean }>;
function render(options: Options = {}, language = i18n) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  void act(() => root.render(<I18nextProvider i18n={language}>
    <CheckoutReviewFields message={null} name={{ defaultValue: "Ana" }} phone={{ defaultValue: "+51977909427" }} delivery={null}
      document={<CheckoutDocumentField searching={options.searching ?? false} type={{ name: "documentType", value: "national_id", onChange: () => undefined, onBlur: () => undefined }}
        number={{ defaultValue: "" }} numberError={options.numberError} />}
      phoneNote={<CheckoutAutocompleteNote visible={options.noteVisible ?? false} searching={options.noteSearching ?? false} />}
      invoice={<CheckoutInvoiceFields needed={options.needed ?? false} onNeededChange={() => undefined} taxId={{ defaultValue: "" }} taxIdError={options.taxIdError}
        businessName={{ defaultValue: "" }} businessNameError={options.businessNameError} address={{ defaultValue: "" }} />} /></I18nextProvider>));
  return { container, unmount: () => act(() => root.unmount()) };
}
const labels = (container: HTMLElement) => [...container.querySelectorAll("label, legend")].map((label) => label.textContent);

describe("the checkout customer fields", () => {
  test("ask the document first, then Nombre and Teléfono, then Necesito factura, with the reason for the document", () => {
    const { container, unmount } = render();
    expect(labels(container)).toEqual(["Documento (opcional)", "Tipo de documento", "Número", "Nombre", "Teléfono", "Necesito factura"]);
    expect(container.querySelector("#document-hint")?.textContent).toBe("Opcional. Para tu boleta y para completar tus datos.");
    const select = container.querySelector<HTMLSelectElement>("#buyer-document-type")!;
    expect(select.value).toBe("national_id");
    expect([...select.options].map((option) => option.textContent)).toEqual(["DNI", "Carné de extranjería", "Pasaporte"]);
    expect(container.querySelector("#need-invoice")).not.toBeNull();
    unmount();
  });

  test("show RUC, Razón social and Dirección fiscal (opcional) only once Necesito factura is checked", () => {
    const closed = render({ needed: false });
    // Without hydration the fields are always there (a page without JavaScript cannot reveal them); the test renders on the client.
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

  test("announce the search and the autocomplete note politely, in regions that are always in the page", () => {
    const quiet = render();
    for (const id of ["document-status", "buyer-lookup-note"]) {
      const region = quiet.container.querySelector(`#${id}`)!;
      expect(region.getAttribute("role")).toBe("status");
      expect(region.getAttribute("aria-live")).toBe("polite");
      expect(region.textContent).toBe("");
    }
    quiet.unmount();
    const searching = render({ searching: true });
    expect(searching.container.querySelector("#document-status")?.textContent).toBe("Buscando tus datos…");
    searching.unmount();
    const phoneSearching = render({ noteSearching: true });
    expect(phoneSearching.container.querySelector("#buyer-lookup-note")?.textContent).toBe("Buscando tus datos…");
    phoneSearching.unmount();
    const filled = render({ noteVisible: true });
    expect(filled.container.querySelector("#buyer-lookup-note")?.textContent).toBe("Completamos tus datos de tu última compra. Puedes corregirlos.");
    filled.unmount();
  });

  test("put the note right under Teléfono, before Necesito factura", () => {
    const { container, unmount } = render({ noteVisible: true });
    const phone = container.querySelector("#buyer-phone")!;
    const note = container.querySelector("#buyer-lookup-note")!;
    const invoice = container.querySelector("#need-invoice")!;
    expect(phone.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note.compareDocumentPosition(invoice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
  });

  test("speak the buyer's language", () => {
    const { container, unmount } = render({ needed: true }, ptI18n);
    expect(container.textContent).toContain("Preciso de fatura");
    expect(container.textContent).toContain("Razão social");
    unmount();
  });
});
