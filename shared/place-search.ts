import type { Area, Locations, Province } from "./locations";

type Place = Readonly<{ area: Area; name: string; words: readonly string[] }>;

const wordsOf = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

const place = (area: Area, name: string, within: readonly string[]): Place =>
  ({ area, name: wordsOf(name).join(" "), words: wordsOf([name, ...within].join(" ")) });

/** Departments, provinces and districts, in that order; each one knows the places it belongs to. */
function indexPlaces({ departments, getDepartment, getDistricts, getProvince, getProvinces, provinceLabel }: Locations): readonly Place[] {
  const provinceName = (province: Province) => provinceLabel(province.code, province.name);
  const provinces = departments.flatMap(department => getProvinces(department.code));
  const departmentName = (code: string) => getDepartment(code)?.name ?? "";
  return [
    ...departments.map(({ code, name }) => place({ kind: "department", code }, name, [])),
    ...provinces.map(province => place({ kind: "province", code: province.code }, provinceName(province), [departmentName(province.departmentCode)])),
    ...provinces.flatMap(province => getDistricts(province.code)).filter(district => !district.standsForProvince).map(district => {
      const province = getProvince(district.provinceCode);
      return place({ kind: "district", code: district.code }, district.name,
        province ? [provinceName(province), departmentName(province.departmentCode)] : []);
    }),
  ];
}

const indexes = new WeakMap<Locations, readonly Place[]>();

/** The lower the better; null does not match. */
function rankOf({ name, words }: Place, query: string, queryWords: readonly string[]): number | null {
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  const described = queryWords.every(queryWord => words.some(word => word.startsWith(queryWord)));
  if (described && query.startsWith(name)) return 2;
  if (name.includes(query)) return 3;
  return described ? 4 : null;
}

/**
 * The places a seller means by what they typed, best first, from two letters on. A name may be followed by its
 * province or department to tell apart places that share it. Case, accents and punctuation are ignored.
 */
export function searchPlaces(locations: Locations, query: string, limit: number): readonly Area[] {
  const queryWords = wordsOf(query);
  const normalized = queryWords.join(" ");
  if (normalized.length < 2) return [];
  let index = indexes.get(locations);
  if (!index) indexes.set(locations, index = indexPlaces(locations));
  return index.flatMap(candidate => {
    const rank = rankOf(candidate, normalized, queryWords);
    return rank === null ? [] : [{ area: candidate.area, rank }];
  }).sort((first, second) => first.rank - second.rank).slice(0, limit).map(match => match.area);
}
