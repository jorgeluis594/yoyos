import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Minus, Plus, Trash2 } from "lucide-react";
import { maxOrderLineQuantity } from "@shared/orders-edit";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { formatCurrency } from "@core/app/format-currency";
import { attributesLabel } from "@core/app/lib/variant-attributes-label";
import { amountOf, shortageOf, unitPriceOf, type SaleAction, type SaleLine } from "@core/src/features/in-store-sales/presentation/sale-state";

const quantityOf = (text: string): number | null => /^\d{1,4}$/.test(text) && Number(text) >= 1 && Number(text) <= maxOrderLineQuantity ? Number(text) : null;

/** The typed quantity is kept while it is being written; a change from elsewhere (a scan, − or +) takes its place. */
function Quantity({ line, label, onChange }: Readonly<{ line: SaleLine; label: string; onChange: (quantity: number) => void }>) {
  const [draft, setDraft] = useState<Readonly<{ text: string; quantity: number }> | null>(null);
  return <Input className="w-16 text-center tabular-nums" inputMode="numeric" aria-label={label}
    value={draft && draft.quantity === line.quantity ? draft.text : String(line.quantity)} onBlur={() => setDraft(null)}
    onChange={(event) => {
      const text = event.target.value;
      const quantity = quantityOf(text);
      setDraft({ text, quantity: quantity ?? line.quantity });
      if (quantity !== null) onChange(quantity);
    }} />;
}

export function SaleLines({ lines, dispatch }: Readonly<{ lines: readonly SaleLine[]; dispatch: (action: SaleAction) => void }>) {
  const { t, i18n } = useTranslation();
  const money = ({ amount, currency }: Readonly<{ amount: number; currency: string }>) => formatCurrency(amount, currency, i18n.language);
  if (lines.length === 0) return <p className="py-8 text-center text-muted-foreground">{t("inStoreSale.lines.empty")}</p>;
  return <ul className="flex flex-col divide-y" aria-label={t("inStoreSale.lines.title")}>
    {lines.map((line) => {
      const { variantId, productName, variantAttributes } = line.variant;
      const name = [productName, attributesLabel(variantAttributes)].filter(Boolean).join(" · ");
      const short = shortageOf(line);
      const quantity = (next: number) => dispatch({ type: "quantity", variantId, quantity: next });
      return <li key={variantId} data-variant={variantId} className="flex flex-col gap-2 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="font-medium break-words">{name}</p>
            <p className="text-sm text-muted-foreground tabular-nums">{t("inStoreSale.lines.unitPrice", { price: money(unitPriceOf(line)) })}</p>
          </div>
          <span className="shrink-0 font-semibold tabular-nums">{money(amountOf(line))}</span>
        </div>
        <div className="flex items-center gap-2">
          <Button type="button" variant="outline" size="icon" className="min-h-touch min-w-touch" aria-label={t("inStoreSale.lines.less", { name })}
            disabled={line.quantity <= 1} onClick={() => quantity(line.quantity - 1)}><Minus aria-hidden="true" /></Button>
          <Quantity line={line} label={t("inStoreSale.lines.quantity", { name })} onChange={quantity} />
          <Button type="button" variant="outline" size="icon" className="min-h-touch min-w-touch" aria-label={t("inStoreSale.lines.more", { name })}
            disabled={line.quantity >= maxOrderLineQuantity} onClick={() => quantity(line.quantity + 1)}><Plus aria-hidden="true" /></Button>
          <Button type="button" variant="ghost" size="icon" className="ml-auto min-h-touch min-w-touch" aria-label={t("inStoreSale.lines.remove", { name })}
            onClick={() => dispatch({ type: "remove", variantId })}><Trash2 aria-hidden="true" /></Button>
        </div>
        {line.quantity >= maxOrderLineQuantity && <p className="text-sm text-muted-foreground">{t("inStoreSale.lines.maxQuantity", { max: maxOrderLineQuantity })}</p>}
        {line.unavailable && <p role="alert" className="text-sm text-destructive">{t("inStoreSale.lines.unavailable", { name })}</p>}
        {!line.unavailable && short !== null && <p role="alert" className="text-sm text-destructive">{t("inStoreSale.lines.short", { count: short })}</p>}
      </li>;
    })}
  </ul>;
}
