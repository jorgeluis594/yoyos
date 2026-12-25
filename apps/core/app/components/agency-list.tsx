import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { filterAgencies } from "@shared/agency-search";
import type { AgencyLevelContract } from "@shared/contracts/delivery-dispatch";
import { splitAgencyAddress } from "@core/app/agency-address";
import { titleCase } from "@core/app/components/zone-entries";
import { FieldDescription, FieldError } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";

export type ListedAgency = Readonly<{ id: string; name: string; address: string; location: Readonly<{ district: string; province: string }> }>;

/** Above this many agencies the list offers a search. */
const searchableAbove = 8;

/**
 * The destination agencies of a district, in the given order. It says so when they come from the province or the department, and searches by name,
 * address and district. A chosen agency stays chosen while the search hides it.
 */
export function AgencyList<Agency extends ListedAgency>({ id, agencies, value, onChange, level = "district", buyerDistrict, detail, aside, error, disabled = false }: Readonly<{
  id: string; agencies: readonly Agency[]; value: string; onChange: (agencyId: string) => void;
  level?: AgencyLevelContract; buyerDistrict: Readonly<{ district: string; province: string; department: string }>;
  /** A line under the address, and what goes on the right of the row. */
  detail?: (agency: Agency) => ReactNode; aside?: (agency: Agency) => ReactNode;
  error?: string; disabled?: boolean;
}>) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const searchable = agencies.length > searchableAbove;
  const shown = searchable ? filterAgencies(agencies, query) : agencies;
  const list = useVisibleRows(shown.length, value);
  return <div className="flex min-w-0 flex-col gap-2">
    {level !== "district" && <p role="status" className="rounded-[var(--radius-control)] bg-muted p-4 text-sm text-muted-foreground">{t(`agencyList.${level}`, buyerDistrict)}</p>}
    <span id={`${id}-label`} data-slot="label" className="text-sm font-medium">{t("agencyList.label")}</span>
    {searchable && <Input type="search" value={query} disabled={disabled} aria-label={t("agencyList.search", { count: agencies.length })}
      placeholder={t("agencyList.search", { count: agencies.length })} onChange={event => setQuery(event.target.value)} />}
    {shown.length === 0 ? <FieldDescription role="status">{t("agencyList.noMatches")}</FieldDescription>
      // `relative` keeps the hidden inputs of the rows inside the scrolling group; without it they lengthen the page.
      : <RadioGroup ref={list} value={value} onValueChange={onChange} disabled={disabled} aria-labelledby={`${id}-label`} aria-describedby={error ? `${id}-error` : undefined}
        data-store-part="option-group" data-scrollable={shown.length > visibleRows ? "" : undefined}
        className="relative flex flex-col gap-0 divide-y overflow-hidden rounded-[var(--radius-control)] border border-input data-[scrollable]:overflow-y-auto data-[scrollable]:overscroll-contain">
        {shown.map(agency => <label key={agency.id} data-store-part="option" className="flex min-h-12 shrink-0 cursor-pointer items-start gap-3 px-4 py-3 transition-colors has-[[data-state=checked]]:bg-accent has-[[data-state=checked]]:text-accent-foreground">
          <RadioGroupItem value={agency.id} aria-invalid={error ? true : undefined} className="mt-1" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium break-words">{agency.name}</span>
            <span className="text-sm font-normal break-words">{splitAgencyAddress(agency.address).street} · {titleCase(agency.location.district)}</span>
            {detail && <span className="text-sm font-normal text-muted-foreground">{detail(agency)}</span>}
          </span>
          {aside && <span className="flex shrink-0 flex-col items-end text-right">{aside(agency)}</span>}
        </label>)}
      </RadioGroup>}
    {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
  </div>;
}

const visibleRows = 3;
/** Part of the next row left in view under the visible ones, so the list reads as «there is more» without a confusing half row. */
const peek = 28;

/** Caps the list at three whole rows plus a peek of the fourth, scrolling inside the group; rows differ in height, so it measures them.
 * The chosen agency is scrolled into view inside the list (never the page) when it is outside it. */
function useVisibleRows(count: number, selected: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (count <= visibleRows) { element.style.maxHeight = ""; return; }
    const measure = () => {
      const next = element.querySelectorAll<HTMLElement>("[data-store-part=option]")[visibleRows];
      const top = next ? next.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop : 0;
      element.style.maxHeight = top > 0 ? `${top + peek}px` : "";
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element.firstElementChild ?? element);
    return () => observer?.disconnect();
  }, [count]);
  useLayoutEffect(() => {
    const element = ref.current;
    const option = element?.querySelector<HTMLElement>("[data-state=checked]")?.closest("label");
    if (!element || !option || count <= visibleRows) return;
    const offset = option.getBoundingClientRect().top - element.getBoundingClientRect().top;
    if (offset < 0 || offset + option.offsetHeight > element.clientHeight) element.scrollTop += offset;
  }, [count, selected]);
  return ref;
}
