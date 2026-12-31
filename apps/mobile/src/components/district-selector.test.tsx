import { peruPlaces } from "@shared/countries/peru/places";
import { useState } from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { DistrictSelector } from "@mobile/components/district-selector";
import { zoneEntries } from "@mobile/components/zone-entries";
import { type DistrictCode } from "@shared/locations";
import i18n from "@mobile/i18n";

let mockCountry = "PE";
jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "company", country: mockCountry } } }) }));
// «CL» stands for a test-only country with two levels.
jest.mock("@shared/countries/locations", () => {
  const actual = jest.requireActual<typeof import("@shared/countries/locations")>("@shared/countries/locations");
  const { twoLevelPlaces } = jest.requireActual<typeof import("@shared/two-level-places.fixture")>("@shared/two-level-places.fixture");
  return { locationsFor: (country: string) => country === "CL" ? twoLevelPlaces : actual.locationsFor(country) };
});
afterEach(() => { mockCountry = "PE"; });
const { getDistrict } = peruPlaces;

const lima = getDistrict("150122")!;

function Selection({ initial = lima.code, changes }: Readonly<{ initial?: DistrictCode | null; changes?: (DistrictCode | null)[] }>) {
  const [value, setValue] = useState<DistrictCode | null>(initial);
  return <DistrictSelector value={value} onChange={next => { changes?.push(next); setValue(next); }} />;
}
type Screen = ReturnType<typeof render>;
const field = (screen: Screen, level: "department" | "province" | "district") => screen.getByTestId(`delivery-${level}`);
const pick = (screen: Screen, level: Parameters<typeof field>[1], name: string) => {
  fireEvent(field(screen, level), "focus");
  fireEvent.press(screen.getByRole("menuitem", { name }));
};

test("typing in the district field filters the same list and choosing closes it", () => {
  const changes: (DistrictCode | null)[] = [];
  const screen = render(<Selection initial={null} changes={changes} />);
  pick(screen, "department", "Lima");
  pick(screen, "province", "Lima");
  fireEvent(field(screen, "district"), "focus");
  expect(screen.getAllByRole("menuitem")).toHaveLength(43);
  expect(field(screen, "district").props["aria-expanded"]).toBe(true);
  fireEvent.changeText(field(screen, "district"), "míRA");
  expect(screen.getAllByRole("menuitem")).toHaveLength(2);
  expect(screen.getByRole("menuitem", { name: "San Juan de Miraflores" })).toBeTruthy();
  fireEvent.changeText(field(screen, "district"), "150122");
  expect(screen.getByText("No hay distritos con esa búsqueda.")).toBeTruthy();
  fireEvent.changeText(field(screen, "district"), "mira");
  fireEvent.press(screen.getByRole("menuitem", { name: "Miraflores" }));
  expect(screen.queryByRole("menuitem")).toBeNull();
  expect(field(screen, "district").props.value).toBe("Miraflores");
  expect(changes.at(-1)).toBe("150122");
});

test("no option, summary or zone entry shows the district code", () => {
  const screen = render(<Selection />);
  fireEvent(field(screen, "district"), "focus");
  expect(screen.queryByText(/\d{6}/)).toBeNull();
  expect(screen.getByRole("menuitem", { name: "Miraflores" }).props.accessibilityState.selected).toBe(true);
  expect(zoneEntries({ departmentCodes: [], provinceCodes: [], districtCodes: ["150122"] }, i18n.t, peruPlaces)).toBe("Miraflores");
});

test("the summary announces the chosen district, province and department", () => {
  const screen = render(<Selection />);
  expect(screen.getByText("Miraflores · Lima · Lima").props.accessibilityLiveRegion).toBe("polite");
});

test("changing the department clears province and district and reports no district", () => {
  const changes: (DistrictCode | null)[] = [];
  const screen = render(<Selection changes={changes} />);
  pick(screen, "department", "Lima");
  expect(changes).toEqual([]);
  pick(screen, "department", "Arequipa");
  expect(changes).toEqual([null]);
  expect(field(screen, "province").props.value).toBe("");
  expect(field(screen, "district").props.value).toBe("");
  expect(field(screen, "district").props.accessibilityState.disabled).toBe(true);
  expect(screen.queryByText("Miraflores · Lima · Lima")).toBeNull();
});

test("emptying a field clears its value and the levels below", () => {
  const changes: (DistrictCode | null)[] = [];
  const screen = render(<Selection changes={changes} />);
  fireEvent(field(screen, "province"), "focus");
  fireEvent.changeText(field(screen, "province"), "");
  expect(changes).toEqual([null]);
  expect(field(screen, "department").props.value).toBe("Lima");
  expect(field(screen, "province").props.value).toBe("");
  expect(field(screen, "district").props.value).toBe("");
});

test("a disabled selector keeps the chosen district and opens no list", () => {
  const change = jest.fn();
  const screen = render(<DistrictSelector value={lima.code} onChange={change} disabled />);
  for (const level of ["department", "province", "district"] as const) {
    expect(field(screen, level).props.accessibilityState.disabled).toBe(true);
    expect(field(screen, level).props.editable).toBe(false);
    fireEvent(field(screen, level), "focus");
    fireEvent(field(screen, level), "pressIn");
  }
  expect(field(screen, "district").props.value).toBe("Miraflores");
  expect(screen.queryByRole("menuitem")).toBeNull();
  expect(change).not.toHaveBeenCalled();
});

test("a two-level country shows two selectors and reports the chosen province", () => {
  mockCountry = "CL";
  const changes: (DistrictCode | null)[] = [];
  const screen = render(<Selection initial={null} changes={changes} />);
  pick(screen, "department", "Metropolitana");
  pick(screen, "province", "Santiago");
  expect(screen.queryByTestId("delivery-district")).toBeNull();
  expect(changes.at(-1)).toBe("130101");
});

test("a country without a catalog shows no place selector", () => {
  mockCountry = "US";
  expect(render(<Selection initial={null} />).toJSON()).toBeNull();
});
