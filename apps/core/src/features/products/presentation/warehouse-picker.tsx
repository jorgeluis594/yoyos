import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxItem, ComboboxList, ComboboxSearch, ComboboxTrigger } from "@core/app/components/ui/combobox";
import { matchesLocation } from "@core/app/components/ui/location-combobox";
import { Skeleton } from "@core/app/components/ui/skeleton";
import type { WarehouseOption } from "@core/src/features/products/presentation/warehouse-select";
import { unitsOf, useWarehouseStock } from "@core/src/features/products/presentation/warehouse-stock";

/** `id: null` is «Todos los almacenes». */
type Choice = Readonly<{ id: string | null; name: string }>;
const nameOf = (choice: Choice) => choice.name;
const keyOf = (choice: Choice) => choice.id ?? "all";
const sameChoice = (a: Choice, b: Choice) => a.id === b.id;
const matches = (choice: Choice, query: string) => matchesLocation(choice.name, query);

type Props = Readonly<{
  id: string;
  options: readonly WarehouseOption[];
  value: string | null;
  onChange: (warehouseId: string | null) => void;
  /** The saved variants whose units each warehouse shows; absent on a product that is not saved, which offers no «Todos los almacenes» and no figures. */
  countedIds?: readonly string[];
  disabled?: boolean;
}>;

/** Whose units the product shows: one control of the same size for 2 warehouses or 20, with their units, a search and a scroll. */
export function WarehousePicker({ id, options, value, onChange, countedIds, disabled }: Props) {
  const { t } = useTranslation();
  const errorId = useId();
  const stock = useWarehouseStock();
  const all: Choice = { id: null, name: t("warehouseStock.all") };
  const choices = countedIds ? [all, ...options] : options;
  const chosen = choices.find((choice) => choice.id === value) ?? null;
  const failed = countedIds !== undefined && stock?.failed === true;
  const failure = <><p>{t("warehouseStock.loadError")}</p>
    <Button type="button" variant="outline" size="sm" onClick={stock?.retry}>{t("warehouseStock.retry")}</Button></>;
  // The column does not grow with the name: a long one is cut with an ellipsis.
  return <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
    <Combobox<Choice> items={choices} value={chosen} disabled={disabled} autoHighlight filter={matches}
      itemToStringLabel={nameOf} itemToStringValue={keyOf} isItemEqualToValue={sameChoice}
      onValueChange={(choice) => { if (choice && choice.id !== value) onChange(choice.id); }}>
      <ComboboxTrigger id={id} className="gap-1 pr-2" aria-label={`${t("warehouseStock.warehouse")}: ${chosen?.name ?? t("warehouseStock.choose")}`} aria-describedby={failed ? errorId : undefined}>
        {chosen?.name ?? t("warehouseStock.choose")}</ComboboxTrigger>
      <ComboboxContent align="start" className="w-max max-w-[min(20rem,var(--available-width))] min-w-(--anchor-width) overflow-hidden">
        <ComboboxSearch aria-label={t("warehouseStock.search")} placeholder={t("warehouseStock.search")} />
        {failed && <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2 text-sm">{failure}</div>}
        <ComboboxEmpty>{t("warehouseStock.noMatch")}</ComboboxEmpty>
        <ComboboxList aria-label={t("warehouseStock.warehouse")}>{(choice: Choice) => {
          const units = countedIds && unitsOf(stock?.data, countedIds, choice.id);
          // Without their figure one warehouse or all of them cannot be shown, so they cannot be chosen: a 0 would look like a count.
          return <ComboboxItem key={keyOf(choice)} value={choice} disabled={countedIds !== undefined && units === undefined} className="justify-between gap-4">
            <span className="min-w-0 break-words">{choice.name}</span>
            {units !== undefined ? <span className="text-muted-foreground tabular-nums">{units}</span> : countedIds && !failed && <Skeleton className="h-4 w-8" />}
          </ComboboxItem>;
        }}</ComboboxList>
      </ComboboxContent>
    </Combobox>
    {failed && <div id={errorId} role="alert" className="flex flex-wrap items-center gap-2 text-sm">{failure}</div>}
  </div>;
}
