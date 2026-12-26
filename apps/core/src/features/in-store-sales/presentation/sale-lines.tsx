import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Minus, Plus, Trash2 } from "lucide-react";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { formatCurrency } from "@core/app/format-currency";
import { cn } from "@core/app/lib/utils";
import { attributesLabel } from "@core/app/lib/variant-attributes-label";
import { ProductPhoto } from "@core/src/features/in-store-sales/presentation/product-photo";
import { amountOf, shortageOf, unitPriceOf, type SaleAction, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";

const quantityOf = (text: string): number | null => /^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= maxOrderLineQuantity ? Number(text) : null;

/** The typed quantity is kept while it is being written; a change from elsewhere (a scan, − or +) takes its place. */
function Quantity({ line, label, onChange }: Readonly<{ line: SaleLine; label: string; onChange: (quantity: number) => void }>) {
  const [draft, setDraft] = useState<Readonly<{ text: string; quantity: number }> | null>(null);
  return <Input className="h-11 w-11 rounded-none border-y-0 bg-transparent px-1 text-center font-medium tabular-nums focus-visible:relative focus-visible:z-10" inputMode="numeric" aria-label={label}
    value={draft && draft.quantity === line.quantity ? draft.text : String(line.quantity)} onBlur={() => setDraft(null)}
    onChange={(event) => {
      const text = event.target.value;
      const quantity = quantityOf(text);
      setDraft({ text, quantity: quantity ?? line.quantity });
      if (quantity !== null) onChange(quantity);
    }} />;
}

const cell = "h-11 min-h-11 w-11 min-w-11! rounded-none focus-visible:z-10 focus-visible:ring-offset-0";

export function SaleLines({ lines, added, dispatch }: Readonly<{
  lines: readonly SaleLine[];
  /** The line of the last product added, marked for a moment; each addition is a new object. */
  added: Readonly<{ variantId: string }> | null;
  /** `null` while the sale is being charged: it is only read. */
  dispatch: ((action: SaleAction) => void) | null;
}>) {
  const { t, i18n } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { if (added && list.current) list.current.scrollTop = 0; }, [added]);
  const money = ({ amount, currency }: Readonly<{ amount: number; currency: string }>) => formatCurrency(amount, currency, i18n.language);
  if (lines.length === 0) return <p className="flex-1 px-4 py-8 text-center text-muted-foreground">{t("inStoreSale.lines.empty")}</p>;
  return <ul ref={list} className="min-h-0 flex-1 overflow-y-auto" aria-label={t("inStoreSale.lines.title")}>
    {lines.map((line) => {
      const { variantId, productName, variantAttributes, imageUrl } = line.variant;
      const options = attributesLabel(variantAttributes);
      const name = [productName, options].filter(Boolean).join(" · ");
      const short = shortageOf(line);
      const quantity = (next: number) => dispatch?.({ type: "quantity", variantId, quantity: next });
      const each = line.quantity > 1 ? t("inStoreSale.lines.unitPrice", { price: money(unitPriceOf(line)) }) : null;
      const details = [options, dispatch ? null : t("inStoreSale.lines.units", { count: line.quantity }), each].filter(Boolean).join(" · ");
      return <li key={variantId} data-variant={variantId} className={cn("flex flex-col gap-2 border-b px-4 py-3 transition-colors duration-500 motion-reduce:transition-none", dispatch && added?.variantId === variantId && "bg-accent/40")}>
        <div className="flex items-center gap-3">
          <ProductPhoto name={productName} url={imageUrl} className="h-14 w-12 rounded-sm" />
          <div className="min-w-0 flex-1">
            <p className="font-medium break-words">{productName}</p>
            {details && <p className="text-sm break-words text-muted-foreground tabular-nums">{details}</p>}
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="font-semibold tabular-nums">{money(amountOf(line))}</span>
            {dispatch && <div className="flex overflow-hidden rounded-sm border border-input">
              {line.quantity <= 1
                ? <Button type="button" variant="ghost" size="icon" className={cell} aria-label={t("inStoreSale.lines.remove", { name })} onClick={() => dispatch({ type: "remove", variantId })}><Trash2 aria-hidden="true" /></Button>
                : <Button type="button" variant="ghost" size="icon" className={cell} aria-label={t("inStoreSale.lines.less", { name })} onClick={() => quantity(line.quantity - 1)}><Minus aria-hidden="true" /></Button>}
              <Quantity line={line} label={t("inStoreSale.lines.quantity", { name })} onChange={quantity} />
              <Button type="button" variant="ghost" size="icon" className={cell} aria-label={t("inStoreSale.lines.more", { name })}
                disabled={line.quantity >= maxOrderLineQuantity} onClick={() => quantity(line.quantity + 1)}><Plus aria-hidden="true" /></Button>
            </div>}
          </div>
        </div>
        {line.quantity >= maxOrderLineQuantity && <p className="text-sm text-muted-foreground">{t("inStoreSale.lines.maxQuantity", { max: maxOrderLineQuantity })}</p>}
        {line.unavailable && <p role="alert" className="text-sm text-destructive">{t("inStoreSale.lines.unavailable", { name })}</p>}
        {!line.unavailable && short !== null && <p role="alert" className="text-sm text-destructive">{t("inStoreSale.lines.short", { count: short })}</p>}
      </li>;
    })}
  </ul>;
}
