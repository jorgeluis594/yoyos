import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DeliveryOptionsResponse, SaveDeliveryZoneRequest, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import type { AreaSelection, Locations } from "@shared/locations";
import { usePlaces } from "@core/app/components/places";
import { AreaSelector } from "@core/app/components/area-selector";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Button } from "@core/app/components/ui/button";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Switch } from "@core/app/components/ui/switch";
import { toSelection, zoneOverlaps } from "@core/app/components/zone-entries";
import type { SaveStatus } from "@core/app/components/use-instant-delivery-settings";

/** What a save of one zone sends, without the version it edits. */
export type ZoneInput = Omit<SaveDeliveryZoneRequest, "expectedVersion">;
type ZoneDraft = Readonly<{ name: string; enabled: boolean; places: AreaSelection }>;
type ZoneErrors = Readonly<{ name?: "nameRequired"; places?: "placesRequired" }>;

export function zoneDraft(zone: ZoneWithOptionsContract | null, locations: Locations): ZoneDraft {
  return { name: zone?.name ?? "", enabled: zone?.enabled ?? true,
    places: zone ? toSelection(zone, locations) : { departmentCodes: [], provinceCodes: [], districtCodes: [] } };
}

export function zoneInput(draft: ZoneDraft): Readonly<{ input: ZoneInput } | { errors: ZoneErrors }> {
  const name = draft.name.trim();
  const { departmentCodes, provinceCodes, districtCodes } = draft.places;
  const empty = departmentCodes.length + provinceCodes.length + districtCodes.length === 0;
  if (!name || empty) return { errors: { ...(name ? {} : { name: "nameRequired" }), ...(empty ? { places: "placesRequired" } : {}) } };
  return { input: { name, enabled: draft.enabled, departmentCodes: [...departmentCodes], provinceCodes: [...provinceCodes], districtCodes: [...districtCodes] } };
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

/** A zone's name, places and switch. It never shows the zone's options, and saving it never writes them. */
export function DeliveryZoneEditor({ zone, zones, status, locked, onSave, onRetry, onCancel, onDirtyChange }: Readonly<{
  zone: ZoneWithOptionsContract | null; zones: DeliveryOptionsResponse["zones"]; status: SaveStatus; locked: boolean;
  onSave: (input: ZoneInput) => void; onRetry: () => void; onCancel: () => void; onDirtyChange: (dirty: boolean) => void;
}>) {
  const { t, i18n } = useTranslation();
  const id = useId();
  // The page opens this editor only for a company whose country has places.
  const locations = usePlaces()!;
  // The draft is taken when the editor opens: a refresh of the settings never overwrites what is being typed.
  const [initial] = useState(() => zoneDraft(zone, locations));
  const [draft, setDraft] = useState(initial);
  const [invalid, setInvalid] = useState<ZoneErrors>({});
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => onDirtyChange(dirty), [dirty, onDirtyChange]);

  const refused = status.kind === "refused" && status.error?.code === "INVALID_DELIVERY_ZONE" ? status.error.field : undefined;
  const errors: ZoneErrors = { ...invalid, ...(refused === "name" ? { name: "nameRequired" } : refused ? { places: "placesRequired" } : {}) };
  const overlaps = zoneOverlaps(draft.places, zones, zone?.id ?? null, locations);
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
    <AreaSelector value={draft.places} disabled={locked} error={errors.places && t(`deliveryZones.errors.${errors.places}`)} onChange={places => change({ places })} />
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
