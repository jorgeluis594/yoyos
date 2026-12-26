import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from "@core/app/components/ui/combobox";
import { formatCurrency } from "@core/app/format-currency";
import { attributesLabel } from "@core/app/lib/variant-attributes-label";
import { variantSearchQuery } from "@core/src/features/in-store-sales/presentation/in-store-sale-client";
import type { SaleVariantJson } from "@core/src/features/in-store-sales/presentation/schemas";

/** Initial value, adjustable: the pause in typing before a search is sent. */
export const searchPauseMs = 250;

const noVariants: readonly SaleVariantJson[] = [];
const variantName = (variant: SaleVariantJson) => variant.productName;
const variantId = (variant: SaleVariantJson) => variant.variantId;

/**
 * «Escanea o busca por nombre o código»: one result per variant. ↓ ↑ move and Enter picks; Enter typed with nothing highlighted looks
 * the text up as a code, which covers slow readers and codes shorter than a burst.
 */
export function VariantSearch({ inputRef, onPick, onCode, branchId = null }: Readonly<{
  /** The branch whose warehouse the units are read from. */
  branchId?: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  onPick: (variant: SaleVariantJson) => void;
  onCode: (code: string) => void;
}>) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [asked, setAsked] = useState("");
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(false);
  const query = text.trim();

  useEffect(() => {
    if (!query || asked === query) return;
    const timer = setTimeout(() => setAsked(query), searchPauseMs);
    return () => clearTimeout(timer);
  }, [query, asked]);
  const search = useQuery({ ...variantSearchQuery(asked, branchId), enabled: asked !== "" });

  // Only the answer to the text on screen is shown; results already read stay through a failed re-read.
  const found = query && asked === query ? search.data : undefined;
  const failed = query !== "" && asked === query && !search.data && search.isError;
  const variants = found?.variants ?? noVariants;
  const listed = open && variants.length > 0;
  const clear = () => { setText(""); setAsked(""); setOpen(false); setHighlighted(false); };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing || (listed && highlighted) || !query) return;
    event.preventDefault();
    clear();
    onCode(query);
  };
  const message = !query ? null : failed ? t("inStoreSale.search.failed") : !found ? t("inStoreSale.search.searching")
    : variants.length === 0 ? t("inStoreSale.search.empty", { query }) : found.hasMore ? t("inStoreSale.search.more", { count: variants.length }) : null;

  return <div className="flex min-w-0 flex-col gap-2">
    <label htmlFor="in-store-search" className="text-sm font-medium">{t("inStoreSale.search.label")}</label>
    <Combobox<SaleVariantJson> items={variants} filter={null} value={null} open={listed} inputValue={text}
      itemToStringLabel={variantName} itemToStringValue={variantId} onOpenChange={setOpen}
      onItemHighlighted={(variant) => setHighlighted(variant !== undefined)}
      // Only typing changes the text: picking or closing never writes a name into the field. Base UI also asks to empty it
      // (`input-clear`) when the list closes while the next search is pending; erasing by hand is an `input-change`.
      onInputValueChange={(next, details) => {
        if (details.reason !== "input-change") return;
        setOpen(true);
        setText(next);
        // After a failure the next text is asked again, even one that ends as the failed one.
        if (!next.trim() || search.isError) setAsked("");
      }}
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
    {failed && <Button type="button" variant="outline" className="w-fit" onClick={() => void search.refetch()}>{t("inStoreSale.search.retry")}</Button>}
  </div>;
}
