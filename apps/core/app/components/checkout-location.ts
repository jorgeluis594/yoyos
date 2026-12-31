import { isCompleteLocation, type Area, type AreaSelection, type Locations } from "@shared/locations";

type Filled = "none" | "partial" | "complete";
export type LocationNotice =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "preselected" }>
  | Readonly<{ kind: "cleared"; place: Area; filled: Filled }>;
export type LocationStep = Readonly<{ location: Area | null; notice: LocationNotice }>;

/** The fields appear (load, or entering home or agency from another method) with the form's last location. */
export function enterLocationMethod(locations: Locations, places: AreaSelection, current: Area | null): LocationStep {
  const kept = current && locations.keepCoveredPlace(places, current);
  const { location, filled } = locations.settleLocation(places, kept);
  if (current && isCompleteLocation(current) && kept !== current) return { location, notice: { kind: "cleared", place: current, filled } };
  return { location, notice: filled === "none" ? { kind: "none" } : { kind: "preselected" } };
}

/** An upper level got a new value; the levels below were cleared by the control. */
export function chooseUpperLevel(locations: Locations, places: AreaSelection, next: Area): LocationStep {
  const { location, filled } = locations.settleLocation(places, next);
  return { location, notice: filled === "none" ? { kind: "none" } : { kind: "preselected" } };
}
