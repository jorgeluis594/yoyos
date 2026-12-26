import { useId } from "react";
import { useTranslation } from "react-i18next";
import type { TeamPlaceCatalog, TeamRole } from "@shared/contracts/team";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldError, FieldLabel, FieldLegend, FieldSet } from "@core/app/components/ui/field";

export type ChosenPlaces = Readonly<{ branchIds: string[]; warehouseIds: string[] }>;
const none: ChosenPlaces = { branchIds: [], warehouseIds: [] };

/** What comes chosen: what the person has, else the only one there is; a new seller starts in the main branch. */
export function initialPlaces(catalog: TeamPlaceCatalog | null, current: Readonly<{ branchIds: readonly string[]; warehouseIds: readonly string[] }> = none, invitation = false): ChosenPlaces {
  if (!catalog) return none;
  const only = (places: readonly Readonly<{ id: string }>[]) => places.length === 1 ? [places[0]!.id] : [];
  const main = invitation ? catalog.branches.filter((branch) => branch.isMain).map((branch) => branch.id) : [];
  return {
    branchIds: current.branchIds.length ? [...current.branchIds] : main.length ? main : only(catalog.branches),
    warehouseIds: current.warehouseIds.length ? [...current.warehouseIds] : only(catalog.warehouses),
  };
}

/** The places the role is saved with: a seller's branches or an almacenero's warehouses. */
export const placesOfRole = (role: TeamRole, chosen: ChosenPlaces): ChosenPlaces => ({
  branchIds: role === "seller" ? [...chosen.branchIds] : [],
  warehouseIds: role === "warehouse_keeper" ? [...chosen.warehouseIds] : [],
});

/** Whether the role needs a place and none is chosen. */
export function missingPlaces(catalog: TeamPlaceCatalog | null, role: TeamRole, chosen: ChosenPlaces): boolean {
  if (!catalog || role === "admin") return false;
  return (role === "seller" ? chosen.branchIds : chosen.warehouseIds).length === 0;
}

/** «Sucursales» of a seller or «Almacenes» of an almacenero; nothing for an administrator or with the feature off. */
export function PlacesField({ catalog, role, value, who, invalid, disabled, onChange }: Readonly<{
  catalog: TeamPlaceCatalog | null; role: TeamRole; value: ChosenPlaces; who: string; invalid: boolean; disabled: boolean;
  onChange: (value: ChosenPlaces) => void;
}>) {
  const { t } = useTranslation();
  const id = useId();
  if (!catalog || role === "admin") return null;
  const seller = role === "seller";
  const key = seller ? "branchIds" : "warehouseIds";
  const places = seller ? catalog.branches : catalog.warehouses;
  const chosen = value[key];
  const toggle = (place: string, on: boolean) => onChange({ ...value, [key]: on ? [...chosen, place] : chosen.filter((other) => other !== place) });
  return <FieldSet>
    <FieldLegend variant="label">{t(seller ? "team.branches" : "team.warehouses")}</FieldLegend>
    <div className="flex max-h-56 flex-col gap-1 overflow-y-auto p-1">
      {places.map((place) => <Field key={place.id} orientation="horizontal">
        <Checkbox id={`${id}-${place.id}`} checked={chosen.includes(place.id)} disabled={disabled} onCheckedChange={(on) => toggle(place.id, on === true)} />
        <FieldLabel htmlFor={`${id}-${place.id}`}>{place.name}</FieldLabel>
      </Field>)}
    </div>
    {invalid && chosen.length === 0 && <FieldError>{t(seller ? "team.chooseBranch" : "team.chooseWarehouse")}</FieldError>}
    {chosen.length > 1 && <p className="text-sm text-muted-foreground">{t(seller ? "team.severalBranches" : "team.severalWarehouses", { name: who })}</p>}
  </FieldSet>;
}
