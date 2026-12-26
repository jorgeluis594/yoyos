import { comparableText } from "@shared/comparable-text";

/** A warehouse or branch as the tools name it. This file imports nothing from the branches or products features; the composition maps them onto these. */
export type NamedPlace = Readonly<{ id: string; name: string }>;
export type StoreBranch = NamedPlace & Readonly<{ isMain: boolean; warehouse: NamedPlace }>;
/** `enabled`: the store uses branches and warehouses. When it does not, only the main warehouse exists for the assistant. */
export type StorePlaces =
  | Readonly<{ enabled: false; mainWarehouse: NamedPlace }>
  | Readonly<{ enabled: true; branches: readonly StoreBranch[]; warehouses: readonly NamedPlace[]; mainWarehouse: NamedPlace }>;

export type PlaceRefusal =
  | Readonly<{ kind: "not_used" }>
  | Readonly<{ kind: "unknown"; written: string; names: readonly string[] }>
  | Readonly<{ kind: "required"; names: readonly string[] }>;

export type PlaceResult<T> = Readonly<{ ok: true; place: T }> | Readonly<{ ok: false; refusal: PlaceRefusal }>;

const named = <T extends NamedPlace>(written: string, places: readonly T[]): PlaceResult<T> => {
  const wanted = comparableText(written);
  const found = places.find((place) => comparableText(place.name) === wanted);
  return found ? { ok: true, place: found } : { ok: false, refusal: { kind: "unknown", written, names: places.map((place) => place.name) } };
};

/** The branch the agent named. */
export function findBranch(written: string, places: StorePlaces): PlaceResult<StoreBranch> {
  return places.enabled ? named(written, places.branches) : { ok: false, refusal: { kind: "not_used" } };
}

/** The warehouse a stock count is written in: the named one, else the only one. With several and none named, nothing may be written. */
export function writtenWarehouse(written: string | undefined, places: StorePlaces): PlaceResult<NamedPlace> {
  if (!places.enabled) return written === undefined ? { ok: true, place: places.mainWarehouse } : { ok: false, refusal: { kind: "not_used" } };
  if (written !== undefined) return named(written, places.warehouses);
  const [only, ...others] = places.warehouses;
  return only && others.length === 0 ? { ok: true, place: only } : { ok: false, refusal: { kind: "required", names: places.warehouses.map((warehouse) => warehouse.name) } };
}

/** The warehouse the initial stock of a new product goes to: the named one, else the main branch's. */
export function initialWarehouse(written: string | undefined, places: StorePlaces): PlaceResult<NamedPlace> {
  if (written === undefined) return { ok: true, place: places.mainWarehouse };
  return places.enabled ? named(written, places.warehouses) : { ok: false, refusal: { kind: "not_used" } };
}
