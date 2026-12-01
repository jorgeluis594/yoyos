import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { socialPublicationLimits } from "@shared/social-publications";
import { Button } from "@core/app/components/ui/button";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Input } from "@core/app/components/ui/input";
import { cn } from "@core/app/lib/utils";
import type { ShownProduct } from "@core/src/features/social-publications/presentation/social-publication-draft";
import { productSearchLimit, type ProductSearch } from "@core/src/features/social-publications/presentation/use-product-search";

const root = "socialPublications.picker";

/** `search` comes from the form's `useProductSearch`; `chosen` is the form's chips, so unticking here and removing a chip are one action. */
type Props = Readonly<{
  search: ProductSearch; chosen: readonly ShownProduct[];
  onToggle: (product: ShownProduct, selected: boolean) => void; onClose: () => void; onCloseAutoFocus?: (event: Event) => void;
}>;

export function ShownProductsPicker({ search, chosen, onToggle, onClose, onCloseAutoFocus }: Props) {
  const { t } = useTranslation();
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const { open, close, products, text, status, total } = search;
  useEffect(() => { open(); return close; }, [open, close]);

  const chosenIds = new Set(chosen.map((product) => product.id));
  const atMaximum = chosen.length >= socialPublicationLimits.maxProducts;
  const failed = status === "error";
  const listShown = !failed && products.length > 0;
  const loadingFirst = (status === "loading" || status === "idle") && products.length === 0;
  const empty = !failed && !loadingFirst && products.length === 0;
  const query = text.trim();

  return <Dialog open onOpenChange={(next) => { if (!next) onClose(); }}>
    <DialogContent aria-describedby={undefined} closeLabel={t(`${root}.close`)} onCloseAutoFocus={onCloseAutoFocus}
      onOpenAutoFocus={(event) => { event.preventDefault(); inputRef.current?.focus(); }}
      className="top-0 left-0 grid h-dvh max-w-none translate-x-0 translate-y-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-none sm:top-1/2 sm:left-1/2 sm:h-[min(40rem,calc(100dvh-4rem))] sm:max-w-2xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[var(--radius-overlay)]">
      <DialogHeader><DialogTitle>{t(`${root}.title`)}</DialogTitle></DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={`${baseId}-search`} className="sr-only">{t(`${root}.searchLabel`)}</label>
        <Input id={`${baseId}-search`} ref={inputRef} type="search" autoComplete="off" placeholder={t(`${root}.searchLabel`)} value={text} onChange={(event) => search.setText(event.target.value)} />
        {atMaximum && <p className="text-sm text-muted-foreground">{t(`${root}.maxReached`, { count: socialPublicationLimits.maxProducts })}</p>}
      </div>
      <div className="min-h-0 overflow-x-hidden overflow-y-auto">
        {loadingFirst && <p className="py-6 text-center text-sm text-muted-foreground">{t(`${root}.searching`)}</p>}
        {failed && <div className="grid justify-items-center gap-3 py-6 text-center"><p role="alert">{t(`${root}.loadError`)}</p>
          <Button type="button" variant="outline" onClick={search.retry}>{t(`${root}.retry`)}</Button></div>}
        {empty && <p className="py-6 text-center font-medium">{query ? t(`${root}.noResults`, { query }) : t(`${root}.emptyCatalog`)}</p>}
        {listShown && <ul aria-busy={status === "loading"} className="grid grid-cols-[minmax(0,1fr)] gap-2">
          {products.map((product) => {
            const selected = chosenIds.has(product.id);
            const rowId = `${baseId}-${product.id}`;
            const note = product.hidden ? t(`${root}.hidden`) : product.activeVariantCount === 0 ? t(`${root}.noActiveVariants`) : null;
            const disabled = atMaximum && !selected;
            return <li key={product.id}>
              <label htmlFor={rowId} className={cn("flex min-h-touch cursor-pointer items-center gap-3 rounded-[var(--radius-control)] border p-3 has-focus-visible:ring-2 has-focus-visible:ring-ring", selected && "border-primary bg-accent", disabled && "cursor-not-allowed opacity-50")}>
                <Checkbox id={rowId} checked={selected} disabled={disabled} onCheckedChange={(next) => onToggle({ id: product.id, name: product.name }, next === true)} />
                {product.image ? <img src={product.image.url} alt="" className="size-10 shrink-0 rounded-md object-cover" /> : <span aria-hidden="true" className="size-10 shrink-0 rounded-md bg-muted" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{product.name}</span>
                  {note && <span className="block text-sm text-muted-foreground">{note}</span>}
                </span>
              </label>
            </li>;
          })}
        </ul>}
        {listShown && total > products.length && products.length >= productSearchLimit && <p className="pt-3 text-sm text-muted-foreground">{t(`${root}.showingFirst`, { count: products.length })}</p>}
      </div>
      <div className="flex items-center justify-end border-t pt-3">
        <Button type="button" onClick={onClose}>{chosen.length > 0 ? t(`${root}.done`, { count: chosen.length }) : t(`${root}.done`)}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
