import { expect, test } from "vitest";
import { areaIncludes, isCompleteLocation, matchesPlaceName } from "@shared/locations";
import { locationsFor } from "@shared/countries/locations";
import { peruPlaces } from "@shared/countries/peru/places";
import { twoLevelPlaces } from "@shared/two-level-places.fixture";
import { areaSelectionSchema, deliveryDistrictSchema } from "@shared/contracts/location";
import { searchPlaces } from "@shared/place-search";
import { countries } from "@shared/country";

const { departments, getProvinces, getDistricts, getDistrict, parseDistrictCode, parseAreaSelection, areaDistricts, areaEntries, selectArea,
  canonicalArea, codesWithinDepartments, departmentOfDistrict, offeredDepartments, offeredProvinces, offeredDistricts,
  keepCoveredPlace, isNewUpperPlace, settleLocation, provinceLabel, deliveryDistrict } = peruPlaces;

test("official catalog preserves every geographic level, unique district and parent relationship", () => {
  const provinces = departments.flatMap(department => getProvinces(department.code));
  const districts = provinces.flatMap(province => getDistricts(province.code));
  expect(departments).toHaveLength(25);
  expect(provinces).toHaveLength(196);
  expect(districts).toHaveLength(1892);
  expect(new Set(districts.map(district => district.code)).size).toBe(1892);
  for (const district of districts) {
    expect(district.code).toMatch(/^\d{6}$/);
    expect(district.provinceCode).toBe(district.code.slice(0, 4));
    expect(district.departmentCode).toBe(district.code.slice(0, 2));
    expect(district.name).not.toMatch(/\d|\//);
  }
});

test("district lookup distinguishes identical names across provinces and keeps leading zeroes", () => {
  expect(getDistrict("150122")).toEqual({ code: "150122", name: "MIRAFLORES", provinceCode: "1501", departmentCode: "15" });
  expect(getDistrict("040110")).toEqual({ code: "040110", name: "MIRAFLORES", provinceCode: "0401", departmentCode: "04" });
  expect(getDistrict("010101")?.name).toBe("CHACHAPOYAS");
});

test("unknown codes, numeric codes and department or province codes are not valid districts", () => {
  expect(parseDistrictCode("150122")).toEqual({ success: true, data: "150122" });
  for (const value of [null, undefined, 150122, "", "999999", "150100", "150000", "15", "1501", " 150122", "Miraflores"]) {
    expect(parseDistrictCode(value)).toMatchObject({ success: false, error: { code: "INVALID_DISTRICT" } });
  }
});

const sel = (departmentCodes = [], provinceCodes = [], districtCodes = []) => ({ departmentCodes, provinceCodes, districtCodes });

test("parseAreaSelection accepts departments, provinces and loose districts together", () => {
  const value = sel(["04"], ["1501"], ["080101"]);
  expect(parseAreaSelection(value)).toEqual({ success: true, data: value });
});

test("parseAreaSelection rejects an empty selection", () => {
  expect(parseAreaSelection(sel())).toMatchObject({ success: false, error: { field: "districtCodes", reason: "empty" } });
});

test("parseAreaSelection rejects unknown and duplicate department and province codes", () => {
  expect(parseAreaSelection(sel(["99"]))).toMatchObject({ error: { field: "departmentCodes", reason: "unknown" } });
  expect(parseAreaSelection(sel(["04", "04"]))).toMatchObject({ error: { field: "departmentCodes", reason: "duplicate" } });
  expect(parseAreaSelection(sel([], ["9999"]))).toMatchObject({ error: { field: "provinceCodes", reason: "unknown" } });
  expect(parseAreaSelection(sel([], ["1501", "1501"]))).toMatchObject({ error: { field: "provinceCodes", reason: "duplicate" } });
});

test("parseAreaSelection rejects a province inside a complete department and a district inside a complete province", () => {
  expect(parseAreaSelection(sel(["04"], ["0401"]))).toMatchObject({ error: { field: "provinceCodes", reason: "covered" } });
  expect(parseAreaSelection(sel([], ["0401"], ["040103"]))).toMatchObject({ error: { field: "districtCodes", reason: "covered" } });
  expect(parseAreaSelection(sel(["04"], [], ["040103"]))).toMatchObject({ error: { field: "districtCodes", reason: "covered" } });
});

test("areaDistricts counts 225 districts for Arequipa and Cusco complete", () => {
  expect(areaDistricts(sel(["04"]))).toHaveLength(109);
  expect(areaDistricts(sel(["08"]))).toHaveLength(116);
  expect(areaDistricts(sel(["04", "08"]))).toHaveLength(225);
});

test("areaIncludes covers Cayma through its department and Miraflores through its province, not Huaral", () => {
  expect(areaIncludes(sel(["04"]), getDistrict("040103"))).toBe(true);
  expect(areaIncludes(sel([], ["1501"]), getDistrict("150122"))).toBe(true);
  expect(areaIncludes(sel([], ["1501"]), getDistrict("150601"))).toBe(false);
  expect(areaIncludes(sel(["04"]), getDistrict("150122"))).toBe(false);
});

test("selectArea absorbs loose Cayma when Arequipa is marked and does not restore it when unmarked", () => {
  const marked = selectArea(sel([], [], ["040103", "150122"]), { kind: "department", code: "04" }, true);
  expect(marked).toEqual(sel(["04"], [], ["150122"]));
  expect(selectArea(marked, { kind: "department", code: "04" }, false)).toEqual(sel([], [], ["150122"]));
  expect(selectArea(sel(["04"]), { kind: "province", code: "0401" }, true)).toEqual(sel(["04"]));
});

test("areaEntries orders departments, then provinces, then districts by name", () => {
  const entries = areaEntries(sel(["08", "04"], ["1501"], ["150131", "150122"]));
  expect(entries.map(entry => entry.name)).toEqual(["AREQUIPA", "CUSCO", "LIMA METROPOLITANA", "MIRAFLORES", "SAN ISIDRO"]);
});

test("parseDistrictCode still rejects province and department codes", () => {
  expect(parseDistrictCode("1501")).toMatchObject({ success: false });
  expect(parseDistrictCode("04")).toMatchObject({ success: false });
});

const loose = (departmentCodes = [], provinceCodes = [], districtCodes = []) => ({ departmentCodes, provinceCodes, districtCodes });

test("canonical area absorbs provinces and districts inside a whole department, removes duplicates and ignores unknown codes", () => {
  expect(canonicalArea(loose(["04", "04", "99"], ["0401", "1501", "1501", "9999"], ["040103", "150122", "150105", "999999", "150122"])))
    .toEqual(sel(["04"], ["1501"], []));
  expect(canonicalArea(loose([], ["0401"], ["040103", "080101"]))).toEqual(sel([], ["0401"], ["080101"]));
  expect(canonicalArea(loose(new Set(["15"]), new Set(), new Set()))).toEqual(sel(["15"]));
});

test("codes within departments keep whole departments, provinces and loose districts of those departments and drop the rest", () => {
  const result = codesWithinDepartments(loose(["04", "08"], ["0401", "2101"], ["080101", "150122", "999999"]), new Set(["04", "21"]));
  expect([...result.departmentCodes]).toEqual(["04"]);
  expect([...result.provinceCodes]).toEqual(["0401", "2101"]);
  expect([...result.districtCodes]).toEqual([]);
  const districts = codesWithinDepartments(loose([], [], ["080101", "040101"]), new Set(["04"]));
  expect([...districts.districtCodes]).toEqual(["040101"]);
});

test("department of a district comes from the catalog and is null for an unknown code", () => {
  expect(departmentOfDistrict("040110")).toBe("04");
  expect(departmentOfDistrict("150122")).toBe("15");
  expect(departmentOfDistrict("999999")).toBeNull();
  expect(departmentOfDistrict("1501")).toBeNull();
});

test("offered lists show only covered departments, provinces and districts, and a whole department lists all its provinces", () => {
  const area = canonicalArea(loose(["04"], [], ["150122", "150105", "080101"]));
  expect(offeredDepartments(area).map(value => value.code)).toEqual(["04", "08", "15"]);
  expect(offeredProvinces(area, "04")).toEqual(getProvinces("04"));
  expect(offeredProvinces(area, "15").map(value => value.code)).toEqual(["1501"]);
  expect(offeredProvinces(area, "21")).toEqual([]);
  expect(offeredDistricts(area, "0401")).toEqual(getDistricts("0401"));
  expect(offeredDistricts(area, "1501").map(value => value.code)).toEqual(["150105", "150122"]);
  const province = canonicalArea(loose([], ["1501"], []));
  expect(offeredDistricts(province, "1501")).toEqual(getDistricts("1501"));
  expect(offeredDistricts(province, "1502")).toEqual([]);
});

test("keeping a covered place walks up from district to province to department and returns null when none is covered", () => {
  const area = canonicalArea(loose([], [], ["150122", "150105"]));
  expect(keepCoveredPlace(area, { kind: "district", code: "150122" })).toEqual({ kind: "district", code: "150122" });
  expect(keepCoveredPlace(area, { kind: "district", code: "150101" })).toEqual({ kind: "province", code: "1501" });
  expect(keepCoveredPlace(area, { kind: "district", code: "150701" })).toEqual({ kind: "department", code: "15" });
  expect(keepCoveredPlace(area, { kind: "district", code: "040101" })).toBeNull();
  expect(keepCoveredPlace(area, { kind: "province", code: "1502" })).toEqual({ kind: "department", code: "15" });
  expect(keepCoveredPlace(area, { kind: "department", code: "04" })).toBeNull();
  const whole = canonicalArea(loose(["04"]));
  expect(keepCoveredPlace(whole, { kind: "district", code: "040103" })).toEqual({ kind: "district", code: "040103" });
  expect(isCompleteLocation({ kind: "district", code: "040103" })).toBe(true);
  expect(isCompleteLocation({ kind: "province", code: "0401" })).toBe(false);
});

test("settling a location fills every level with a single offered choice and stops at the first level with several", () => {
  expect(settleLocation(canonicalArea(loose([], [], ["150122"])), null))
    .toEqual({ location: { kind: "district", code: "150122" }, filled: "complete" });
  expect(settleLocation(canonicalArea(loose(["15"])), null))
    .toEqual({ location: { kind: "department", code: "15" }, filled: "partial" });
  expect(settleLocation(canonicalArea(loose(["04", "08"])), null)).toEqual({ location: null, filled: "none" });
  expect(settleLocation(canonicalArea(loose([], [], ["150122", "080101"])), null)).toEqual({ location: null, filled: "none" });
});

test("settling keeps the levels already chosen and fills only below them", () => {
  const area = canonicalArea(loose([], ["1501"], ["080101"]));
  expect(settleLocation(area, { kind: "department", code: "08" }))
    .toEqual({ location: { kind: "district", code: "080101" }, filled: "complete" });
  expect(settleLocation(area, { kind: "department", code: "15" }))
    .toEqual({ location: { kind: "province", code: "1501" }, filled: "partial" });
  expect(settleLocation(area, { kind: "district", code: "080101" })).toEqual({ location: { kind: "district", code: "080101" }, filled: "none" });
});

test("area selection contract accepts selections by the shape of their codes and rejects empty, malformed and oversized ones", () => {
  const value = sel(["04"], ["1501"], ["080101"]);
  expect(areaSelectionSchema.parse(value)).toEqual(value);
  const fails = input => areaSelectionSchema.safeParse(input).success === false;
  expect(fails(sel())).toBe(true);
  expect(fails(sel(["1501"]))).toBe(true);
  expect(fails(sel([], [], ["1501"]))).toBe(true);
  // Whether the codes exist and do not overlap depends on the country: the domain checks it with its places.
  expect(parseAreaSelection(sel(["99"])).success).toBe(false);
  expect(fails(sel(Array.from({ length: 101 }, (_, index) => String(index + 1).padStart(2, "0"))))).toBe(true);
  expect(fails({ ...value, extra: 1 })).toBe(true);
});

test("a new department or province value is a new upper place, while a clear, the same value or a district is not", () => {
  const miraflores = { kind: "district", code: "150122" };
  expect(isNewUpperPlace(miraflores, { kind: "department", code: "04" }, "department")).toBe(true);
  expect(isNewUpperPlace(miraflores, { kind: "department", code: "15" }, "department")).toBe(false);
  expect(isNewUpperPlace(null, { kind: "province", code: "1501" }, "province")).toBe(true);
  expect(isNewUpperPlace({ kind: "department", code: "15" }, { kind: "department", code: "15" }, "province")).toBe(false);
  expect(isNewUpperPlace(miraflores, { kind: "department", code: "15" }, "province")).toBe(false);
  expect(isNewUpperPlace(miraflores, { kind: "district", code: "150101" }, "district")).toBe(false);
});

test("Peru has a catalog, and a country without one has no places at all", () => {
  expect(countries.filter(country => locationsFor(country))).toEqual(["PE"]);
  expect(locationsFor("PE")).toBe(peruPlaces);
  expect({ country: peruPlaces.country, currency: peruPlaces.currency, usesDistricts: peruPlaces.usesDistricts })
    .toEqual({ country: "PE", currency: "PEN", usesDistricts: true });
  expect(locationsFor("US")).toBeNull();
  expect(locationsFor("")).toBeNull();
});

test("the province of Lima is shown and found as Lima", () => {
  expect(provinceLabel("1501", "LIMA METROPOLITANA")).toBe("Lima");
  expect(searchPlaces(peruPlaces, "lima lima", 6)).toContainEqual({ kind: "province", code: "1501" });
  // What a delivery stores keeps the catalog's name.
  expect(deliveryDistrict("150122")).toEqual({ country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" });
});

test("a place name matches without case or accents and never by its code", () => {
  expect(matchesPlaceName("ÑAÑA", "nana")).toBe(true);
  expect(matchesPlaceName("MIRAFLORES", "  míRA ")).toBe(true);
  expect(matchesPlaceName("MIRAFLORES", "150122")).toBe(false);
});

test("the delivery district contract accepts a known country and a district code by shape", () => {
  const stored = { country: "PE", districtCode: "150122", district: "MIRAFLORES", province: "LIMA METROPOLITANA", department: "LIMA" };
  expect(deliveryDistrictSchema.parse(stored)).toEqual(stored);
  for (const change of [{ country: "pe" }, { country: "" }, { country: "ZZ" }, { districtCode: "1501" }, { districtCode: "Miraflores" }])
    expect(deliveryDistrictSchema.safeParse({ ...stored, ...change }).success).toBe(false);
});

test("a two-level country takes the province as the complete place", () => {
  expect(twoLevelPlaces.usesDistricts).toBe(false);
  expect(twoLevelPlaces.wholeProvinceDistrict("1301")).toBe("130101");
  expect(peruPlaces.wholeProvinceDistrict("1501")).toBeNull();
  const area = twoLevelPlaces.canonicalArea(loose([], ["1302"]));
  expect(twoLevelPlaces.settleLocation(area, null)).toEqual({ location: { kind: "district", code: "130201" }, filled: "complete" });
  expect(twoLevelPlaces.deliveryDistrict("130101")).toMatchObject({ country: "CL", province: "SANTIAGO", department: "METROPOLITANA" });
});

test("a two-level country finds each place once, never its stand-in district", () => {
  expect(searchPlaces(twoLevelPlaces, "santiago", 6)).toEqual([{ kind: "province", code: "1301" }]);
});
