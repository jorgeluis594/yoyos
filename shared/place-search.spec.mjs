import { expect, test } from "vitest";
import { locationsFor } from "@shared/countries/locations";
import { searchPlaces } from "@shared/place-search";

const peruPlaces = locationsFor("PE");
const { getDepartment, getDistricts, getProvince, getProvinces, departments } = peruPlaces;

const codes = (query) => searchPlaces(peruPlaces, query, 6).map(area => area.code);
const provinceName = (province) => province.code === "1501" ? "Lima" : province.name;

test("every place of the catalog appears among six results by its name and the place it belongs to", () => {
  const provinces = departments.flatMap(department => getProvinces(department.code));
  const searches = [
    ...departments.map(({ code, name }) => [code, name]),
    ...provinces.map(province => [province.code, `${provinceName(province)} ${getDepartment(province.departmentCode).name}`]),
    ...provinces.flatMap(province => getDistricts(province.code))
      .map(district => [district.code, `${district.name} ${provinceName(getProvince(district.provinceCode))}`]),
  ];
  expect(searches.filter(([code, query]) => !codes(query).includes(code))).toEqual([]);
});

test("a place whose name is exactly the query comes before those that only contain it", () => {
  expect(codes("Ate")).toContain("150103");
  expect(codes("Huacho")[0]).toBe("150801");
  expect(codes("Ica")).toContain("110101");
});

test("the province or department tells apart places with the same name", () => {
  expect(codes("santa rosa lima")[0]).toBe("150139");
  expect(codes("San Miguel, Lima")[0]).toBe("150136");
});

test("the search ignores case, accents and punctuation and still matches inside a name", () => {
  expect(codes("  JUNIN ")).toEqual(codes("Junín"));
  expect(codes("san-miguel (lima)")).toEqual(codes("san miguel lima"));
  expect(codes("raflor")).toContain("150122");
  expect(codes("m")).toEqual([]);
  expect(codes("xq")).toEqual([]);
});
