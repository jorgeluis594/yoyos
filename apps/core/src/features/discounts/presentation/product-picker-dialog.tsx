import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFetcher } from "react-router";
import { Badge } from "@core/app/components/ui/badge";
import { Button } from "@core/app/components/ui/button";
import { Combobox, ComboboxCheckboxItem, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxList } from "@core/app/components/ui/combobox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { SelectPortalContainer } from "@core/app/components/ui/select";
import type { PricedProduct } from "@core/src/features/products/domain/priced-product";

export type ProductSearchAnswer = Readonly<{ search: readonly PricedProduct[] | null }>;

const searchDelayMs = 300;
const sameProduct = (a: PricedProduct, b: PricedProduct) => a.id === b.id;
const nameOf = (product: PricedProduct) => product.name;

/** Search by name with multiple selection; it stays open until «Listo». An empty search lists the first products by name. */
export function ProductPickerDialog({ formPath, chosen, onChange, onClose }: Readonly<{
  formPath: string; chosen: readonly PricedProduct[]; onChange: (products: readonly PricedProduct[]) => void; onClose: () => void;
}>) {
  const { t } = useTranslation();
  const fetcher = useFetcher<ProductSearchAnswer>();
  const [text, setText] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  const { load } = fetcher;
  useEffect(() => {
    const timer = setTimeout(() => void load(`${formPath}?search=${encodeURIComponent(text.trim())}`), text === "" ? 0 : searchDelayMs);
    return () => clearTimeout(timer);
  }, [text, formPath, load]);

  const found = fetcher.data?.search ?? [];
  const failed = fetcher.data !== undefined && fetcher.data.search === null;
  const listed = [...found, ...(text.trim() === "" ? chosen.filter((product) => !found.some((other) => other.id === product.id)) : [])];
  const status = failed ? t("discounts.form.searchFailed") : fetcher.state !== "idle" || !fetcher.data ? t("discounts.form.searching") : t("discounts.form.noProducts");

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    {/* Escape closes the list first, and the dialog only with the list closed. */}
    <DialogContent className="sm:max-w-md" aria-describedby={undefined} onEscapeKeyDown={(event) => { if (listOpen) event.preventDefault(); }}>
      <div ref={setContent} className="grid gap-4">
        <DialogHeader><DialogTitle>{t("discounts.form.chooseProducts")}</DialogTitle></DialogHeader>
        <SelectPortalContainer.Provider value={content}>
          <Combobox multiple open={listOpen} onOpenChange={setListOpen} items={listed} filteredItems={listed} value={[...chosen]} onValueChange={onChange} isItemEqualToValue={sameProduct}
            itemToStringLabel={nameOf} inputValue={text} onInputValueChange={(next, details) => { if (details.reason !== "item-press") setText(next); }}>
            <ComboboxInput aria-label={t("discounts.form.searchProducts")} placeholder={t("discounts.form.searchProducts")} />
            <ComboboxContent>
              <ComboboxEmpty>{status}</ComboboxEmpty>
              <ComboboxList>{(product: PricedProduct) => <ComboboxCheckboxItem key={product.id} value={product}>
                <span className="min-w-0 flex-1 break-words">{product.name}</span>
                {product.hidden && <Badge variant="secondary">{t("discounts.form.hidden")}</Badge>}
              </ComboboxCheckboxItem>}</ComboboxList>
            </ComboboxContent>
          </Combobox>
        </SelectPortalContainer.Provider>
        <DialogFooter><Button type="button" onClick={onClose}>{t("discounts.form.done", { count: chosen.length })}</Button></DialogFooter>
      </div>
    </DialogContent>
  </Dialog>;
}
