import { getPeruDepartment, getPeruDistricts, getPeruProvince, getPeruProvinces, peruDepartments, type PeruArea } from "./peru-geography";

type Place = Readonly<{ area: PeruArea; name: string; words: readonly string[] }>;

const wordsOf = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
// The catalog names province 1501 "Lima Metropolitana"; the product calls it Lima.
const provinceName = (province: Readonly<{ code: string; name: string }>) => province.code === "1501" ? "Lima" : province.name;

const place = (area: PeruArea, name: string, within: readonly string[]): Place =>
  ({ area, name: wordsOf(name).join(" "), words: wordsOf([name, ...within].join(" ")) });

/** Departments, provinces and districts, in that order; each one knows the places it belongs to. */
function indexPlaces(): readonly Place[] {
  const provinces = peruDepartments.flatMap(department => getPeruProvinces(department.code));
  const departmentName = (code: string) => getPeruDepartment(code)?.name ?? "";
  return [
    ...peruDepartments.map(({ code, name }) => place({ kind: "department", code }, name, [])),
    ...provinces.map(province => place({ kind: "province", code: province.code }, provinceName(province), [departmentName(province.departmentCode)])),
    ...provinces.flatMap(province => getPeruDistricts(province.code)).map(district => {
      const province = getPeruProvince(district.provinceCode);
      return place({ kind: "district", code: district.code }, district.name,
        province ? [provinceName(province), departmentName(province.departmentCode)] : []);
    }),
  ];
}

let index: readonly Place[] | undefined;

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
export function searchPeruPlaces(query: string, limit: number): readonly PeruArea[] {
  const queryWords = wordsOf(query);
  const normalized = queryWords.join(" ");
  if (normalized.length < 2) return [];
  index ??= indexPlaces();
  return index.flatMap(candidate => {
    const rank = rankOf(candidate, normalized, queryWords);
    return rank === null ? [] : [{ area: candidate.area, rank }];
  }).sort((first, second) => first.rank - second.rank).slice(0, limit).map(match => match.area);
}
