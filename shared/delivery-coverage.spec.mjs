import { expect, test } from "vitest";
import { courierCoverage } from "@shared/delivery-coverage";
import { locationsFor } from "@shared/countries/locations";

const peruPlaces = locationsFor("PE");
const { canonicalArea, getProvinces, getDistricts, keepCoveredPlace, offeredDepartments, offeredDistricts,
  offeredProvinces, departments, settleLocation } = peruPlaces;

const home = (enabled = true) => ({ enabled, method: "home" });
const agencyOption = (courierId, enabled = true) => ({ enabled, method: "agency", courierId });
const zone = (codes, options, enabled = true) => ({ enabled, departmentCodes: [], provinceCodes: [], districtCodes: [], ...codes, options });
const couriers = (...entries) => entries.map(([id, ...departmentCodes]) => ({ id, departmentCodes }));
const area = (departmentCodes = [], provinceCodes = [], districtCodes = []) => ({ departmentCodes, provinceCodes, districtCodes });

test("home coverage is the union of enabled zones with an enabled home option and ignores disabled zones and options", () => {
  const zones = [
    zone({ provinceCodes: ["1501"] }, [home()]),
    zone({ districtCodes: ["150122"] }, [home()]),
    zone({ departmentCodes: ["04"] }, [home(false)]),
    zone({ departmentCodes: ["08"] }, [home()], false),
    zone({ districtCodes: ["210101"] }, [agencyOption("a")]),
  ];
  expect(courierCoverage({ zones, couriers: couriers(["a", "21"]) }, peruPlaces).home).toEqual(area([], ["1501"], []));
  expect(courierCoverage({ zones: zones.slice(2), couriers: [] }, peruPlaces).home).toBeNull();
});

test("agency coverage of a zone over Arequipa, Cusco and Puno with agencies only in Arequipa is Arequipa", () => {
  const zones = [zone({ departmentCodes: ["04", "08", "21"] }, [agencyOption("a")])];
  expect(courierCoverage({ zones, couriers: couriers(["a", "04"]) }, peruPlaces)).toEqual({ home: null, agency: area(["04"]) });
});

test("agency coverage of a whole department offers every province of the department", () => {
  const zones = [zone({ departmentCodes: ["04"] }, [agencyOption("a")])];
  const { agency } = courierCoverage({ zones, couriers: couriers(["a", "04"]) }, peruPlaces);
  expect(offeredProvinces(agency, "04")).toEqual(getProvinces("04"));
});

test("an agency option without courier or whose courier has no agencies gives no coverage", () => {
  const zones = [zone({ departmentCodes: ["04"] }, [agencyOption("a"), agencyOption(null), agencyOption("b", false)])];
  expect(courierCoverage({ zones, couriers: couriers(["b", "04"]) }, peruPlaces).agency).toBeNull();
  expect(courierCoverage({ zones: [zone({ departmentCodes: ["08"] }, [agencyOption("a")])], couriers: couriers(["a", "04"]) }, peruPlaces).agency).toBeNull();
});

test("a store covering all of Peru for home returns 25 department codes and no expanded districts", () => {
  const zones = [zone({ departmentCodes: departments.map(department => department.code) }, [home()])];
  const { home: coverage } = courierCoverage({ zones, couriers: [] }, peruPlaces);
  expect(coverage.departmentCodes).toHaveLength(25);
  expect(coverage.provinceCodes).toEqual([]);
  expect(coverage.districtCodes).toEqual([]);
});

test("a zone with several qualifying options counts once per method and agency options of a zone add their departments together", () => {
  const zones = [zone({ departmentCodes: ["04", "08", "15"] }, [home(), home(), agencyOption("a"), agencyOption("b")])];
  const result = courierCoverage({ zones, couriers: couriers(["a", "04"], ["b", "08"]) }, peruPlaces);
  expect(result.agency).toEqual(area(["04", "08"]));
  expect(result.home).toEqual(area(["04", "08", "15"]));
});

const allDistricts = departments.flatMap(department => getProvinces(department.code)).flatMap(province => getDistricts(province.code));

function walkOffered(selection) {
  let count = 0;
  for (const department of offeredDepartments(selection))
    for (const province of offeredProvinces(selection, department.code))
      count += offeredDistricts(selection, province.code).length;
  return count;
}

function coverageInput(districts) {
  const zones = districts.map(district => zone({ districtCodes: [district.code] }, [home(), home(), agencyOption("a")]));
  return { zones, couriers: couriers(["a", ...departments.map(department => department.code)]) };
}

function minimumMilliseconds(input) {
  const run = () => {
    const start = performance.now();
    const result = courierCoverage(input, peruPlaces);
    walkOffered(result.home);
    walkOffered(result.agency);
    keepCoveredPlace(result.home, { kind: "district", code: "150122" });
    settleLocation(result.agency, null);
    return performance.now() - start;
  };
  run();
  run();
  return Math.min(...Array.from({ length: 5 }, run));
}

// Machine speed and load scale both sizes alike, so the ratio of their times does not depend on them: 8x the zones
// costs about 8x when linear and about 64x when quadratic. The bound sits between the two.
test("coverage of 1892 single-district zones with two home options and one agency option each, and the offered lists over it, grow linearly: 8x the zones cost under 24x the time as the minimum of 5 warmed runs", () => {
  const oneRound = coverageInput(allDistricts);
  const eightRounds = coverageInput(Array.from({ length: 8 }, () => allDistricts).flat());
  const result = courierCoverage(oneRound, peruPlaces);
  expect(result.home.districtCodes).toHaveLength(1892);
  expect(result.agency.districtCodes).toHaveLength(1892);
  expect(minimumMilliseconds(eightRounds) / minimumMilliseconds(oneRound)).toBeLessThan(24);
});

test("canonical coverage output never needs a cast: it is already canonical", () => {
  const { home: coverage } = courierCoverage({ zones: [zone({ departmentCodes: ["04"], provinceCodes: ["0401"], districtCodes: ["040103"] }, [home()])], couriers: [] }, peruPlaces);
  expect(coverage).toEqual(canonicalArea(coverage));
  expect(coverage).toEqual(area(["04"]));
});

test("agency coverage is the zone within the departments of the option's courier", () => {
  const known = couriers(["shalom", "04", "15"], ["olva", "08"]);
  const covered = (options) => courierCoverage({ zones: [zone({ departmentCodes: ["04", "08", "21"] }, options)], couriers: known }, peruPlaces).agency;
  expect(covered([agencyOption("shalom")])).toEqual(area(["04"]));
  expect(covered([agencyOption("shalom"), agencyOption("olva")])).toEqual(area(["04", "08"]));
  // A courier without active agencies, no courier and a turned-off option cover nothing.
  expect(covered([agencyOption("retired"), agencyOption(null), agencyOption("shalom", false)])).toBeNull();
  expect(courierCoverage({ zones: [zone({ districtCodes: ["150122"] }, [home(), agencyOption("olva")])], couriers: known }, peruPlaces))
    .toEqual({ home: area([], [], ["150122"]), agency: null });
});
