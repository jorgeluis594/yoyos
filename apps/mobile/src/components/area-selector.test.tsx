import { useState } from "react";
import { fireEvent, render } from "@testing-library/react-native";
import { AreaSelector } from "@mobile/components/area-selector";
import { type AreaSelection, type DepartmentCode, type DistrictCode, type ProvinceCode } from "@shared/locations";
import "@mobile/i18n";
import "@mobile/features/delivery-settings/presentation/translations";

jest.mock("@mobile/features/users/presentation/access-provider", () => ({ useAccess: () => ({ state: { status: "ready", company: { id: "company", country: "PE" } } }) }));

function Harness({ initial, changes }: Readonly<{ initial: AreaSelection; changes: AreaSelection[] }>) {
  const [value, setValue] = useState(initial);
  return <AreaSelector value={value} onChange={next => { changes.push(next); setValue(next); }} />;
}
const selection = (departments: string[], provinces: string[], districts: string[]): AreaSelection =>
  ({ departmentCodes: departments as DepartmentCode[], provinceCodes: provinces as ProvinceCode[], districtCodes: districts as DistrictCode[] });

test("adding a department in the area selector absorbs its provinces and districts", () => {
  const changes: AreaSelection[] = [];
  const screen = render(<Harness initial={selection([], ["0801"], ["080901"])} changes={changes} />);
  fireEvent.changeText(screen.getByPlaceholderText("Buscar departamento, provincia o distrito"), "cusco");
  fireEvent.press(screen.getByText("Cusco · departamento"));
  expect(changes).toEqual([selection(["08"], [], [])]);
  expect(screen.getByLabelText("Quitar Cusco · departamento")).toBeTruthy();
});

test("removing a chip removes only that place", () => {
  const changes: AreaSelection[] = [];
  const screen = render(<Harness initial={selection(["08"], [], ["150122"])} changes={changes} />);
  fireEvent.press(screen.getByLabelText("Quitar Cusco · departamento"));
  expect(changes).toEqual([selection([], [], ["150122"])]);
  expect(screen.getByLabelText("Quitar Miraflores · distrito, Lima")).toBeTruthy();
});
