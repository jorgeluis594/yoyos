// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { AgencyList } from "@core/app/components/agency-list";
import { DispatchDayField, formatDispatchDay } from "@core/app/components/dispatch-day-field";
import type { DispatchDate } from "@shared/dispatch-date";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources, interpolation: { escapeValue: false } });

const mounted: (() => void)[] = [];
afterEach(() => { mounted.splice(0).forEach(unmount => unmount()); document.body.innerHTML = ""; });

async function render(element: ReactNode) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  await act(async () => root.render(<I18nextProvider i18n={i18n}>{element}</I18nextProvider>));
  mounted.push(() => act(() => root.unmount()));
  return container;
}

const day = (value: string) => value as DispatchDate;
const days = [day("2026-12-29"), day("2026-12-31")];
const buttons = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>("[data-slot=toggle-group-item]")];
const click = (element: HTMLElement) => act(async () => element.click());

function Days(props: Readonly<{ initial: DispatchDate | null; savedDay?: DispatchDate; allowNone?: boolean; transitDays?: 2 | null }>) {
  const [value, setValue] = useState(props.initial);
  return <DispatchDayField id="day" days={days} savedDay={props.savedDay} transitDays={props.transitDays === undefined ? 2 : props.transitDays}
    value={value} onChange={setValue} allowNone={props.allowNone} />;
}

test("a dispatch day reads as weekday, day and month", () => {
  expect(formatDispatchDay(day("2026-12-31"), "es")).toBe("jue 31 dic");
  expect(formatDispatchDay(day("2027-01-02"), "es")).toBe("sáb 2 ene");
});

test("the buyer picks one of the offered days and reads when it arrives", async () => {
  const container = await render(<Days initial={null} />);
  expect(buttons(container).map(button => button.textContent)).toEqual(["mar 29 dic", "jue 31 dic"]);
  expect(buttons(container).every(button => button.getAttribute("aria-checked") === "false")).toBe(true);
  expect(container.textContent).not.toContain("Llega aproximadamente");
  await click(buttons(container)[1]);
  expect(buttons(container)[1].getAttribute("aria-checked")).toBe("true");
  expect(container.textContent).toContain("Llega aproximadamente el sáb 2 ene");
  // Pressing the chosen day again does not clear it.
  await click(buttons(container)[1]);
  expect(buttons(container)[1].getAttribute("aria-checked")).toBe("true");
});

test("the seller keeps the saved day among the buttons and can leave no day", async () => {
  const container = await render(<Days initial={day("2026-12-20")} savedDay={day("2026-12-20")} allowNone transitDays={null} />);
  expect(buttons(container).map(button => button.textContent)).toEqual(["dom 20 dic", "mar 29 dic", "jue 31 dic", "Sin día"]);
  expect(container.textContent).not.toContain("Llega aproximadamente");
  await click(buttons(container)[3]);
  expect(buttons(container)[3].getAttribute("aria-checked")).toBe("true");
  await click(buttons(container)[0]);
  expect(buttons(container)[0].getAttribute("aria-checked")).toBe("true");
});

const agency = (index: number, district = "Surquillo") => ({ id: `agency-${index}`, name: `Shalom ${index}`, address: `Av. Siempre ${index}`,
  location: { district, province: "Lima" } });
const buyerDistrict = { district: "San Isidro", province: "Lima", department: "Lima" };

function Agencies({ count, level }: Readonly<{ count: number; level?: "district" | "province" }>) {
  const [value, setValue] = useState("");
  const agencies = Array.from({ length: count }, (_, index) => agency(index + 1, index === 4 ? "Barranco" : "Surquillo"));
  return <><AgencyList id="agency" agencies={agencies} value={value} onChange={setValue} level={level} buyerDistrict={buyerDistrict} />
    <output>{value}</output></>;
}

const radios = (container: HTMLElement) => [...container.querySelectorAll<HTMLButtonElement>("[role=radio]")];
async function search(container: HTMLElement, text: string) {
  const input = container.querySelector<HTMLInputElement>("input[type=search]")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("an agency chosen in the list stays chosen while the search hides it", async () => {
  const container = await render(<Agencies count={9} level="province" />);
  expect(container.textContent).toContain("No hay agencias en San Isidro. Estas son las de la provincia de Lima.");
  expect(container.querySelector("input[type=search]")!.getAttribute("placeholder")).toBe("Buscar entre 9 agencias");
  await click(radios(container)[1]);
  await search(container, "barranco");
  expect(radios(container)).toHaveLength(1);
  expect(container.querySelector("output")!.textContent).toBe("agency-2");
  await search(container, "nada");
  expect(container.textContent).toContain("Ninguna agencia coincide. Prueba con otro nombre o distrito.");
  await search(container, "");
  expect(radios(container)[1].getAttribute("aria-checked")).toBe("true");
});

test("a short list of the district has no search and no notice", async () => {
  const container = await render(<Agencies count={8} />);
  expect(container.querySelector("input[type=search]")).toBeNull();
  expect(container.textContent).not.toContain("No hay agencias");
  expect(radios(container)).toHaveLength(8);
});
