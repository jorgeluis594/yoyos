// @vitest-environment jsdom
import { CountryPlaces } from "@core/app/components/places";
import { createInstance } from "i18next";
import { I18nextProvider, initReactI18next } from "react-i18next";
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import resources from "@core/app/locales";
import { AreaSelector } from "@core/app/components/area-selector";
import type { AreaSelection, DepartmentCode, DistrictCode, ProvinceCode } from "@shared/locations";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const i18n = createInstance();
await i18n.use(initReactI18next).init({ lng: "es", resources });

const selection = (departments: string[], provinces: string[], districts: string[]): AreaSelection =>
  ({ departmentCodes: departments as DepartmentCode[], provinceCodes: provinces as ProvinceCode[], districtCodes: districts as DistrictCode[] });
const mounted: (() => void)[] = [];
afterEach(() => { mounted.splice(0).forEach(unmount => unmount()); document.body.innerHTML = ""; });

async function mount(initial: AreaSelection, changes: AreaSelection[]) {
  function Harness() {
    const [value, setValue] = useState(initial);
    return <CountryPlaces country="PE"><I18nextProvider i18n={i18n}><AreaSelector value={value} onChange={next => { changes.push(next); setValue(next); }} /></I18nextProvider></CountryPlaces>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Harness />));
  mounted.push(() => root.unmount());
}
const chips = () => [...document.querySelectorAll("li button")].map(chip => chip.textContent);
const chip = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="Quitar ${name}"]`)!;

test("adding a department in the area selector absorbs its provinces and districts", async () => {
  const changes: AreaSelection[] = [];
  await mount(selection([], ["0801"], ["080901"]), changes);
  const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "cusco");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "cusco" }));
  });
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(item => item.textContent === "Cusco · departamento")!;
  await act(async () => option.click());
  expect(changes).toEqual([selection(["08"], [], [])]);
  expect(chips()).toEqual(["Cusco · departamento"]);
});

test("removing a chip removes only that place", async () => {
  const changes: AreaSelection[] = [];
  await mount(selection(["08"], [], ["150122"]), changes);
  await act(async () => chip("Cusco · departamento").click());
  expect(changes).toEqual([selection([], [], ["150122"])]);
  expect(chips()).toEqual(["Miraflores · distrito, Lima"]);
});
