import { useId, useMemo, type ReactNode } from "react";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { DeliveryOptionsResponse, ZoneOptionContract, ZoneWithOptionsContract } from "@shared/contracts/delivery-settings";
import { courierCoverage, type DeliveryCoverage } from "@shared/delivery-coverage";
import { Button } from "@core/app/components/ui/button";
import { Card, CardContent } from "@core/app/components/ui/card";
import { zoneEntries } from "@core/app/components/zone-entries";
import { usePlaces } from "@core/app/components/places";
import type { Locations } from "@shared/locations";
import { formatCurrency } from "@core/app/format-currency";

type Couriers = DeliveryOptionsResponse["couriers"];

/** An agency option whose courier cannot be shipped with: nothing of it is offered. */
export const lacksAgencies = (option: ZoneOptionContract, couriers: Couriers) =>
  option.method === "agency" && option.courierId !== null && !couriers.some(courier => courier.id === option.courierId && courier.selectable);

/** Coverage of the saved zones; ignores the switches, so it only changes when zones or couriers change. */
export const zonesCoverage = (zones: DeliveryOptionsResponse["zones"], couriers: Couriers, locations: Locations): DeliveryCoverage =>
  courierCoverage({ zones, couriers: couriers.filter(courier => courier.selectable) }, locations);

/** A method that is on and covers no place cannot be quoted. Without loaded zones (`null`) there is no warning. */
export const coverageWarnings = (coverage: DeliveryCoverage | null, switches: Readonly<{ home: boolean; agency: boolean }>) =>
  ({ home: coverage !== null && switches.home && coverage.home === null, agency: coverage !== null && switches.agency && coverage.agency === null });

/** Memoized on the zones and couriers, so typing or an optimistic toggle does not recompute it. `null` while the data is missing. */
export const useZonesCoverage = (zones: DeliveryOptionsResponse["zones"] | null, couriers: Couriers | null, locations: Locations | null) =>
  useMemo(() => zones && couriers && locations ? zonesCoverage(zones, couriers, locations) : null, [zones, couriers, locations]);

/** What an option's row says: the line under its name, the notes, its price and the same words for a screen reader. */
export function optionSummary(option: ZoneOptionContract, couriers: Couriers, t: TFunction, language: string) {
  const money = ({ amount, currency }: Money) => formatCurrency(amount, currency, language);
  const price = option.price === null ? t("deliveryZones.unpriced") : option.price.amount === 0 ? t("deliveryZones.optionFree") : money(option.price);
  const under = [
    ...(option.price !== null && option.deliveryPayment === "at_destination" ? [t("deliveryZones.paidAtDestination")] : []),
    ...(option.extraFee ? [`${option.extraFee.name} · ${money(option.extraFee.amount)}${option.extraFee.payment === "at_destination" ? ` · ${t("deliveryZones.paidAtDestination")}` : ""}`] : []),
  ];
  const days = option.dispatch?.weekdays ?? [];
  const transit = option.dispatch === null ? null : option.dispatch.transitDays === 0 ? t("deliveryZones.arrivesSameDay")
    : t("deliveryZones.arrivesIn", { count: option.dispatch.transitDays });
  const notes = [
    ...(option.enabled ? [] : [t("deliveryZones.optionInactive")]),
    ...(lacksAgencies(option, couriers) ? [t("deliveryZones.noAgencies")] : []),
    ...(option.method === "agency" && option.courierId === null ? [t("deliveryZones.errors.courierRequired")] : []),
  ];
  const line = (dispatch: string) => [t(`deliveryZones.method.${option.method}`), dispatch, transit].filter(Boolean).join(" · ");
  const noDays = t("deliveryZones.noDispatchDays");
  return {
    price, under, notes,
    line: line(days.length > 0 ? days.map(day => t(`deliveryZones.dayShort.d${day}`)).join(" ") : noDays),
    // Some notes are whole sentences; their period must not double up with the separator.
    label: [option.name, line(days.length > 0 ? days.map(day => t(`deliveryZones.dayName.d${day}`)).join(", ") : noDays), ...notes, price, ...under]
      .map(part => part.replace(/\.$/, "")).join(". "),
  };
}

function OptionRow({ option, couriers, disabled, expanded, onToggle }: Readonly<{
  option: ZoneOptionContract; couriers: Couriers; disabled: boolean; expanded: boolean; onToggle: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const summary = optionSummary(option, couriers, t, i18n.language);
  return <Button type="button" variant="ghost" className="h-auto w-full items-start justify-between gap-3 py-2 text-left font-normal whitespace-normal"
    disabled={disabled} aria-label={summary.label} aria-expanded={expanded} onClick={onToggle}>
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="font-medium break-words">{option.name}</span>
      <span className="text-muted-foreground">{summary.line}</span>
      {summary.notes.map(note => <span key={note} className="text-muted-foreground">{note}</span>)}
    </span>
    <span className="flex max-w-[45%] shrink-0 flex-col items-end gap-0.5 text-right">
      <span className="font-semibold">{summary.price}</span>
      {summary.under.map(line => <span key={line} className="break-words text-muted-foreground">{line}</span>)}
    </span>
  </Button>;
}

/** What is being edited here: a zone (`zoneId` null for a new one) or one of its options (`optionId` null for a new one). */
export type ZonesEditing = Readonly<{ kind: "zone"; zoneId: string | null }> | Readonly<{ kind: "option"; zoneId: string; optionId: string | null }>;

/** The zones, each with its options. The editor of what is being edited is drawn by the page, in place. */
export function DeliveryZonesSection({ options, editing, disabled, onEdit, zoneEditor, optionEditor }: Readonly<{
  options: DeliveryOptionsResponse; editing: ZonesEditing | null; disabled: boolean; onEdit: (editing: ZonesEditing | null) => void;
  zoneEditor: (zone: ZoneWithOptionsContract | null) => ReactNode;
  optionEditor: (zone: ZoneWithOptionsContract, option: ZoneOptionContract | null) => ReactNode;
}>) {
  const { t } = useTranslation();
  const id = useId();
  // The page draws this section only for a company whose country has places.
  const locations = usePlaces()!;
  const editingZone = (zoneId: string | null) => editing?.kind === "zone" && editing.zoneId === zoneId;
  const editingOption = (zoneId: string, optionId: string | null) => editing?.kind === "option" && editing.zoneId === zoneId && editing.optionId === optionId;
  const addZone = <Button type="button" variant="outline" className="self-start max-md:min-h-touch" disabled={disabled} onClick={() => onEdit({ kind: "zone", zoneId: null })}>{t("deliveryZones.add")}</Button>;
  return <section id="delivery-zones" className="flex min-w-0 scroll-mt-6 flex-col gap-4" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`} className="font-semibold">{t("deliveryZones.title")}</h2>
    {options.zones.length === 0 && !editingZone(null) && <p className="text-sm text-muted-foreground">{t("deliveryZones.empty")}</p>}
    {options.zones.map(zone => <Card key={zone.id} className="min-w-0" role="region" aria-label={zone.name}><CardContent className="flex min-w-0 flex-col gap-3 p-4">
      {editingZone(zone.id) ? zoneEditor(zone) : <div className="flex min-w-0 flex-col gap-1">
        <h3 className="font-semibold break-words">{zone.name}</h3>
        <p className="text-sm break-words text-muted-foreground">{zoneEntries(zone, t, locations)}</p>
        {!zone.enabled && <p className="text-sm">{t("deliveryZones.inactive")}</p>}
        <Button type="button" variant="outline" className="mt-2 self-start max-md:min-h-touch" disabled={disabled} aria-label={t("deliveryZones.editNamed", { name: zone.name })}
          onClick={() => onEdit({ kind: "zone", zoneId: zone.id })}>{t("deliveryZones.edit")}</Button>
      </div>}
      {zone.options.length === 0 && <p className="text-sm text-muted-foreground">{t("deliveryZones.noOptions")}</p>}
      <ul className="flex flex-col gap-2 border-t border-border pt-2 empty:hidden">{zone.options.map(option => <li key={option.id} className="flex min-w-0 flex-col gap-2">
        <OptionRow option={option} couriers={options.couriers} disabled={disabled} expanded={editingOption(zone.id, option.id)}
          onToggle={() => onEdit(editingOption(zone.id, option.id) ? null : { kind: "option", zoneId: zone.id, optionId: option.id })} />
        {editingOption(zone.id, option.id) && optionEditor(zone, option)}
      </li>)}</ul>
      {editingOption(zone.id, null) ? optionEditor(zone, null)
        : <Button type="button" variant="ghost" className="self-start max-md:min-h-touch" disabled={disabled} aria-label={t("deliveryZones.addOptionNamed", { name: zone.name })}
          onClick={() => onEdit({ kind: "option", zoneId: zone.id, optionId: null })}>{t("deliveryZones.addOption")}</Button>}
    </CardContent></Card>)}
    {editingZone(null) ? <Card className="min-w-0"><CardContent className="p-4">{zoneEditor(null)}</CardContent></Card> : addZone}
  </section>;
}
