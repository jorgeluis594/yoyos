import { forwardRef, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "lucide-react";
import type { TFunction } from "i18next";
import { Button } from "@core/app/components/ui/button";
import { FieldError } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { Sheet, SheetContent } from "@core/app/components/ui/sheet";
import { formatCurrency } from "@core/app/format-currency";
import type { EditorTier } from "@shared/product-variants";
import { maxVolumeUnitPrice, volumePriceLimits, type VolumePriceIssue } from "@shared/volume-prices";
import { checkTierRows, emptyTierRow, tierRowsOf, type TierConflict, type TierRow } from "@core/src/features/products/presentation/product-editor-model";
import { ConfirmDialog } from "@core/src/features/products/presentation/variant-dialogs";

/** The hint appears from the first minimum above what the catalog and the chat can ask for. */
const catalogLimit = 99;
type Field = "minQuantity" | "unitPrice";
const focusKey = (index: number, field: Field) => `${index}:${field}`;

/** «Debe ser mayor que el precio desde 10 unidades (S/ 8.00).», built from the tier core or the form checked against. */
export function salePriceBelowTierText(t: TFunction, language: string, currency: string, conflict: TierConflict): string {
  return t("volumePrices.salePriceBelowTier", { minQuantity: conflict.minQuantity, amount: formatCurrency(conflict.minimum, currency, language) });
}

function issueText(t: TFunction, language: string, currency: string, issue: VolumePriceIssue, row: TierRow | undefined): string {
  const money = (amount: number) => formatCurrency(amount, currency, language);
  switch (issue.reason) {
    case "REQUIRED": return t("volumePrices.required");
    case "INVALID_MIN_QUANTITY": {
      const typed = Number(row?.minQuantity);
      return Number.isFinite(typed) && typed < volumePriceLimits.minQuantity ? t("volumePrices.minQuantityLow") : t("volumePrices.minQuantityInvalid", { max: volumePriceLimits.maxQuantity.toLocaleString("en-US") });
    }
    case "DUPLICATE_MIN_QUANTITY": return t("volumePrices.duplicate", { minQuantity: Number(row?.minQuantity) });
    case "INVALID_PRICE": return t("volumePrices.priceInvalid", { max: maxVolumeUnitPrice.toLocaleString("en-US", { minimumFractionDigits: 2 }) });
    case "INVALID_PRECISION": return t("volumePrices.priceDecimals");
    case "NOT_BELOW_SALE_PRICE": return t("volumePrices.notBelowSale", { amount: money(issue.reference?.unitPrice ?? 0) });
    case "NOT_DECREASING": return t("volumePrices.notDecreasing", { minQuantity: issue.reference?.minQuantity ?? 0, amount: money(issue.reference?.unitPrice ?? 0) });
    case "TOO_MANY_VOLUME_PRICES": return t("volumePrices.tooMany", { count: volumePriceLimits.maxTiers });
  }
}

export type TierEditor = Readonly<{
  rows: readonly TierRow[];
  errors: Readonly<Record<string, string>>;
  /** What assistive technology hears once: a removed row or the maximum reached. */
  announcement: string;
  dirty: boolean;
  atMaximum: boolean;
  update: (index: number, field: Field, text: string) => void;
  add: () => void;
  remove: (index: number) => void;
  /** Checks the rows; the tiers to apply when they are valid, otherwise null with the errors shown and the first one focused. */
  validate: () => readonly EditorTier[] | null;
  register: (key: string) => (element: HTMLElement | null) => void;
}>;

/** The rows of one open panel or dialog view. Mount it when the editor opens: it starts from the tiers it is given. */
export function useTierEditor({ tiers, salePrice, currency }: Readonly<{ tiers: readonly EditorTier[]; salePrice: number | null; currency: string }>): TierEditor {
  const { t, i18n } = useTranslation();
  const [initial] = useState(() => JSON.stringify(tierRowsOf(tiers)));
  const [rows, setRows] = useState<readonly TierRow[]>(() => tierRowsOf(tiers));
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [announcement, setAnnouncement] = useState("");
  const [target, setTarget] = useState<Readonly<{ key: string; n: number }> | null>(null);
  const elements = useRef(new Map<string, HTMLElement>());
  const requested = useRef(false);
  const request = (key: string) => { requested.current = true; setTarget((current) => ({ key, n: (current?.n ?? 0) + 1 })); };

  useEffect(() => {
    // Opening focuses the first Desde after the dialog has taken focus itself, unless the seller already acted.
    const first = window.setTimeout(() => { if (!requested.current) elements.current.get(focusKey(0, "minQuantity"))?.focus(); }, 0);
    return () => window.clearTimeout(first);
  }, []);
  useEffect(() => { if (target) elements.current.get(target.key)?.focus(); }, [target]);

  const forgetErrors = (index: number, field: Field) => setErrors((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== focusKey(index, field))));

  return {
    rows, errors, announcement, dirty: JSON.stringify(rows) !== initial, atMaximum: rows.length >= volumePriceLimits.maxTiers,
    update: (index, field, text) => { setRows((current) => current.map((row, position) => position === index ? { ...row, [field]: text } : row)); forgetErrors(index, field); },
    add: () => {
      if (rows.length >= volumePriceLimits.maxTiers) return;
      setRows([...rows, emptyTierRow]);
      request(focusKey(rows.length, "minQuantity"));
      if (rows.length + 1 === volumePriceLimits.maxTiers) setAnnouncement(t("volumePrices.maxTiers", { count: volumePriceLimits.maxTiers }));
    },
    remove: (index) => {
      setRows(rows.filter((_, position) => position !== index));
      setErrors({});
      setAnnouncement(t("volumePrices.removed", { number: index + 1 }));
      request(index < rows.length - 1 ? focusKey(index, "minQuantity") : "add");
    },
    validate: () => {
      const check = checkTierRows(rows, salePrice);
      if (check.tiers) { setErrors({}); return check.tiers; }
      const found: Record<string, string> = {};
      for (const issue of check.issues) {
        if (issue.tierIndex === null || issue.field === null) continue;
        found[focusKey(issue.tierIndex, issue.field)] ??= issueText(t, i18n.language, currency, issue, rows[issue.tierIndex]);
      }
      setErrors(found);
      const first = check.issues.find((issue) => issue.tierIndex !== null && issue.field !== null);
      if (first && first.tierIndex !== null && first.field !== null) request(focusKey(first.tierIndex, first.field));
      return null;
    },
    register: (key) => (element) => { if (element) elements.current.set(key, element); else elements.current.delete(key); },
  };
}

/** The rows with their help, reference, hints and the add button; shared by the side panel and the dialog view of a new variant. */
export function VolumePricesRows({ editor, salePrice, currency, showHelp = true }: Readonly<{ editor: TierEditor; salePrice: number | null; currency: string; showHelp?: boolean }>) {
  const { t, i18n } = useTranslation();
  const symbol = formatCurrency(0, currency, i18n.language).replace(/[\d.,\s\u00a0]/g, "");
  return <div className="grid gap-4">
    {showHelp && <p className="text-sm text-muted-foreground">{t("volumePrices.help")}</p>}
    <p className="text-sm font-medium">{salePrice === null ? t("volumePrices.referenceMissing") : t("volumePrices.reference", { amount: formatCurrency(salePrice, currency, i18n.language) })}</p>
    {editor.rows.length === 0 && <p className="text-sm text-muted-foreground">{t("volumePrices.empty")}</p>}
    {editor.rows.map((row, index) => {
      const number = index + 1;
      const minError = editor.errors[focusKey(index, "minQuantity")];
      const priceError = editor.errors[focusKey(index, "unitPrice")];
      const aboveCatalog = Number(row.minQuantity) > catalogLimit;
      return <div key={index} className="grid gap-1.5">
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2">
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground" aria-hidden="true">{t("volumePrices.from")}</span>
            <div className="flex items-center gap-1.5">
              <Input ref={editor.register(focusKey(index, "minQuantity"))} type="text" inputMode="numeric" value={row.minQuantity} onChange={(event) => editor.update(index, "minQuantity", event.target.value)}
                aria-label={t("volumePrices.fromRow", { number })} aria-invalid={minError ? true : undefined} aria-describedby={minError ? `tier-${index}-min-error` : undefined} />
              <span className="text-xs text-muted-foreground">{t("volumePrices.units")}</span>
            </div>
          </div>
          <div className="grid gap-1">
            <span className="text-xs text-muted-foreground" aria-hidden="true">{t("volumePrices.price")}</span>
            <div className="flex items-center gap-1.5">
              <span className="text-sm text-muted-foreground" aria-hidden="true">{symbol}</span>
              <Input ref={editor.register(focusKey(index, "unitPrice"))} type="text" inputMode="decimal" value={row.unitPrice} onChange={(event) => editor.update(index, "unitPrice", event.target.value)}
                aria-label={t("volumePrices.priceRow", { number })} aria-invalid={priceError ? true : undefined} aria-describedby={priceError ? `tier-${index}-price-error` : undefined} />
            </div>
          </div>
          <Button type="button" variant="ghost" size="icon" className="mt-5" aria-label={t("volumePrices.removeRow", { number })} onClick={() => editor.remove(index)}><Trash2 aria-hidden="true" /></Button>
        </div>
        {minError && <FieldError id={`tier-${index}-min-error`}>{minError}</FieldError>}
        {priceError && <FieldError id={`tier-${index}-price-error`}>{priceError}</FieldError>}
        {aboveCatalog && <p className="text-sm text-muted-foreground">{t("volumePrices.catalogHint")}</p>}
      </div>;
    })}
    {editor.atMaximum
      ? <p className="text-sm text-muted-foreground">{t("volumePrices.maxTiers", { count: volumePriceLimits.maxTiers })}</p>
      : <div><Button type="button" variant="outline" size="sm" ref={editor.register("add")} onClick={editor.add}>{t("volumePrices.addTier")}</Button></div>}
    <p role="status" aria-live="polite" className="sr-only">{editor.announcement}</p>
  </div>;
}

type PanelProps = Readonly<{
  tiers: readonly EditorTier[];
  salePrice: number | null;
  currency: string;
  /** The combination of a variant, «S / Azul». */
  subtitle?: string;
  onApply: (tiers: readonly EditorTier[]) => void;
  onClose: () => void;
}>;

/** The side panel: it edits typed rows and applies them to the form only on **Listo**; nothing is sent from here. */
export function VolumePricesPanel({ tiers, salePrice, currency, subtitle, onApply, onClose }: PanelProps) {
  const { t } = useTranslation();
  const editor = useTierEditor({ tiers, salePrice, currency });
  const [confirming, setConfirming] = useState(false);
  const requestClose = () => editor.dirty ? setConfirming(true) : onClose();
  function done() {
    const valid = editor.validate();
    if (valid) onApply(valid);
  }
  return <>
    <Sheet open onOpenChange={(open) => { if (!open) requestClose(); }}>
      <SheetContent title={t("volumePrices.title")} description={subtitle ?? t("volumePrices.help")}>
        <div className="flex-1 overflow-y-auto p-5">
          <VolumePricesRows editor={editor} salePrice={salePrice} currency={currency} showHelp={subtitle !== undefined} />
        </div>
        <div className="flex gap-3 border-t p-5">
          <Button type="button" onClick={done}>{t("volumePrices.done")}</Button>
          <Button type="button" variant="outline" onClick={requestClose}>{t("volumePrices.cancel")}</Button>
        </div>
      </SheetContent>
    </Sheet>
    {confirming && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { setConfirming(false); onClose(); }} onCancel={() => setConfirming(false)} />}
  </>;
}

/** The grey link under **Precio de venta**: «+ Precios por volumen», «Precios por volumen · 2 tramos» or, in review, in the error color. */
export const VolumePricesLink = forwardRef<HTMLButtonElement, Readonly<{ count: number; review?: number; onOpen: () => void }>>(function VolumePricesLink({ count, review = 0, onOpen }, ref) {
  const { t } = useTranslation();
  const reviewing = review > 0;
  const text = reviewing ? t("volumePrices.linkReview", { count: review }) : count > 0 ? t("volumePrices.linkCount", { count }) : t("volumePrices.linkAdd");
  const name = reviewing ? t("volumePrices.linkNameReview", { count: review }) : count > 0 ? t("volumePrices.linkNameCount", { count }) : t("volumePrices.linkNameAdd");
  return <button ref={ref} type="button" data-volume-prices-link onClick={onOpen} aria-label={name}
    className={`inline-flex min-h-6 w-fit items-center rounded-sm text-sm underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${reviewing ? "text-destructive" : "text-muted-foreground"}`}>{text}</button>;
});

export type VolumePricesFieldProps = Readonly<{
  tiers: readonly EditorTier[];
  salePrice: number | null;
  currency: string;
  subtitle?: string;
  /** Tiers the form marks for review: the sale price is not above them, or core refused them. */
  review?: number;
  onChange: (tiers: readonly EditorTier[]) => void;
}>;

/** The link and its panel. Closing the panel, however it closes, returns focus to the link. */
export function VolumePricesField({ tiers, salePrice, currency, subtitle, review, onChange }: VolumePricesFieldProps) {
  const [open, setOpen] = useState(false);
  const link = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); window.setTimeout(() => link.current?.focus(), 0); };
  return <>
    <VolumePricesLink ref={link} count={tiers.length} review={review} onOpen={() => setOpen(true)} />
    {open && <VolumePricesPanel tiers={tiers} salePrice={salePrice} currency={currency} subtitle={subtitle} onApply={(next) => { onChange(next); close(); }} onClose={close} />}
  </>;
}
