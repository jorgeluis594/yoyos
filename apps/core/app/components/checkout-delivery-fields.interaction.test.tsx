// @vitest-environment jsdom
import { CountryPlaces } from "@core/app/components/places";
import { act } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import resources from "@core/app/locales";
import { CheckoutDeliveryFields, type CheckoutDeliveryDraft } from "@core/app/components/checkout-delivery-fields";
import { enterLocationMethod } from "@core/app/components/checkout-location";
import { requestBuyerDeliveryQuotation } from "@core/src/features/delivery-settings/infrastructure/quotation-api";
import { err, ok } from "@shared/functional";
import { peruPlaces } from "@shared/countries/peru/places";
import type { CheckoutDeliveryOptions, PublicCheckoutResponse } from "@shared/contracts/order-checkout";
const { canonicalArea } = peruPlaces;

vi.mock("@core/app/components/checkout-location", async importOriginal => {
  const actual = await importOriginal<typeof import("@core/app/components/checkout-location")>();
  return { ...actual, enterLocationMethod: vi.fn(actual.enterLocationMethod) };
});
vi.mock("@core/src/features/delivery-settings/infrastructure/quotation-api", () => ({ requestBuyerDeliveryQuotation: vi.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const instances = { es: createInstance(), pt: createInstance() };
await instances.es.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });
await instances.pt.use(initReactI18next).init({ lng: "pt", resources, interpolation: { escapeValue: false } });

const total = { amount: 10, currency: "PEN" as const };
const checkout: PublicCheckoutResponse = { companyName: "Shop", number: 1001, buyer: null, delivery: null,
  deliveryCost: { amount: 0, currency: "PEN" }, itemsTotal: total, total,
  items: [{ productName: "Product", variantAttributes: {}, sku: null, imageUrl: null, quantity: 1, unitPrice: total, subtotal: total }], state: { kind: "pending" } };
const savedHome = (districtCode: string): PublicCheckoutResponse => ({ ...checkout, deliveryCost: { amount: 8, currency: "PEN" }, total: { amount: 18, currency: "PEN" }, delivery: {
  method: "home", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } }, destination: { address: "Old street", country: "PE", districtCode, district: "Old district", province: "Lima", department: "Lima", instructions: null },
  pricing: { quotationId: "00000000-0000-4000-8000-000000000020", rateId: "00000000-0000-4000-8000-000000000021", optionId: "00000000-0000-4000-8000-000000000022", settingsVersion: 1, deliveryPayment: "prepaid" as const, extraFee: null },
} } as PublicCheckoutResponse);
type Area = ReturnType<typeof canonicalArea>;
const savedStore = { ...checkout, delivery: { method: "store", recipient: { name: "Ana", phone: "999", identity: { kind: "absent" } },
  pickupPoint: { name: "Shop", address: "Street", instructions: null } } } as unknown as PublicCheckoutResponse;
const places = (codes: Partial<{ departmentCodes: string[]; provinceCodes: string[]; districtCodes: string[] }>): Area =>
  canonicalArea({ departmentCodes: [], provinceCodes: [], districtCodes: [], ...codes });
const store = { enabled: true as const, pickupPoint: { name: "Shop", address: "Street", instructions: null } };
const method = (area: Area | null) => area ? { offered: true as const, places: area } : { offered: false as const };
const optionsOf = (home: Area | null, agency: Area | null): CheckoutDeliveryOptions => ({ home: method(home), agency: method(agency), store }) as CheckoutDeliveryOptions;

const mounted: (() => void)[] = [];
const requests = vi.mocked(requestBuyerDeliveryQuotation);
beforeEach(() => { requests.mockReset(); requests.mockResolvedValue(ok({ rates: [] } as never)); });
afterEach(() => { mounted.splice(0).forEach(unmount => unmount()); document.body.innerHTML = ""; });

function element(options: CheckoutDeliveryOptions, value = checkout, language: "es" | "pt" = "es") {
  return <CountryPlaces country="PE"><I18nextProvider i18n={instances[language]}><CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001" checkout={value} options={options}
    recipient={{ name: "Ana", phone: "+51977909427" }} onChange={() => undefined} /></I18nextProvider></CountryPlaces>;
}
async function mount(options: CheckoutDeliveryOptions, value = checkout, language: "es" | "pt" = "es") {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(element(options, value, language)));
  mounted.push(() => root.unmount());
  return container;
}
const input = (level: "department" | "province" | "district") => document.querySelector<HTMLInputElement>(`input[id$="-${level}"]`)!;
const regions = () => [...document.querySelectorAll('[role="status"]')].filter(item => item.getAttribute("aria-live") === "polite");
const notice = () => regions()[0]!.textContent;
const loading = () => regions()[1]!.textContent;
const values = () => [input("department").value, input("province").value, input("district").value];
const typed = (field: HTMLInputElement, text: string) => act(async () => {
  field.focus();
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
});
const enter = (field: HTMLInputElement) => act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
const choose = async (field: HTMLInputElement, text: string) => { await typed(field, text); await enter(field); };
const clear = async (field: HTMLInputElement) => { await typed(field, ""); await enter(field); };
const open = (field: HTMLInputElement) => act(async () => { field.focus(); field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
const optionTexts = () => [...document.querySelectorAll('[role="option"]')].map(option => option.textContent);
// The home rate is a design-system Select: a button that opens the list of rates.
const ratesTrigger = () => document.querySelector<HTMLElement>("#delivery-rate")!;
const openRates = () => act(async () => { ratesTrigger().click(); });
/** Chooses from the list already open: clicking the trigger again may close it. */
const pickOpenRate = (name: string) => act(async () => { [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(option => option.textContent!.includes(name))!.click(); });
const chooseRate = async (name: string) => {
  await openRates();
  await pickOpenRate(name);
};
const pickMethod = (value: string) => act(async () => { document.querySelector<HTMLInputElement>(`input[type=radio][value=${value}]`)!.click(); });
const calls = () => requests.mock.calls.map(([request]) => [request.districtCode, request.trigger]);

const preselectedText = "Completamos automáticamente los campos que tienen una sola opción.";
const lima = places({ provinceCodes: ["1501"] });

test("a store covering province Lima opens home with Lima and Lima preselected, the preselection notice and no Huamantanga", async () => {
  await mount(optionsOf(lima, null));
  expect(values()).toEqual(["Lima", "Lima", ""]);
  expect(notice()).toBe(preselectedText);
  await open(input("district"));
  expect(optionTexts()).toHaveLength(43);
  expect(optionTexts()).not.toContain("Huamantanga");
  expect(requests).not.toHaveBeenCalled();
});

test("picking a province under a whole department empties the notice and quotes the picked district", async () => {
  await mount(optionsOf(places({ departmentCodes: ["15"] }), null));
  expect(values()).toEqual(["Lima", "", ""]);
  expect(notice()).toBe(preselectedText);
  await choose(input("province"), "canta");
  expect(notice()).toBe("");
  await choose(input("district"), "huaros");
  expect(calls()).toEqual([["150404", "picked"]]);
});

test("a store covering only Miraflores fills the three levels on load and requests one quotation without buyer action", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122"] }), null));
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(notice()).toBe(preselectedText);
  expect(calls()).toEqual([["150122", "automatic"]]);
});

test("switching from home to agency shows a single cleared message and issues no quotation for the old district", async () => {
  await mount(optionsOf(lima, places({ departmentCodes: ["04"] })));
  await choose(input("district"), "miraflores");
  expect(calls()).toEqual([["150122", "picked"]]);
  await pickMethod("agency");
  expect(notice()).toBe("Envío a agencia no llega a Miraflores. Completamos los campos que tienen una sola opción; elige tu distrito.");
  expect(values()).toEqual(["Arequipa", "", ""]);
  expect(calls()).toEqual([["150122", "picked"]]);
  expect(regions()).toHaveLength(2);
});

test("switching methods with a covered district issues exactly one quotation for it", async () => {
  await mount(optionsOf(lima, lima));
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(notice()).toBe("");
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(calls()).toEqual([["150122", "picked"], ["150122", "automatic"]]);
});

test("switching to agency where only Yanahuara is covered preselects it and requests its quotation with trigger automatic", async () => {
  await mount(optionsOf(lima, places({ districtCodes: ["040126"] })));
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(values()).toEqual(["Arequipa", "Arequipa", "Yanahuara"]);
  expect(notice()).toBe("Envío a agencia no llega a Miraflores. Completamos los campos que tienen una sola opción.");
  expect(calls().at(-1)).toEqual(["040126", "automatic"]);
});

test("the last picked district survives keeping the saved delivery and returning to home", async () => {
  await mount(optionsOf(lima, null), savedHome("150101"));
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", "Lima"]);
  await choose(input("district"), "miraflores");
  await pickMethod("keep");
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
});

test("a fresh form starts home from the saved delivery district", async () => {
  await mount(optionsOf(lima, null), savedHome("150122"));
  expect(document.querySelector<HTMLInputElement>("input[type=radio][value=keep]")!.checked).toBe(true);
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(notice()).toBe("");
  expect(calls()).toEqual([["150122", "automatic"]]);
});

test("a saved district outside coverage is reported cleared when entering home", async () => {
  await mount(optionsOf(lima, null), savedHome("150403"));
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", ""]);
  expect(notice()).toBe("Entrega a domicilio no llega a Huamantanga. Completamos los campos que tienen una sola opción; elige tu distrito.");
});

test("clearing a preselected district leaves it empty, empties the notice and quotes nothing until it is picked again", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122"] }), null));
  expect(calls()).toHaveLength(1);
  await clear(input("district"));
  expect(values()).toEqual(["Lima", "Lima", ""]);
  expect(notice()).toBe("");
  expect(calls()).toHaveLength(1);
  await choose(input("district"), "miraflores");
  expect(calls().at(-1)).toEqual(["150122", "picked"]);
});

test("clearing the department clears the three levels and picking it again preselects province and district with the notice", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122", "040126"] }), null));
  expect(values()).toEqual(["", "", ""]);
  await choose(input("department"), "arequipa");
  expect(values()).toEqual(["Arequipa", "Arequipa", "Yanahuara"]);
  expect(notice()).toBe(preselectedText);
  await clear(input("department"));
  expect(values()).toEqual(["", "", ""]);
  expect(notice()).toBe("");
  await choose(input("department"), "lima");
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(notice()).toBe(preselectedText);
});

test("choosing the same department again changes nothing and does not preselect", async () => {
  await mount(optionsOf(places({ departmentCodes: ["15"] }), null));
  await choose(input("province"), "canta");
  expect(notice()).toBe("");
  await choose(input("department"), "lima");
  expect(values()).toEqual(["Lima", "Canta", ""]);
  expect(notice()).toBe("");
});

test("an explicit district clear survives a store pickup round trip with department and province kept", async () => {
  await mount(optionsOf(lima, null));
  await choose(input("district"), "miraflores");
  await clear(input("district"));
  await pickMethod("store");
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", ""]);
  expect(calls()).toEqual([["150122", "picked"]]);
});

test("in a single-district store a store pickup round trip after clearing preselects the district again with the notice", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122"] }), null));
  await clear(input("district"));
  await pickMethod("store");
  expect(notice()).toBe("");
  await pickMethod("home");
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(notice()).toBe(preselectedText);
});

test("a catalog order without saved delivery shows the group hint and no text naming a chat or channel", async () => {
  await mount(optionsOf(lima, null));
  const hint = document.querySelector("legend + p")!;
  expect(hint.textContent).toBe("Escribe para buscar. Solo aparecen los lugares donde la tienda entrega; si el tuyo no está, consulta con la tienda.");
  expect(input("department").getAttribute("aria-describedby")).toBe(hint.id);
  expect(input("district").getAttribute("aria-describedby")).toBeNull();
  expect(document.body.textContent).not.toMatch(/chat|WhatsApp|canal/i);
});

test("the checkout empty search shows the per-level checkout text and the hint keeps saying to check with the store", async () => {
  await mount(optionsOf(lima, null));
  await typed(input("department"), "zzzz");
  expect(document.body.textContent).toContain("Ningún departamento de la lista coincide. Revisa cómo lo escribiste.");
  await typed(input("district"), "zzzz");
  expect(document.body.textContent).toContain("Ningún distrito de la lista coincide. Revisa cómo lo escribiste.");
  expect(document.body.textContent).toContain("consulta con la tienda");
});

test("the notice is one polite status before the quotation status, empty while silent and never moves focus", async () => {
  await mount(optionsOf(lima, null));
  const [first, second] = regions();
  expect(regions()).toHaveLength(2);
  expect(first!.compareDocumentPosition(second!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(first!.querySelector("[tabindex],a,button,input")).toBeNull();
  expect(first!.contains(document.activeElement)).toBe(false);
  expect(loading()).toBe("");
  await choose(input("district"), "miraflores");
  expect(notice()).toBe("");
});

test("picking a district shows the loading text only after the request starts, inside the region that already existed", async () => {
  let release: (value: Awaited<ReturnType<typeof requestBuyerDeliveryQuotation>>) => void = () => undefined;
  requests.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await mount(optionsOf(lima, null));
  const region = regions()[1]!;
  expect(region.textContent).toBe("");
  await choose(input("district"), "miraflores");
  expect(regions()[1]).toBe(region);
  expect(region.textContent).toBe("Consultando opciones de envío…");
  await act(async () => release(ok({ rates: [] } as never)));
  expect(region.textContent).toBe("");
});

test("tabbing from the delivery methods reaches Departamento first even when it is preselected, and the notice is not focusable", async () => {
  await mount(optionsOf(lima, null));
  const focusable = [...document.querySelectorAll<HTMLElement>("input, select, button, [tabindex]")].filter(item => !item.hasAttribute("disabled") && item.tabIndex >= 0);
  const radios = focusable.filter(item => item.getAttribute("type") === "radio");
  expect(focusable[focusable.indexOf(radios.at(-1)!) + 1]).toBe(input("department"));
  expect(regions().every(region => !region.hasAttribute("tabindex"))).toBe(true);
});

test("entering Entrega a domicilio from Recojo en tienda in a single-district store inserts the preselection notice once, before the loading text", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122"] }), null), savedStore);
  await pickMethod("store");
  const order: string[] = [];
  const observer = new MutationObserver(() => {
    const [first, second] = regions();
    if (first?.textContent && !order.includes("notice")) order.push("notice");
    if (second?.textContent && !order.includes("loading")) order.push("loading");
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  await pickMethod("home");
  observer.disconnect();
  expect(order).toEqual(["notice", "loading"]);
  expect(notice()).toBe(preselectedText);
});

test("cleared messages use the padded muted block and the preselection message uses the hint look", async () => {
  await mount(optionsOf(lima, places({ departmentCodes: ["04"] })));
  expect(regions()[0]!.querySelector("p")!.className).not.toContain("bg-muted");
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  const cleared = regions()[0]!.querySelector("p")!;
  expect(cleared.className).toContain("bg-muted");
  expect(cleared.className).toContain("p-4");
});

test("hint, empty texts and notice messages render in Portuguese", async () => {
  await mount(optionsOf(lima, places({ departmentCodes: ["04"] })), checkout, "pt");
  expect(document.querySelector("legend + p")!.textContent).toBe("Digite para buscar. Só aparecem os lugares onde a loja entrega; se o seu não estiver, consulte a loja.");
  expect(notice()).toBe("Preenchemos automaticamente os campos que têm uma só opção.");
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(notice()).toBe("Envio para agência não chega a Miraflores. Preenchemos os campos que têm uma só opção; escolha seu distrito.");
  await typed(input("province"), "zzzz");
  expect(document.body.textContent).toContain("Nenhuma província da lista corresponde. Confira como você escreveu.");
});

test("a store covering all departments shows the hint and preselects nothing", async () => {
  await mount(optionsOf(places({ departmentCodes: Array.from({ length: 25 }, (_, index) => String(index + 1).padStart(2, "0")) }), null));
  expect(values()).toEqual(["", "", ""]);
  expect(notice()).toBe("");
  expect(document.querySelector("legend + p")!.textContent).toContain("Solo aparecen los lugares donde la tienda entrega");
});

test("the server render already shows the preselected levels and computes the initial location once, on the server and on the client", async () => {
  const enter = vi.mocked(enterLocationMethod);
  const tree = optionsOf(places({ districtCodes: ["150122"] }), places({ departmentCodes: ["04"] }));
  enter.mockClear();
  const html = renderToString(element(tree));
  expect(html).toContain('value="Lima"');
  expect(html).toContain('value="Miraflores"');
  expect(html).not.toContain("Completamos automáticamente");
  expect(enter).toHaveBeenCalledTimes(1);
  enter.mockClear();
  await mount(tree);
  // Hydration of the form, the quotation and its response re-render the component, none of which recomputes the initial location.
  await act(async () => undefined);
  expect(enter).toHaveBeenCalledTimes(1);
});

test("in a single-district store the server render has both status regions present and empty, and after hydration the notice text is inserted in an earlier update than the loading text", async () => {
  requests.mockImplementation(() => new Promise(() => undefined));
  const tree = element(optionsOf(places({ districtCodes: ["150122"] }), null));
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(tree);
  expect(regions()).toHaveLength(2);
  expect(regions().map(region => region.textContent)).toEqual(["", ""]);
  // Each region is a stable element, so the insertion of its text is a childList record on it; the records keep the order of the updates.
  const [noticeRegion, loadingRegion] = regions();
  const inserted: string[] = [];
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (!record.addedNodes.length) continue;
      if (record.target === noticeRegion) inserted.push("notice");
      if (record.target === loadingRegion) inserted.push("loading");
    }
  });
  observer.observe(container, { childList: true, subtree: true });
  // Outside act, so React commits the hydration, the notice and the effect's update as separate updates, like a browser.
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  const root = hydrateRoot(container, tree);
  await new Promise(resolve => setTimeout(resolve, 100));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  observer.disconnect();
  mounted.push(() => root.unmount());
  expect(inserted).toEqual(["notice", "loading"]);
  expect(calls()).toEqual([["150122", "automatic"]]);
});

test("a picked district is quoted with trigger picked, while preselected, kept-on-switch and saved districts are quoted with trigger automatic, and Reintentar tarifas repeats the trigger of the failed request", async () => {
  requests.mockResolvedValueOnce(err({ code: "REQUEST_FAILED", message: "x" }));
  await mount(optionsOf(lima, lima));
  await choose(input("district"), "miraflores");
  const retry = [...document.querySelectorAll("button")].find(button => button.textContent === "Reintentar tarifas")!;
  await act(async () => retry.click());
  await pickMethod("agency");
  expect(calls()).toEqual([["150122", "picked"], ["150122", "picked"], ["150122", "automatic"]]);
});

test("a re-quotation caused by a confirmation recovery is quoted with trigger automatic even when the district was picked", async () => {
  const options = optionsOf(lima, null);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push(() => root.unmount());
  const render = (recoveryVersion: number | object) => act(async () => root.render(<CountryPlaces country="PE"><I18nextProvider i18n={instances.es}>
    <CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001" checkout={checkout} options={options}
      recipient={{ name: "Ana", phone: "+51977909427" }} onChange={() => undefined} recoveryVersion={recoveryVersion} /></I18nextProvider></CountryPlaces>));
  await render(0);
  await choose(input("district"), "miraflores");
  await render({});
  expect(calls()).toEqual([["150122", "picked"], ["150122", "automatic"]]);
});

/** One quotation of the option the buyer picks and another one: every call creates new rate ids. */
const quoted = (suffix: string, charge: number, orderTotal: number, optionId = "00000000-0000-4000-8000-0000000000e1") => ok({ rates: [
  { id: `00000000-0000-4000-8000-0000000000${suffix}`, optionId, name: "Motorizado", zoneName: "Lima", method: "home" as const,
    price: { amount: 10, currency: "PEN" as const }, deliveryCharge: { amount: charge, currency: "PEN" as const }, deliveryPayment: "prepaid" as const, extraFee: null,
    orderTotal: { amount: orderTotal, currency: "PEN" as const } },
] } as never);

async function mountRecovering(options: CheckoutDeliveryOptions) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push(() => root.unmount());
  const onChange = vi.fn();
  const render = (recoveryVersion: number | object) => act(async () => root.render(<CountryPlaces country="PE"><I18nextProvider i18n={instances.es}>
    <CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001" checkout={checkout} options={options}
      recipient={{ name: "Ana", phone: "+51977909427" }} onChange={onChange} recoveryVersion={recoveryVersion} /></I18nextProvider></CountryPlaces>));
  await render(0);
  return { render, prepared: () => onChange.mock.calls.at(-1)![0] };
}
const writeAddress = () => typed(document.querySelector<HTMLInputElement>("#delivery-address")!, "Av. Larco 100");

test("the re-quotation of a recovery keeps the chosen home option and shows its new total", async () => {
  requests.mockResolvedValueOnce(quoted("c1", 0, 120)).mockResolvedValueOnce(quoted("c2", 10, 130));
  const { render, prepared } = await mountRecovering(optionsOf(lima, null));
  await choose(input("district"), "miraflores");
  await chooseRate("Motorizado");
  await writeAddress();
  expect(prepared()).toMatchObject({ orderTotal: { amount: 120 } });
  await render({});
  expect(ratesTrigger().textContent).toMatch(/Motorizado · S\/\s10\.00/);
  expect(prepared()).toMatchObject({ orderTotal: { amount: 130 }, delivery: { selection: { rateId: "00000000-0000-4000-8000-0000000000c2", destination: { address: "Av. Larco 100" } } } });
});

test("the re-quotation of a recovery leaves the rate empty when the chosen option is not in it", async () => {
  requests.mockResolvedValueOnce(quoted("c1", 0, 120)).mockResolvedValueOnce(quoted("c2", 10, 130, "00000000-0000-4000-8000-0000000000e2"));
  const { render, prepared } = await mountRecovering(optionsOf(lima, null));
  await choose(input("district"), "miraflores");
  await chooseRate("Motorizado");
  await writeAddress();
  await render({});
  expect(ratesTrigger().textContent).toContain("Selecciona una tarifa");
  expect(prepared()).toBeNull();
});

test("changing the district still clears the chosen home option", async () => {
  requests.mockResolvedValue(quoted("c1", 0, 120));
  const { prepared } = await mountRecovering(optionsOf(lima, null));
  await choose(input("district"), "miraflores");
  await chooseRate("Motorizado");
  await writeAddress();
  await choose(input("district"), "barranco");
  expect(ratesTrigger().textContent).toContain("Selecciona una tarifa");
  expect(prepared()).toBeNull();
});

test("the re-quotation of a recovery keeps the chosen agency and shows its new total", async () => {
  const agencyOf = (id: string, name: string) => ({ id, name, address: `${name} 229`, courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Shalom" },
    location: { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" } });
  const quotedAgencies = (suffix: string, orderTotal: number) => ok({ rates: [{ ...motorizado, id: `00000000-0000-4000-8000-0000000000${suffix}`, method: "agency",
    deliveryPayment: "prepaid", extraFee: null, orderTotal: { amount: orderTotal, currency: "PEN" },
    agencies: [agencyOf("00000000-0000-4000-8000-0000000000b1", "Miraflores Uno"), agencyOf("00000000-0000-4000-8000-0000000000b2", "Miraflores Dos")] }] } as never);
  requests.mockResolvedValueOnce(quotedAgencies("d1", 120)).mockResolvedValueOnce(quotedAgencies("d2", 130));
  const { render, prepared } = await mountRecovering(optionsOf(null, lima));
  await choose(input("district"), "miraflores");
  await act(async () => document.querySelector<HTMLElement>('[role="radio"][value="00000000-0000-4000-8000-0000000000b2"]')!.click());
  await typed(document.querySelector<HTMLInputElement>("#delivery-document")!, "73210567");
  await render({});
  expect(prepared()).toMatchObject({ orderTotal: { amount: 130 }, delivery: { selection: { rateId: "00000000-0000-4000-8000-0000000000d2", agencyId: "00000000-0000-4000-8000-0000000000b2" } } });
});

test("Pasar a Entrega a domicilio is absent from the no-agencies message when home is not offered", async () => {
  await mount(optionsOf(null, places({ districtCodes: ["150122"] })));
  expect(document.body.textContent).toContain("No hay agencias disponibles para envío a Miraflores.");
  expect(document.body.textContent).not.toContain("Pasar a Entrega a domicilio");
});

test("Pasar a Entrega a domicilio keeps a district covered by home and quotes it, as switching the method does", async () => {
  await mount(optionsOf(places({ districtCodes: ["150122"] }), places({ districtCodes: ["150122"] })));
  await pickMethod("agency");
  const switchToHome = [...document.querySelectorAll("button")].find(button => button.textContent === "Pasar a Entrega a domicilio")!;
  await act(async () => switchToHome.click());
  expect(document.querySelector<HTMLInputElement>("input[type=radio][value=home]")!.checked).toBe(true);
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(calls().at(-1)).toEqual(["150122", "automatic"]);
});

const arequipaAndCusco = places({ districtCodes: ["040126", "080101"] });
const motorizado = { id: "00000000-0000-4000-8000-0000000000a1", optionId: "00000000-0000-4000-8000-0000000000a2", name: "Motorizado", zoneName: "Canta",
  price: { amount: 10, currency: "PEN" as const }, method: "home" as const };

test("a store covering the whole department Lima lists its 10 provinces with none preselected and quotes Motorizado S/ 10.00 for Canta → Huamantanga", async () => {
  requests.mockResolvedValue(ok({ rates: [motorizado] } as never));
  await mount(optionsOf(places({ departmentCodes: ["15"] }), null));
  expect(values()).toEqual(["Lima", "", ""]);
  await open(input("province"));
  expect(optionTexts()).toHaveLength(10);
  await choose(input("province"), "canta");
  expect(notice()).toBe("");
  await choose(input("district"), "huamantanga");
  expect(calls()).toEqual([["150403", "picked"]]);
  await openRates();
  expect(optionTexts()).toHaveLength(1);
  expect(optionTexts()[0]).toContain("Motorizado");
  expect(optionTexts()[0]).toMatch(/10[.,]00/);
});

test("without a delivery, the form starts home from the customer's last delivery district and address", async () => {
  requests.mockResolvedValue(ok({ rates: [motorizado] } as never));
  await mount(optionsOf(lima, null), { ...checkout, lastDelivery: { method: "home", districtCode: "150122", address: "Av. Larco 123", recipientDocument: null } });
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(calls()).toEqual([["150122", "automatic"]]);
  await chooseRate("Motorizado");
  expect(document.querySelector<HTMLInputElement>("#delivery-address")!.value).toBe("Av. Larco 123");
});

test("without a delivery, the form starts at the agency of the customer's last agency delivery, with the recipient's document", async () => {
  const agencyOf = (id: string, name: string) => ({ id, name, address: `${name} 229`, courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Shalom" },
    location: { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" } });
  const lastAgency = agencyOf("00000000-0000-4000-8000-0000000000b2", "Miraflores Larco");
  requests.mockResolvedValue(ok({ rates: [{ ...motorizado, method: "agency", agencies: [agencyOf("00000000-0000-4000-8000-0000000000b1", "Miraflores Arequipa"), lastAgency] }] } as never));
  await mount(optionsOf(lima, lima), { ...checkout, lastDelivery: { method: "agency", districtCode: "150122", agencyId: lastAgency.id, recipientDocument: { documentType: "national_id", document: "73210567" } } });
  expect(document.querySelector<HTMLInputElement>("input[type=radio][value=agency]")!.checked).toBe(true);
  expect(values()).toEqual(["Lima", "Lima", "Miraflores"]);
  expect(document.querySelector<HTMLButtonElement>('[role="radio"][data-state="checked"]')?.value).toBe(lastAgency.id);
  expect(document.querySelector<HTMLInputElement>("#delivery-document")!.value).toBe("73210567");
});

test("a catalog order whose buyer is outside the covered place has no saved delivery, no contact control and no confirmable delivery until a covered place is picked", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push(() => root.unmount());
  await act(async () => root.render(<CountryPlaces country="PE"><I18nextProvider i18n={instances.es}><CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001"
    checkout={checkout} options={optionsOf(lima, null)} recipient={{ name: "Ana", phone: "+51977909427" }} onChange={onChange} /></I18nextProvider></CountryPlaces>));
  expect(values()).toEqual(["Lima", "Lima", ""]);
  expect(container.querySelectorAll("a")).toHaveLength(0);
  expect([...container.querySelectorAll("button")].map(button => button.textContent).join(" ")).not.toMatch(/contact|chat|whatsapp/i);
  expect(onChange.mock.calls.at(-1)).toEqual([null]);
  await choose(input("district"), "miraflores");
  expect(onChange.mock.calls.at(-1)).toEqual([null]);
});

test("the Portuguese checkout shows every cleared message that asks to pick another district and the department empty text", async () => {
  await mount(optionsOf(lima, arequipaAndCusco), checkout, "pt");
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(notice()).toBe("Envio para agência não chega a Miraflores. Escolha outro distrito.");
  await typed(input("department"), "zzzz");
  expect(document.body.textContent).toContain("Nenhum departamento da lista corresponde. Confira como você escreveu.");
});

test("the Portuguese checkout shows the district empty text", async () => {
  await mount(optionsOf(lima, null), checkout, "pt");
  await typed(input("district"), "zzzz");
  expect(document.body.textContent).toContain("Nenhum distrito da lista corresponde. Confira como você escreveu.");
});

test("the Portuguese checkout shows the complete cleared message when every level has a single choice", async () => {
  await mount(optionsOf(lima, places({ districtCodes: ["040126"] })), checkout, "pt");
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(notice()).toBe("Envio para agência não chega a Miraflores. Preenchemos os campos que têm uma só opção.");
});

test("the Spanish checkout shows the cleared message that asks to pick another district when nothing could be preselected", async () => {
  await mount(optionsOf(lima, arequipaAndCusco));
  await choose(input("district"), "miraflores");
  await pickMethod("agency");
  expect(notice()).toBe("Envío a agencia no llega a Miraflores. Elige otro distrito.");
});

test("typing Cuzco in Provincia under the whole department Lima shows the Spanish no-province text", async () => {
  await mount(optionsOf(places({ departmentCodes: ["15"] }), null));
  await typed(input("province"), "Cuzco");
  expect(document.body.textContent).toContain("Ninguna provincia de la lista coincide. Revisa cómo lo escribiste.");
});

test("the preselection-only message has the same look as the group hint and the empty notice region adds no blank gap", async () => {
  await mount(optionsOf(lima, null));
  const hint = document.querySelector("legend + p")!;
  const message = regions()[0]!.querySelector("p")!;
  const looks = (item: Element) => item.className.split(" ").filter(name => /^(text-|mb-)/.test(name) && name !== "mb-4").sort();
  expect(looks(message)).toEqual(looks(hint));
  await choose(input("district"), "miraflores");
  const empty = regions()[0]!;
  expect(empty.children).toHaveLength(0);
  expect(empty.textContent).toBe("");
  // The empty region pulls up by the fieldset gap it would otherwise add, so no blank row separates methods and fields.
  expect(empty.className).toContain("-mb-4");
});

test("a rate covered by free delivery shows its cost struck through and «Gratis» in the list and once chosen and reports no charge", async () => {
  requests.mockResolvedValue(ok({ rates: [{ ...motorizado, orderTotal: { amount: 100, currency: "PEN" }, deliveryCharge: { amount: 0, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null }] } as never));
  await mount(optionsOf(lima, null), { ...checkout, lastDelivery: { method: "home", districtCode: "150122", address: "Av. Larco 123", recipientDocument: null } });
  const struck = (element: Element) => element.querySelector("[data-slot=reduced-price] s")?.textContent?.replaceAll("\u00a0", " ");
  await openRates();
  const option = document.querySelector('[role="option"]')!;
  expect(struck(option)).toBe("S/ 10.00");
  expect(option.textContent).toContain("Gratis");
  await pickOpenRate("Motorizado");
  expect(struck(ratesTrigger())).toBe("S/ 10.00");
  expect(ratesTrigger().textContent).toContain("Gratis");
});

test("store pickup on an order with an order discount totals the products after it", async () => {
  const onChange = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  mounted.push(() => root.unmount());
  await act(async () => root.render(<CountryPlaces country="PE"><I18nextProvider i18n={instances.es}><CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001"
    checkout={{ ...checkout, itemsTotal: { amount: 50, currency: "PEN" }, discountAmount: { amount: 49, currency: "PEN" }, total: { amount: 11, currency: "PEN" } }}
    options={{ home: { offered: false }, agency: { offered: false }, store: { enabled: true, pickupPoint: { name: "Tienda", address: "Av. Lima 1", instructions: null } } }}
    recipient={{ name: "Ana", phone: "+51977909427" }} onChange={onChange} /></I18nextProvider></CountryPlaces>));
  expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ orderTotal: { amount: 1, currency: "PEN" } }));
});

const dispatching = (days: string[] | null, suffix = "d1") => ok({ rates: [{ ...motorizado, id: `00000000-0000-4000-8000-0000000000${suffix}`, deliveryPayment: "prepaid", extraFee: null,
  orderTotal: { amount: 120, currency: "PEN" }, dispatch: days ? { days, transitDays: 2 } : null }] } as never);
const dayButtons = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-labelledby="delivery-day-label"] button')];
const pressedDays = () => dayButtons().filter(button => button.getAttribute("aria-checked") === "true").map(button => button.textContent);
type DispatchProps = Readonly<{ dayRefused?: boolean; dayAsked?: boolean; recoveryVersion?: number }>;
/** Mounts the delivery step; `render` answers a new confirmation, which quotes again when `recoveryVersion` changes. */
async function mountStep(props: DispatchProps = {}, options = optionsOf(lima, null)) {
  const drafts: (CheckoutDeliveryDraft | null)[] = [];
  const onChange = (draft: CheckoutDeliveryDraft | null) => { drafts.push(draft); };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (next: DispatchProps) => act(async () => root.render(<CountryPlaces country="PE"><I18nextProvider i18n={instances.es}><CheckoutDeliveryFields orderId="00000000-0000-4000-8000-000000000001" checkout={checkout}
    options={options} recipient={{ name: "Ana", phone: "+51977909427" }} onChange={onChange} {...next} /></I18nextProvider></CountryPlaces>));
  await render(props);
  mounted.push(() => root.unmount());
  await choose(input("district"), "miraflores");
  return { render, prepared: () => drafts.at(-1) };
}
async function mountDispatch(props: DispatchProps = {}) {
  const step = await mountStep(props);
  await chooseRate("Motorizado");
  await writeAddress();
  return step;
}

test("an option with dispatch days selects the first one, says when it arrives and sends the chosen day", async () => {
  requests.mockResolvedValue(dispatching(["2026-12-29", "2026-12-31"]));
  const { prepared } = await mountDispatch();
  expect(dayButtons().map(button => button.textContent)).toEqual(["mar 29 dic", "jue 31 dic"]);
  expect(pressedDays()).toEqual(["mar 29 dic"]);
  expect(document.body.textContent).toContain("Llega en 2 días");
  expect(document.body.textContent).toContain("Llega aproximadamente el jue 31 dic");
  await act(async () => dayButtons()[1]!.click());
  expect(document.body.textContent).toContain("Llega aproximadamente el sáb 2 ene");
  expect(prepared()).toMatchObject({ delivery: { kind: "replace", dispatchDay: "2026-12-31" } });
  expect(prepared()!.dayMissing).toBeUndefined();
});

test("after a refused day none is selected, and confirming without one marks the field", async () => {
  requests.mockResolvedValue(dispatching(["2026-12-29", "2026-12-31"]));
  const { render, prepared } = await mountDispatch();
  await act(async () => dayButtons()[1]!.click());
  await render({ recoveryVersion: 1, dayRefused: true, dayAsked: true });
  expect(pressedDays()).toEqual([]);
  expect(prepared()).toMatchObject({ dayMissing: true });
  expect(prepared()!.delivery).not.toHaveProperty("dispatchDay");
  expect(document.body.textContent).toContain("Elige un día de despacho.");
  // A later answer about something else does not select one either.
  await render({ recoveryVersion: 2 });
  expect(pressedDays()).toEqual([]);
  expect(prepared()).toMatchObject({ dayMissing: true });
  await act(async () => dayButtons()[1]!.click());
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: "2026-12-31" } });
  expect(document.body.textContent).not.toContain("Elige un día de despacho.");
});

const tuesday = "2026-12-29", thursday = "2026-12-31", friday = "2027-01-01";
const expectNoDay = (prepared: CheckoutDeliveryDraft | null | undefined) => {
  expect(pressedDays()).toEqual([]);
  expect(prepared).toMatchObject({ dayMissing: true });
  expect(prepared!.delivery).not.toHaveProperty("dispatchDay");
};

test("a clicked day that a new quotation no longer offers is not replaced by another", async () => {
  requests.mockResolvedValueOnce(dispatching([tuesday, thursday])).mockResolvedValue(dispatching([tuesday, friday], "d2"));
  const { render, prepared } = await mountDispatch();
  await act(async () => dayButtons()[1]!.click());
  await render({ recoveryVersion: 1 });
  expectNoDay(prepared());
});

test("a clicked day that a new quotation still offers stays", async () => {
  requests.mockResolvedValueOnce(dispatching([tuesday, thursday])).mockResolvedValue(dispatching([thursday, friday], "d2"));
  const { render, prepared } = await mountDispatch();
  await act(async () => dayButtons()[1]!.click());
  await render({ recoveryVersion: 1 });
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: thursday } });
});

const agencyOf = (id: string, name: string) => ({ id: `00000000-0000-4000-8000-0000000000${id}`, name, address: `${name} 229`,
  courier: { id: "00000000-0000-4000-8000-0000000000c1", name: "Shalom" }, location: { country: "PE", districtCode: "150122", district: "Miraflores", province: "Lima", department: "Lima" } });
/** One agency option per entry, each with its own days. */
const agencyQuotation = (...rates: readonly Readonly<{ suffix: string; agencies: readonly ReturnType<typeof agencyOf>[]; days: readonly string[]; level?: string }>[]) =>
  ok({ rates: rates.map(({ suffix, agencies, days, level = "district" }) => ({ ...motorizado, id: `00000000-0000-4000-8000-0000000000${suffix}`, method: "agency", deliveryPayment: "prepaid",
    extraFee: null, orderTotal: { amount: 120, currency: "PEN" }, level, agencies, dispatch: { days, transitDays: 2 } })) } as never);
const uno = agencyOf("b1", "Miraflores Uno"), dos = agencyOf("b2", "Miraflores Dos");
const pickAgency = (id: string) => act(async () => { document.querySelector<HTMLElement>(`[role="radio"][value="${id}"]`)!.click(); });
async function mountAgency() {
  const step = await mountStep({}, optionsOf(null, lima));
  await typed(document.querySelector<HTMLInputElement>("#delivery-document")!, "73210567");
  return step;
}

test("the preselected day of an agency chosen without a click is not replaced by another", async () => {
  requests.mockResolvedValueOnce(agencyQuotation({ suffix: "d1", agencies: [uno], days: [tuesday, thursday] }))
    .mockResolvedValue(agencyQuotation({ suffix: "d2", agencies: [uno], days: [thursday] }));
  const { render, prepared } = await mountAgency();
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: tuesday } });
  await render({ recoveryVersion: 1 });
  expectNoDay(prepared());
});

test.each([["province", "Estas son las de la provincia de Lima."], ["department", "Estas son las del departamento de Lima."]])(
  "the notice of the agencies of the %s names the places in normal case", async (level, others) => {
    requests.mockResolvedValue(agencyQuotation({ suffix: "d1", agencies: [uno, dos], days: [], level }));
    await mountAgency();
    expect(document.body.textContent).toContain(`No hay agencias en Miraflores. ${others}`);
  });

test("another agency keeps the day it ships and otherwise takes its first day", async () => {
  requests.mockResolvedValueOnce(agencyQuotation({ suffix: "d1", agencies: [uno], days: [tuesday, thursday] }, { suffix: "d2", agencies: [dos], days: [friday] }))
    .mockResolvedValue(agencyQuotation({ suffix: "d3", agencies: [uno], days: [friday] }, { suffix: "d4", agencies: [dos], days: [tuesday] }));
  const { render, prepared } = await mountAgency();
  await pickAgency(uno.id);
  await act(async () => dayButtons()[1]!.click());
  await pickAgency(dos.id);
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: friday } });
  await pickAgency(uno.id);
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: tuesday } });
  await render({ recoveryVersion: 1 });
  expectNoDay(prepared());
});

const express = { ...motorizado, id: "00000000-0000-4000-8000-0000000000f1", optionId: "00000000-0000-4000-8000-0000000000f2", name: "Express" };
const twoOptions = (suffix: string, days: readonly string[], expressDays: readonly string[]) => ok({ rates: [
  { ...motorizado, id: `00000000-0000-4000-8000-0000000000${suffix}`, deliveryPayment: "prepaid", extraFee: null, orderTotal: { amount: 120, currency: "PEN" }, dispatch: { days, transitDays: 2 } },
  { ...express, id: `00000000-0000-4000-8000-000000000${suffix}f`, deliveryPayment: "prepaid", extraFee: null, orderTotal: { amount: 130, currency: "PEN" }, dispatch: { days: expressDays, transitDays: 1 } },
] } as never);

test("another option keeps the day it ships, until a new quotation withdraws it", async () => {
  requests.mockResolvedValueOnce(twoOptions("d1", [tuesday, thursday], [friday, thursday])).mockResolvedValue(twoOptions("d2", [tuesday], [friday]));
  const { render, prepared } = await mountDispatch();
  await act(async () => dayButtons()[1]!.click());
  await chooseRate("Express");
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: thursday } });
  await render({ recoveryVersion: 1 });
  expectNoDay(prepared());
});

test("another option that does not ship the day takes its first day", async () => {
  requests.mockResolvedValue(twoOptions("d1", [tuesday, thursday], [friday]));
  const { prepared } = await mountDispatch();
  await act(async () => dayButtons()[1]!.click());
  await chooseRate("Express");
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: friday } });
});

test("changing the method and coming back selects the first day again", async () => {
  requests.mockResolvedValue(dispatching([tuesday, thursday]));
  const { prepared } = await mountStep({}, optionsOf(lima, lima));
  await chooseRate("Motorizado");
  await writeAddress();
  await act(async () => dayButtons()[1]!.click());
  await pickMethod("agency");
  await pickMethod("home");
  await chooseRate("Motorizado");
  expect(prepared()).toMatchObject({ delivery: { dispatchDay: tuesday } });
});

test("an option without dispatch days asks for no day", async () => {
  requests.mockResolvedValue(dispatching(null));
  const { prepared } = await mountDispatch();
  expect(document.body.textContent).not.toContain("Día de despacho");
  expect(document.body.textContent).not.toContain("Llega");
  expect(prepared()!.delivery).not.toHaveProperty("dispatchDay");
});
