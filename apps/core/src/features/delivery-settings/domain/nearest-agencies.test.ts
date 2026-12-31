import { peruPlaces } from "@shared/countries/peru/places";
import { expect, test } from "vitest";
import type { DistrictCode } from "@shared/locations";
import { nearestAgencies } from "@core/src/features/delivery-settings/domain/nearest-agencies";

const agency = (name: string, districtCode: string) => ({ name, districtCode: districtCode as DistrictCode });
const surquillo = "150141" as DistrictCode;
const sanIsidro = "150131" as DistrictCode;
const agencies = [agency("Surquillo 1", "150141"), agency("Miraflores", "150122"), agency("Surquillo 2", "150141"), agency("Huacho", "150801"), agency("Arequipa", "040101")];

test("nearestAgencies returns only the district when it has agencies", () => {
  expect(nearestAgencies(agencies, surquillo, peruPlaces)).toEqual({ level: "district", agencies: [agencies[0], agencies[2]] });
});

test("nearestAgencies goes to the province, then to the department, and never mixes levels", () => {
  expect(nearestAgencies(agencies, sanIsidro, peruPlaces)).toEqual({ level: "province", agencies: [agencies[0], agencies[1], agencies[2]] });
  expect(nearestAgencies(agencies, "150501" as DistrictCode, peruPlaces)).toEqual({ level: "department", agencies: agencies.slice(0, 4) });
  expect(nearestAgencies(agencies, "080101" as DistrictCode, peruPlaces)).toBeNull();
  expect(nearestAgencies([], surquillo, peruPlaces)).toBeNull();
});
