import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ChevronRight, X } from "lucide-react";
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
  const table = <OptionCells product={product} phone={phone} samePrice={same} onAdd={add} />;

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

function OptionCells({ product, phone, samePrice, onAdd }: Readonly<{ product: CatalogProductJson; phone: boolean; samePrice: boolean; onAdd: (variant: SaleVariantJson) => void }>) {
  const { t, i18n } = useTranslation();
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const table = optionTable(product, chosen);
  if (!table) return null;
  const { steps, columns, rows, variantAt } = table;
  // Five sizes fit across a phone with «119.90» or «45»; the currency is in the title.
  const priceOf = ({ unitPrice }: SaleVariantJson) => {
    const price = formatCurrency(unitPrice.amount, unitPrice.currency, i18n.language);
    return phone ? price.replace(/^\D+/, "").replace(/[.,]00$/, "") : price;
  };
  const surface = phone ? "bg-background" : "bg-popover";
  const cell = (variant: SaleVariantJson | null, label: string | null) => {
    if (!variant) return <span className="grid h-15 min-w-11 md:min-w-19 place-items-center text-muted-foreground"><span aria-hidden="true">—</span><span className="sr-only">{t("inStoreSale.options.missing")}</span></span>;
    const soldOut = variant.available <= 0;
    return <Button type="button" variant="outline" data-variant-cell="" disabled={soldOut}
      aria-label={`${attributesLabel(variant.variantAttributes)}: ${soldOut ? t("inStoreSale.catalog.soldOut") : t("inStoreSale.catalog.stock", { stock: unitsText(variant.available) })}`}
      className={cn("h-15 w-full min-w-11 flex-col gap-0 px-0 md:min-w-19 md:px-4 border-input bg-card text-base dark:bg-card font-semibold tabular-nums", soldOut && "border-border bg-muted font-normal text-muted-foreground disabled:opacity-100 dark:border-border dark:bg-muted")}
      onClick={() => onAdd(variant)}>
      {label !== null && <span>{label}</span>}
      <span className={cn(label !== null && "text-sm font-normal text-muted-foreground")}>{unitsText(Math.max(0, variant.available))}</span>
      {!samePrice && <span className="text-xs font-normal max-md:tracking-tighter text-muted-foreground">{priceOf(variant)}</span>}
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
      : <WideTable edge={phone ? "from-background" : "from-popover"}><table className="w-max min-w-full border-separate border-spacing-x-1 border-spacing-y-2 text-sm md:border-spacing-x-2">
        <thead><tr><td className={cn("sticky left-0 z-10", surface)} />{columns.values.map((value) => <th key={value} scope="col" className="text-center font-semibold">{value}</th>)}</tr></thead>
        <tbody>{rows.values.map((row) => <tr key={row}>
          <th scope="row" className={cn("sticky left-0 z-10 max-w-20 pr-1 text-left font-normal break-words md:max-w-40 md:min-w-20 md:pr-2", surface)}>{row}</th>
          {columns.values.map((column) => <td key={column} className="p-0">{cell(variantAt(row, column), null)}</td>)}
        </tr>)}</tbody>
      </table></WideTable>}
    <p className="text-sm text-muted-foreground">{t("inStoreSale.options.units")}</p>
  </>;
}

/** A table wider than its box slides sideways under the names of its rows; the faded edge and its arrow say there are more columns. */
function WideTable({ edge, children }: Readonly<{ edge: string; children: ReactNode }>) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const look = () => { const it = box.current; if (it) setMore(it.scrollWidth - it.clientWidth - it.scrollLeft > 1); };
  useEffect(() => {
    look();
    window.addEventListener("resize", look);
    return () => window.removeEventListener("resize", look);
  });
  return <div className="relative -mx-1 shrink-0 md:-mx-2">
    <div ref={box} data-more={more} onScroll={look} className="overflow-x-auto">{children}</div>
    {more && <span aria-hidden="true" className={cn("pointer-events-none absolute inset-y-0 right-0 z-10 flex w-12 items-center justify-end bg-linear-to-l to-transparent", edge)}><ChevronRight className="size-6" /></span>}
  </div>;
}
