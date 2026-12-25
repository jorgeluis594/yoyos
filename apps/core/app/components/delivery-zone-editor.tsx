import { useEffect, useId, useState } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { DeliveryOptionsResponse, SaveDeliveryZoneRequest, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { getPeruDepartment, getPeruDistrict, getPeruProvince, peruAreaEntries, selectPeruArea, type PeruArea, type PeruAreaSelection } from "@shared/peru-geography";
import { searchPeruPlaces } from "@shared/peru-place-search";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Switch } from "@core/app/components/ui/switch";
import { provinceLabel, titleCase, toSelection, zoneOverlaps } from "@core/app/components/zone-entries";
import type { SaveStatus } from "@core/app/components/use-instant-delivery-settings";

/** What a save of one zone sends, without the version it edits. */
export type ZoneInput = Omit<SaveDeliveryZoneRequest, "expectedVersion">;
type ZoneDraft = Readonly<{ name: string; enabled: boolean; places: PeruAreaSelection }>;
type ZoneErrors = Readonly<{ name?: "nameRequired"; places?: "placesRequired" }>;

export function zoneDraft(zone: ZoneWithOptionsContract | null): ZoneDraft {
  return { name: zone?.name ?? "", enabled: zone?.enabled ?? true,
    places: zone ? toSelection(zone) : { departmentCodes: [], provinceCodes: [], districtCodes: [] } };
}

export function zoneInput(draft: ZoneDraft): Readonly<{ input: ZoneInput } | { errors: ZoneErrors }> {
  const name = draft.name.trim();
  const { departmentCodes, provinceCodes, districtCodes } = draft.places;
  const empty = departmentCodes.length + provinceCodes.length + districtCodes.length === 0;
  if (!name || empty) return { errors: { ...(name ? {} : { name: "nameRequired" }), ...(empty ? { places: "placesRequired" } : {}) } };
  return { input: { name, enabled: draft.enabled, departmentCodes: [...departmentCodes], provinceCodes: [...provinceCodes], districtCodes: [...districtCodes] } };
}

/** What a search result and a chip say: «Miraflores · distrito, Lima». */
export function placeLabel(area: PeruArea, t: TFunction): string {
  if (area.kind === "department") return t("deliveryZones.placeDepartment", { name: titleCase(getPeruDepartment(area.code)?.name ?? area.code) });
  if (area.kind === "province") {
    const province = getPeruProvince(area.code);
    return t("deliveryZones.placeProvince", { name: provinceLabel(area.code, province?.name ?? area.code), department: titleCase(getPeruDepartment(province?.departmentCode ?? "")?.name ?? "") });
  }
  const district = getPeruDistrict(area.code);
  const province = district && getPeruProvince(district.provinceCode);
  return t("deliveryZones.placeDistrict", { name: titleCase(district?.name ?? area.code), province: province ? provinceLabel(province.code, province.name) : "" });
}

/** The outcome of a save from an editor that stays open: unanswered, changed elsewhere or refused. */
export function EditorStatus({ status, onRetry, fieldsMarked }: Readonly<{ status: SaveStatus; onRetry: () => void; fieldsMarked: boolean }>) {
  const { t } = useTranslation();
  if (status.kind === "idle" || status.kind === "saving") return null;
  const message = status.kind === "doubt" ? "deliveryZones.unconfirmed" : status.kind === "conflict" ? "deliveryZones.conflict" : fieldsMarked ? null : "deliveryZones.refused";
  return message === null ? null : <Alert variant="destructive"><AlertDescription>{t(message)}</AlertDescription>
    {status.kind === "doubt" && <Button type="button" variant="outline" className="mt-3 max-sm:w-full max-md:min-h-touch" onClick={onRetry}>{t("deliveryZones.retry")}</Button>}
  </Alert>;
}

const maxResults = 6;
const placeKey = (area: PeruArea) => `${area.kind}-${area.code}`;
const samePlace = (a: PeruArea, b: PeruArea) => placeKey(a) === placeKey(b);

/** One search over departments, provinces and districts; the chosen places are chips above it. */
function PlaceSearch({ id, invalid, onAdd }: Readonly<{ id: string; invalid: boolean; onAdd: (area: PeruArea) => void }>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const results = [...searchPeruPlaces(query, maxResults)];
  return <Combobox items={results} filteredItems={results} value={null} inputValue={query} open={open && query.trim().length >= 2} onOpenChange={setOpen} autoHighlight
    itemToStringLabel={(area: PeruArea) => placeLabel(area, t)} isItemEqualToValue={samePlace}
    onInputValueChange={(text, details) => { setQuery(details.reason === "input-change" ? text : ""); if (details.reason === "input-change") setOpen(true); }}
    onValueChange={(area: PeruArea | null) => { if (area) { onAdd(area); setQuery(""); setOpen(false); } }}>
    <ComboboxInput id={id} showTrigger={false} placeholder={t("deliveryZones.placeSearch")} aria-invalid={invalid || undefined} />
    <ComboboxContent>
      <ComboboxEmpty>{t("deliveryZones.placeNoResults")}</ComboboxEmpty>
      <ComboboxList aria-label={t("deliveryZones.places")}>{(area: PeruArea) =>
        <ComboboxItem key={placeKey(area)} value={area}>{placeLabel(area, t)}</ComboboxItem>}</ComboboxList>
    </ComboboxContent>
  </Combobox>;
}

/** A zone's name, places and switch. It never shows the zone's options, and saving it never writes them. */
export function DeliveryZoneEditor({ zone, zones, status, locked, onSave, onRetry, onCancel, onDirtyChange }: Readonly<{
  zone: ZoneWithOptionsContract | null; zones: DeliveryOptionsResponse["zones"]; status: SaveStatus; locked: boolean;
  onSave: (input: ZoneInput) => void; onRetry: () => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void;
}>) {
  const { t, i18n } = useTranslation();
  const id = useId();
  // The draft is taken when the editor opens: a refresh of the settings never overwrites what is being typed.
  const [initial] = useState(() => zoneDraft(zone));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<ZoneErrors>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const refused = status.kind === "refused" && status.error?.code === "INVALID_DELIVERY_ZONE" ? status.error.field : undefined;
  const errors: ZoneErrors = { ...invalid, ...(refused === "name" ? { name: "nameRequired" } : refused ? { places: "placesRequired" } : {}) };
  const overlaps = zoneOverlaps(draft.places, zones, zone?.id ?? null);
  const change = (next: Partial<ZoneDraft>) => setDraft(current => ({ ...current, ...next }));
  return <form noValidate className="flex min-w-0 flex-col gap-4" onSubmit={event => {
    event.preventDefault();
    const result = zoneInput(draft);
    if ("errors" in result) { setInvalid(result.errors); return; }
    setInvalid({});
    onSave(result.input);
  }}>
    <Field invalid={!!errors.name} disabled={locked}>
      <FieldLabel htmlFor={`${id}-name`}>{t("deliveryZones.name")}</FieldLabel>
      <Input id={`${id}-name`} disabled={locked} autoFocus maxLength={120} value={draft.name} aria-invalid={!!errors.name} onChange={event => change({ name: event.target.value })} />
      {errors.name && <FieldError>{t(`deliveryZones.errors.${errors.name}`)}</FieldError>}
    </Field>
    <Field invalid={!!errors.places} disabled={locked}>
      <FieldLabel htmlFor={`${id}-places`}>{t("deliveryZones.places")}</FieldLabel>
      <ul className="flex flex-wrap gap-2 empty:hidden">{peruAreaEntries(draft.places).map(entry => {
        const label = placeLabel(entry, t);
        return <li key={placeKey(entry)} className="min-w-0"><Button type="button" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left max-md:min-h-touch" disabled={locked}
          aria-label={t("deliveryZones.removePlace", { name: label })} onClick={() => change({ places: selectPeruArea(draft.places, entry, false) })}>{label}<X aria-hidden="true" /></Button></li>;
      })}</ul>
      <PlaceSearch id={`${id}-places`} invalid={!!errors.places} onAdd={area => change({ places: selectPeruArea(draft.places, area, true) })} />
      {errors.places && <FieldError>{t(`deliveryZones.errors.${errors.places}`)}</FieldError>}
    </Field>
    {overlaps.length > 0 && <Alert variant="info"><AlertDescription>{t("deliveryZones.overlap", {
      list: new Intl.ListFormat(i18n.language, { type: "conjunction" }).format(overlaps.map((overlap, index) => t(index === 0 ? "deliveryZones.overlapFirst" : "deliveryZones.overlapRest", overlap))),
      all: t(overlaps.length > 1 ? "deliveryZones.overlapAll" : "deliveryZones.overlapBoth") })}</AlertDescription></Alert>}
    <Field orientation="horizontal">
      <Switch id={`${id}-active`} checked={draft.enabled} disabled={locked} onCheckedChange={enabled => change({ enabled })} />
      <FieldLabel htmlFor={`${id}-active`}>{t("deliveryZones.active")}</FieldLabel>
    </Field>
    <EditorStatus status={status} onRetry={onRetry} fieldsMarked={!!refused} />
    <div className="flex flex-wrap gap-3">
      <Button type="submit" className="max-md:min-h-touch" disabled={locked}>{t(status.kind === "saving" ? "deliverySettings.saving" : "deliveryZones.save")}</Button>
      <Button type="button" variant="ghost" className="max-md:min-h-touch" disabled={status.kind === "saving"} onClick={onCancel}>{t("deliveryZones.cancel")}</Button>
    </div>
  </form>;
}
