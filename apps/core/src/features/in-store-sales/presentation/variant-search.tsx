import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { formatCurrency } from "@core/app/format-currency";
import { attributesLabel } from "@core/app/lib/variant-attributes-label";
import { searchVariantsRequest } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import type { SaleVariantJson, SearchJson } from "@core/src/features/in-store-sales/presentation/schemas";

/** Initial value, adjustable: the pause in typing before a search is sent. */
export const searchPauseMs = 250;

type Result = Readonly<{ query: string; found: SearchJson | null }>;
const noVariants: readonly SaleVariantJson[] = [];
const variantName = (variant: SaleVariantJson) => variant.productName;
const variantId = (variant: SaleVariantJson) => variant.variantId;

/**
 * «Escanea o busca por nombre o código»: one result per variant. ↓ ↑ move and Enter picks; Enter typed with nothing highlighted looks
 * the text up as a code, which covers slow readers and codes shorter than a burst.
 */
export function VariantSearch({ inputRef, onPick, onCode }: Readonly<{
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (variant: SaleVariantJson) => void;
  onCode: (code: string) => void;
}>) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(false);
  const query = text.trim();

  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(() => void searchVariantsRequest(query, controller.signal).then((found) => {
      if (!controller.signal.aborted) setResult({ query, found });
    }), searchPauseMs);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, attempt]);

  const current = result && result.query === query ? result : null;
  const variants = current?.found?.variants ?? noVariants;
  const listed = open && variants.length > 0;
  const clear = () => { setText(""); setResult(null); setOpen(false); setHighlighted(false); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || (listed && highlighted) || !query) return;
    event.preventDefault();
    clear();
    onCode(query);
  };
  const message = !query ? null : !current ? t("inStoreSale.search.searching") : !current.found ? t("inStoreSale.search.failed")
    : variants.length === 0 ? t("inStoreSale.search.empty", { query }) : current.found.hasMore ? t("inStoreSale.search.more", { count: variants.length }) : null;

  return <div className="flex min-w-0 flex-col gap-2">
    <label htmlFor="in-store-search" className="text-sm font-medium">{t("inStoreSale.search.label")}</label>
    <Combobox<SaleVariantJson> items={variants} filter={null} value={null} open={listed} inputValue={text}
      itemToStringLabel={variantName} itemToStringValue={variantId} onOpenChange={setOpen}
      onItemHighlighted={(variant) => setHighlighted(variant !== undefined)}
      // Only typing changes the text: picking or closing never writes a name into the field. Base UI also asks to empty it
      // (`input-clear`) when the list closes while the next search is pending; erasing by hand is an `input-change`.
      onInputValueChange={(next, details) => { if (details.reason === "input-change") { setOpen(true); setText(next); } }}
      onValueChange={(variant) => { if (!variant) return; clear(); onPick(variant); }}>
      <ComboboxInput ref={inputRef} id="in-store-search" showTrigger={false} autoComplete="off" onKeyDown={onKeyDown} />
      <ComboboxContent className="overflow-hidden">
        <ComboboxList aria-label={t("inStoreSale.search.results")} className="max-h-[min(20rem,calc(var(--available-height)-1rem))]">
          {(variant: SaleVariantJson) => <ComboboxItem key={variant.variantId} value={variant} className="min-h-11 shrink-0 cursor-pointer justify-between gap-3 px-2.5 hover:bg-muted">
            <span className="min-w-0">
              <span className="block truncate font-medium">{[variant.productName, attributesLabel(variant.variantAttributes)].filter(Boolean).join(" · ")}</span>
              <span className="block text-muted-foreground">{[variant.sku,
                variant.available >= 99 ? t("inStoreSale.search.stockMany") : t("inStoreSale.search.stock", { stock: variant.available })].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="shrink-0 font-semibold tabular-nums">{formatCurrency(variant.unitPrice.amount, variant.unitPrice.currency, i18n.language)}</span>
          </ComboboxItem>}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
    <div role="status" aria-live="polite" className="min-h-5 text-sm text-muted-foreground">{message}</div>
    {current && !current.found && <Button type="button" variant="outline" className="w-fit" onClick={() => { setResult(null); setAttempt((count) => count + 1); }}>{t("inStoreSale.search.retry")}</Button>}
  </div>;
}
