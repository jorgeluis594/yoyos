// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import resources from "@core/app/locales";
import { expect, test, vi } from "vitest";
import { CheckoutAgencyDestination } from "@core/app/components/checkout-agency-destination";
import type { AgencyChoice, AgencyChoices } from "@core/src/features/delivery-settings/domain/agency-choices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const choice = (id: string, name: string, price: number | null, districtCode: string, district: string, deliveryPayment: AgencyChoice["deliveryPayment"] = "prepaid", address = "Av. Test 1"): AgencyChoice => ({
  rateId: `rate-${id}`, optionName: "Agencia", price: price === null ? null : { amount: price, currency: "PEN" }, deliveryPayment, extraFee: null, orderTotal: { amount: (price ?? 0) + 100, currency: "PEN" },
  agency: { id, name, address, courier: { id: "courier", name: "Shalom" }, location: { country: "PE" as const, districtCode, district, province: "AREQUIPA", department: "AREQUIPA" } },
});
const olva = choice("a1", "Olva Cayma", 10, "040103", "CAYMA");
const cayma = choice("a2", "Agencia Cayma", 12, "040103", "CAYMA");
const buyerDistrict = { district: "CHARACATO", province: "AREQUIPA", department: "AREQUIPA" };
const render = (choices: AgencyChoices, props: { value?: string; homeOffered?: boolean } = {}) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>
  <CheckoutAgencyDestination choices={choices} buyerDistrict={buyerDistrict} value={props.value ?? ""} homeOffered={props.homeOffered ?? true}
    onChange={() => undefined} onChangeDistrict={() => undefined} onSwitchToHome={() => undefined} /></I18nextProvider>);

const host = (html: string) => { const element = document.createElement("div"); element.innerHTML = html; return element; };
const options = (html: string) => [...host(html).querySelectorAll("[data-store-part=option]")];

test("district level shows the destination agencies as radios with name, street and district, courier and price, without a notice or a select", () => {
  const html = render({ level: "district", choices: [olva, cayma] });
  const group = host(html).querySelector("[role=radiogroup]")!;
  expect(host(html).querySelector("#delivery-agency-label")?.textContent).toBe("Agencia de destino");
  expect(group.getAttribute("aria-labelledby")).toBe("delivery-agency-label");
  expect(html).not.toContain("<select");
  const [first, second] = options(html);
  expect(first.querySelector("[role=radio]")?.getAttribute("value")).toBe("a1");
  expect([...first.querySelectorAll("span")].map(span => span.children.length === 0 ? span.textContent : null).filter(Boolean).map(text => text!.replace(/\s/g, " "))).toEqual(["Olva Cayma", "Av. Test 1 · Cayma", "Shalom", "S/ 10.00"]);
  expect(second.textContent).toContain("Agencia Cayma");
  expect(html).not.toContain('role="status"');
});

test("an agency shows its street without the catalog reference, and the whole address when there is none", () => {
  const withReference = choice("a3", "CALLERIA AV SAENZ PEÑA", 5, "250101", "CALLERIA", "prepaid", "AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI, REF. A DOS CUADRAS DEL OVALO");
  const [option] = options(render({ level: "district", choices: [withReference, olva] }));
  expect(option.textContent).toContain("AV. SAENZ PEÑA 229, CALLERIA - CORONEL PORTILLO - UCAYALI · Calleria");
  expect(option.textContent).not.toContain("REF.");
});

test("an unpriced agency reads «Se paga en destino» and a priced one paid at destination keeps its amount with the mark, never «Gratis»", () => {
  const unpriced = choice("a4", "Pucallpa Centro", null, "040103", "CAYMA", "at_destination");
  const atDestination = choice("a5", "Agencia Zero", 0, "040103", "CAYMA", "at_destination");
  const [zero, none] = options(render({ level: "district", choices: [atDestination, unpriced] }));
  expect(none.querySelector("[data-store-part=option-cost]")?.textContent).toBe("Se paga en destino");
  expect(zero.querySelector("[data-store-part=option-cost]")?.textContent).toMatch(/S\/\s0\.00/);
  expect(zero.textContent).toContain("Pago en destino");
  expect(zero.textContent).not.toContain("Gratis");
});

test("province level shows the province notice above the list with catalog names", () => {
  const html = render({ level: "province", choices: [olva, cayma] });
  expect(html).toContain("No hay agencias en CHARACATO. Estas son las de la provincia de AREQUIPA.");
  expect(html.indexOf("No hay agencias en")).toBeLessThan(html.indexOf("Agencia de destino"));
});

test("department level shows the department notice naming district, province and department", () => {
  const html = render({ level: "department", choices: [olva] });
  expect(html).toContain("No hay agencias en CHARACATO. Estas son las del departamento de AREQUIPA.");
});

test("no agencies offers Cambiar distrito and Pasar a Entrega a domicilio only when home is offered", () => {
  const withHome = render({ level: "none" });
  expect(withHome).toContain("No hay agencias disponibles para envío a CHARACATO.");
  expect(withHome).toContain("Cambiar distrito");
  expect(withHome).toContain("Pasar a Entrega a domicilio");
  expect(withHome).not.toContain("Agencia de destino");
  const withoutHome = render({ level: "none" }, { homeOffered: false });
  expect(withoutHome).toContain("Cambiar distrito");
  expect(withoutHome).not.toContain("Pasar a Entrega a domicilio");
});

test("a single agency renders selected", () => {
  const html = render({ level: "district", choices: [olva] }, { value: "a1" });
  expect(host(html).querySelector("[role=radio][value=a1]")?.getAttribute("aria-checked")).toBe("true");
});

test("Enter in the agency search does not submit the checkout around it", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  const many = Array.from({ length: 9 }, (_, index) => choice(`m${index}`, `Agencia ${index}`, 10, "040103", "CAYMA"));
  await act(async () => root.render(<I18nextProvider i18n={i18n}><form><CheckoutAgencyDestination choices={{ level: "district", choices: [many[0]!, ...many.slice(1)] }} buyerDistrict={buyerDistrict}
    value="" homeOffered onChange={() => undefined} onChangeDistrict={() => undefined} onSwitchToHome={() => undefined} /></form></I18nextProvider>));
  const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => { container.querySelector('input[type="search"]')!.dispatchEvent(enter); });
  expect(enter.defaultPrevented).toBe(true);
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
