import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { Button } from "@core/app/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@core/app/components/ui/popover";
import { Sheet, SheetContent } from "@core/app/components/ui/sheet";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import { formatCurrency } from "@core/app/format-currency";
import { attributesLabel } from "@core/app/lib/variant-attributes-label";
import { cn } from "@core/app/lib/utils";
import { optionTable } from "@core/src/features/in-store-sales/presentation/option-table";
import { priceRange, unitsText } from "@core/src/features/in-store-sales/presentation/catalog-product";
import { choiceClass } from "@core/src/features/in-store-sales/presentation/choice-class";
import type { CatalogProductJson, SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";

export type OpenProduct = Readonly<{ product: CatalogProductJson; card: HTMLElement }>;

/** The combinations of a product with their units: one tap adds. Beside its card, or from the bottom on a phone. */
export function ProductOptions({ open, phone, onAdd, onClose }: Readonly<{
  open: OpenProduct; phone: boolean; onAdd: (variant: SaleVariantJson) => void; onClose: () => void;
}>) {
  const { t, i18n } = useTranslation();
  const added = useRef(false);
  const { product, card } = open;
  const { from, same } = priceRange(product.variants);
  const price = formatCurrency(from.amount, from.currency, i18n.language);
  const priced = same ? price : t("inStoreSale.catalog.from", { price });
  const add = (variant: SaleVariantJson) => { added.current = true; onAdd(variant); };
  const focusFirst = (event: Event) => {
    event.preventDefault();
    const content = event.target as HTMLElement;
    (content.querySelector<HTMLElement>("[data-variant-cell]:not(:disabled)") ?? content).focus();
  };
  // Without a choice the focus goes back to the card; after one it stays in the search, where there is a keyboard.
  const focusBack = (event: Event) => { event.preventDefault(); if (!added.current || document.activeElement === document.body) card.focus({ preventScroll: true }); };
  const table = <OptionCells product={product} samePrice={same} onAdd={add} />;

  if (phone) return <Sheet open onOpenChange={(next) => { if (!next) onClose(); }}>
    <SheetContent side="bottom" title={product.name} description={priced} onOpenAutoFocus={focusFirst} onCloseAutoFocus={focusBack}>
      <div className="flex min-h-0 flex-col gap-3 overflow-auto p-4">{table}</div>
    </SheetContent>
  </Sheet>;
  return <Popover open onOpenChange={(next) => { if (!next) onClose(); }}>
    <PopoverAnchor virtualRef={{ current: card }} />
    <PopoverContent aria-label={product.name} collisionPadding={8} onOpenAutoFocus={focusFirst} onCloseAutoFocus={focusBack}
      // The card itself closes the box with its own tap.
      onInteractOutside={(event) => { if (card.contains(event.target as Node)) event.preventDefault(); }}
      className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[min(40rem,calc(100vw-2rem))] min-w-72 rounded-lg p-4">
      <div className="flex items-center justify-between gap-4">
        <p className="min-w-0 text-lg font-semibold break-words">{product.name} · <span className="tabular-nums">{priced}</span></p>
        <Button type="button" variant="ghost" size="icon" className="-my-2 -mr-2 min-h-touch min-w-touch" aria-label={t("common.close")} onClick={onClose}><X aria-hidden="true" className="size-5" /></Button>
      </div>
      <div className="flex min-h-0 flex-col gap-3 overflow-auto">{table}</div>
    </PopoverContent>
  </Popover>;
}

function OptionCells({ product, samePrice, onAdd }: Readonly<{ product: CatalogProductJson; samePrice: boolean; onAdd: (variant: SaleVariantJson) => void }>) {
  const { t, i18n } = useTranslation();
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const table = optionTable(product, chosen);
  if (!table) return null;
  const { steps, columns, rows, variantAt } = table;
  const cell = (variant: SaleVariantJson | null, label: string | null) => {
    if (!variant) return <span className="grid h-15 min-w-19 place-items-center text-muted-foreground"><span aria-hidden="true">—</span><span className="sr-only">{t("inStoreSale.options.missing")}</span></span>;
    const soldOut = variant.available <= 0;
    return <Button type="button" variant="outline" data-variant-cell="" disabled={soldOut}
      aria-label={`${attributesLabel(variant.variantAttributes)}: ${soldOut ? t("inStoreSale.catalog.soldOut") : t("inStoreSale.catalog.stock", { stock: unitsText(variant.available) })}`}
      className={cn("h-15 w-full min-w-19 flex-col gap-0 border-input bg-card text-base dark:bg-card font-semibold tabular-nums", soldOut && "border-border bg-muted font-normal text-muted-foreground disabled:opacity-100 dark:border-border dark:bg-muted")}
      onClick={() => onAdd(variant)}>
      {label !== null && <span>{label}</span>}
      <span className={cn(label !== null && "text-sm font-normal text-muted-foreground")}>{unitsText(Math.max(0, variant.available))}</span>
      {!samePrice && <span className="text-xs font-normal text-muted-foreground">{formatCurrency(variant.unitPrice.amount, variant.unitPrice.currency, i18n.language)}</span>}
    </Button>;
  };
  return <>
    {steps.map((step) => <div key={step.name} className="flex flex-col gap-1.5">
      <p className="text-sm font-medium">{step.name}</p>
      <ToggleGroup type="single" className="w-full flex-wrap" aria-label={step.name} value={step.chosen}
        onValueChange={(value) => { if (value) setChosen({ ...chosen, [step.name]: value }); }}>
        {step.values.map((value) => <ToggleGroupItem key={value} value={value} className={cn(choiceClass, "min-h-touch px-4")}>{value}</ToggleGroupItem>)}
      </ToggleGroup>
    </div>)}
    {columns === null
      ? <div className="flex flex-wrap gap-2">{rows.values.map((value) => <div key={value} className="min-w-19">{cell(variantAt(value, null), value)}</div>)}</div>
      : <table className="w-max min-w-full border-separate border-spacing-x-2 border-spacing-y-2 -mx-2 text-sm">
        <thead><tr><td />{columns.values.map((value) => <th key={value} scope="col" className="text-center font-semibold">{value}</th>)}</tr></thead>
        <tbody>{rows.values.map((row) => <tr key={row}>
          <th scope="row" className="max-w-40 min-w-20 pr-2 text-left font-normal break-words">{row}</th>
          {columns.values.map((column) => <td key={column} className="p-0">{cell(variantAt(row, column), null)}</td>)}
        </tr>)}</tbody>
      </table>}
    <p className="text-sm text-muted-foreground">{t("inStoreSale.options.units")}</p>
  </>;
}
