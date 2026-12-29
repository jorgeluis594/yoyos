// Types only: country folders supply a catalog and the general locations module reads it, without importing each other.
// Relative import: it is reached from shared/countries/, where @shared may not resolve.
import type { Country } from "./country.js";

export type DepartmentCode = string & { readonly __brand: "DepartmentCode" };
export type ProvinceCode = string & { readonly __brand: "ProvinceCode" };
export type DistrictCode = string & { readonly __brand: "DistrictCode" };
export type Department = Readonly<{ code: DepartmentCode; name: string }>;
export type Province = Readonly<{ code: ProvinceCode; name: string; departmentCode: DepartmentCode }>;
export type District = Readonly<{ code: DistrictCode; name: string; provinceCode: ProvinceCode; departmentCode: DepartmentCode }>;

/** What a country supplies. Names are the official ones; `commonProvinceNames` has the few the product calls differently. */
export type LocationCatalog<Code extends Country = Country> = Readonly<{
  country: Code;
  departments: readonly Department[];
  provinces: readonly Province[];
  districts: readonly District[];
  codePatterns: Readonly<{ department: RegExp; province: RegExp; district: RegExp }>;
  commonProvinceNames: Readonly<Record<string, string>>;
}>;
