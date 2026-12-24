import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Field, FieldDescription, FieldLabel } from "@core/app/components/ui/field";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { useTranslation } from "react-i18next";
import { agencyCatalogSchema, type CatalogAgencyContract } from "@shared/contracts/delivery-settings";
import { getPeruDistrict } from "@shared/peru-geography";
import { filterAgencies } from "@shared/agency-search";
import { requestJson } from "@core/app/lib/request";

const maxShown = 50;

export const describeAgency = (agency: CatalogAgencyContract) => `${agency.name} · ${agency.location.district} · ${agency.address}`;

type Courier = Readonly<{ courierId: string; name: string }>;

/** Only the enabled agencies of the asked courier, each in a district that exists. */
const catalogOf = (courierId: string) => agencyCatalogSchema.refine(({ agencies }) =>
  agencies.every(agency => agency.courierId === courierId && agency.enabled && getPeruDistrict(agency.location.districtCode)));

/** Chooses the catalog agencies of an agency option: the courier first, its catalog with a search box, and the chosen agencies below. */
export function AgencyPicker({ id, couriers, knownCouriers = [], known, value, onChange, onCourierChange, errorId }: Readonly<{
  id: string; couriers: readonly Courier[]; knownCouriers?: readonly Courier[]; known: readonly CatalogAgencyContract[]; value: readonly string[]; onChange: (agencyIds: string[]) => void;
  onCourierChange?: (courier: Courier, previous: Courier | undefined) => void; errorId?: string;
}>) {
  const { t } = useTranslation();
  // A saved option opens on the courier of its agencies, even when that courier left the catalog, so agencies of two couriers never mix.
  const savedCourierId = known.find(agency => value.includes(agency.id))?.courierId;
  const retired = savedCourierId && !couriers.some(courier => courier.courierId === savedCourierId)
    ? { courierId: savedCourierId, name: knownCouriers.find(courier => courier.courierId === savedCourierId)?.name ?? t("deliveryZones.retiredCourier") } : null;
  const [chosenCourierId, setCourierId] = useState(() => savedCourierId ?? couriers[0]?.courierId ?? "");
  const courierId = retired?.courierId ?? (couriers.some(courier => courier.courierId === chosenCourierId) ? chosenCourierId : couriers[0]?.courierId ?? "");
  const choices = retired ? [retired, ...couriers] : couriers;
  const browsable = retired === null;
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<ReadonlyMap<string, CatalogAgencyContract>>(new Map());
  const catalog = useQuery({
    queryKey: ["agency-catalog", courierId],
    enabled: courierId !== "" && browsable,
    queryFn: ({ signal }) => requestJson(`/api/delivery-settings/agency-catalog?courierId=${encodeURIComponent(courierId)}`, catalogOf(courierId), { signal }),
  });
  const agencies = catalog.data?.agencies;
  const details = new Map([...known, ...picked.values()].map(agency => [agency.id, agency] as const));
  // Options saved before the one-courier rule may mix couriers; their agencies stay as saved until a courier is chosen.
  const mixed = new Set(value.flatMap(agencyId => details.get(agencyId)?.courierId ?? [])).size > 1;
  const toggle = (agency: CatalogAgencyContract) => {
    if (value.includes(agency.id)) return onChange(value.filter(item => item !== agency.id));
    setPicked(previous => new Map(previous).set(agency.id, agency));
    onChange([...value, agency.id]);
  };
  const matches = agencies ? filterAgencies(agencies, query) : [];
  const chosen = value.length === 0 ? <FieldDescription id={`${id}-chosen`}>{t("deliveryZones.noAgencies")}</FieldDescription>
    : <ul id={`${id}-chosen`} className="flex flex-col divide-y divide-border rounded-[var(--radius-control)] border border-border">{value.map(agencyId => {
      const agency = details.get(agencyId);
      return <li key={agencyId} className="flex min-w-0 items-center justify-between gap-2 py-1 pl-3 pr-1 text-sm">
        <span className="min-w-0 break-words">{agency ? describeAgency(agency) : agencyId}{agency && !agency.enabled && ` · ${t("deliverySettings.inactive")}`}</span>
        <Button type="button" variant="ghost" className="shrink-0 max-md:min-h-touch" aria-label={t("deliveryZones.removeAgency", { name: agency?.name ?? agencyId })}
          onClick={() => onChange(value.filter(item => item !== agencyId))}>{t("deliveryZones.remove")}</Button>
      </li>;
    })}</ul>;
  if (choices.length === 0) return <div className="flex min-w-0 flex-col gap-2">{chosen}<FieldDescription>{t("deliveryZones.noCatalog")}</FieldDescription></div>;
  return <div className="flex min-w-0 flex-col gap-4">
    <Field><FieldLabel htmlFor={`${id}-courier`}>{t("deliveryZones.agencyCourier")}</FieldLabel>
      <Select value={courierId} onValueChange={next => {
        const courier = couriers.find(entry => entry.courierId === next);
        if (!courier) return;
        // An option ships with one courier: the agencies of the previous one are dropped.
        setCourierId(courier.courierId); setQuery("");
        onChange(value.filter(agencyId => details.get(agencyId)?.courierId === courier.courierId));
        onCourierChange?.(courier, choices.find(entry => entry.courierId === courierId));
      }} items={choices.map(courier => ({ value: courier.courierId, label: courier.name }))}>
        <SelectTrigger id={`${id}-courier`}><SelectValue /></SelectTrigger>
        <SelectContent>{choices.map(courier => <SelectItem key={courier.courierId} value={courier.courierId} disabled={courier === retired}>{courier.name}</SelectItem>)}</SelectContent>
      </Select>{retired && <FieldDescription>{t("deliveryZones.retiredCourierHint")}</FieldDescription>}
      {mixed && <FieldDescription>{t("deliveryZones.mixedCouriersHint")}</FieldDescription>}</Field>
    <div className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium">{t("deliveryZones.agencies", { count: value.length })}</p>
      {chosen}
    </div>
    {browsable && <Field><FieldLabel htmlFor={`${id}-search`}>{t("deliveryZones.searchAgencies")}</FieldLabel>
      <Input id={`${id}-search`} type="search" value={query} onChange={event => setQuery(event.target.value)} aria-invalid={errorId !== undefined} aria-describedby={errorId} /></Field>}
    {catalog.isFetching && !agencies && <FieldDescription role="status">{t("deliveryZones.loadingAgencies")}</FieldDescription>}
    {catalog.isError && !catalog.isFetching && !agencies && <div className="flex flex-col items-start gap-2"><Alert variant="destructive"><AlertDescription>{t("deliveryZones.agenciesError")}</AlertDescription></Alert>
      <Button type="button" variant="outline" onClick={() => void catalog.refetch()}>{t("deliveryZones.retryAgencies")}</Button></div>}
    {agencies && matches.length === 0 && <FieldDescription>{t("deliveryZones.noAgencyMatches")}</FieldDescription>}
    {matches.length > 0 && <ul className="flex max-h-72 flex-col overflow-y-auto rounded-[var(--radius-control)] border border-border px-3 py-1" aria-label={t("deliveryZones.agencyResults")}>{matches.slice(0, maxShown).map(agency =>
      <li key={agency.id}><Field orientation="horizontal" className="py-1.5">
        <Checkbox id={`${id}-agency-${agency.id}`} checked={value.includes(agency.id)} onCheckedChange={() => toggle(agency)} /><FieldLabel htmlFor={`${id}-agency-${agency.id}`} className="break-words font-normal">{describeAgency(agency)}</FieldLabel>
      </Field></li>)}</ul>}
    {matches.length > maxShown && <FieldDescription>{t("deliveryZones.moreAgencies", { count: matches.length - maxShown })}</FieldDescription>}
  </div>;
}
