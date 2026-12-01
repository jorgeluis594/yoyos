import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import type { EditorRow, EditorTier, RowPatch } from "@shared/product-variants";
import { salePriceOf } from "@core/src/features/products/presentation/product-editor-model";
import { ConfirmDialog } from "@core/src/features/products/presentation/variant-dialogs";
import { useTierEditor, VolumePricesLink, VolumePricesRows } from "@core/src/features/products/presentation/volume-prices-panel";

const amount = (text: string): number | null => text.trim() === "" ? null : Number(text);

/** The dialog's second view: the same rows, texts and checks as the side panel, with Confirmar and Volver instead of a second «Listo». */
function VolumePricesView({ label, tiers, salePrice, currency, onConfirm, onBack, dismissals }: Readonly<{
  label: string; tiers: readonly EditorTier[]; salePrice: number | null; currency: string; onConfirm: (tiers: readonly EditorTier[]) => void; onBack: () => void;
  /** Counts the Esc and scrim presses of the dialog; each one is a Volver. */
  dismissals: number;
}>) {
  const { t } = useTranslation();
  const editor = useTierEditor({ tiers, salePrice, currency });
  const [confirming, setConfirming] = useState(false);
  const back = () => editor.dirty ? setConfirming(true) : onBack();
  // Esc and the scrim act on this view only: the dialog hands them to Volver.
  const seen = useRef(dismissals);
  useEffect(() => {
    if (seen.current === dismissals) return;
    seen.current = dismissals;
    back();
  });
  return <>
    <DialogHeader>
      <DialogTitle>{t("volumePrices.titleFor", { label })}</DialogTitle>
      <DialogDescription>{t("volumePrices.help")}</DialogDescription>
    </DialogHeader>
    <div className="max-h-[60vh] overflow-y-auto">
      <VolumePricesRows editor={editor} salePrice={salePrice} currency={currency} showHelp={false} />
    </div>
    <DialogFooter>
      <Button type="button" variant="outline" onClick={back}>{t("volumePrices.back")}</Button>
      <Button type="button" onClick={() => { const valid = editor.validate(); if (valid) onConfirm(valid); }}>{t("volumePrices.confirm")}</Button>
    </DialogFooter>
    {confirming && <ConfirmDialog title={t("productEditor.discardTitle")} description={t("productEditor.discardDescription")} confirm={t("productEditor.discard")} cancel={t("productEditor.keepEditing")}
      onConfirm={() => { setConfirming(false); onBack(); }} onCancel={() => setConfirming(false)} />}
  </>;
}

/** A combination that is not saved yet: price, stock, SKU and volume prices live here until the product is saved. */
export function RowDialog({ row, label, currency, onDone, onRemove, onClose }: Readonly<{
  row: EditorRow; label: string; currency: string; onDone: (patch: RowPatch) => void; onRemove: () => void; onClose: () => void;
}>) {
  const { t } = useTranslation();
  const [values, setValues] = useState({ salePrice: String(row.salePrice), purchasePrice: row.purchasePrice === null ? "" : String(row.purchasePrice), stock: String(row.stock), sku: row.sku ?? "" });
  const [tiers, setTiers] = useState<readonly EditorTier[]>(row.volumePrices);
  const [view, setView] = useState<"variant" | "tiers">("variant");
  const link = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const [dismissals, setDismissals] = useState(0);
  useEffect(() => {
    if (view !== "variant" || !returning.current) return;
    returning.current = false;
    const timer = window.setTimeout(() => link.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [view]);
  const backToVariant = (next?: readonly EditorTier[]) => { if (next) setTiers(next); returning.current = true; setView("variant"); };
  const field = (key: keyof typeof values, text: string, input: Partial<React.ComponentProps<typeof Input>>) => <Field>
    <FieldLabel htmlFor={`row-${key}`}>{text}</FieldLabel>
    <Input id={`row-${key}`} value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} {...input} />
    {key === "salePrice" && <VolumePricesLink ref={link} count={tiers.length} onOpen={() => setView("tiers")} />}
  </Field>;
  function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    onDone({ salePrice: Number(values.salePrice) || 0, purchasePrice: amount(values.purchasePrice), stock: Number(values.stock) || 0, sku: values.sku.trim() === "" ? null : values.sku, volumePrices: tiers });
    onClose();
  }
  // The dialog's own dismissal (Esc, scrim) is the variant view's Cancelar; the volume prices view handles its own Esc.
  return <Dialog open onOpenChange={(open) => { if (open) return; if (view === "variant") onClose(); else setDismissals((current) => current + 1); }}>
    <DialogContent>
      {view === "tiers"
        ? <VolumePricesView label={label} tiers={tiers} salePrice={salePriceOf(values.salePrice)} currency={currency} onConfirm={backToVariant} onBack={() => backToVariant()} dismissals={dismissals} />
        : <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{t("productEditor.unsavedQr")}</DialogDescription>
          </DialogHeader>
          {field("salePrice", `${t("productEditor.salePrice")} (${currency})`, { type: "number", inputMode: "decimal", step: "0.01", min: "0.01" })}
          {field("purchasePrice", `${t("productEditor.purchasePrice")} (${currency})`, { type: "number", inputMode: "decimal", step: "0.01", min: "0" })}
          {field("stock", t("productEditor.stock"), { type: "number", inputMode: "numeric", step: "1", min: "0" })}
          {field("sku", t("productEditor.sku"), { maxLength: 100 })}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => { onRemove(); onClose(); }}>{t("productEditor.remove")}</Button>
            <Button type="button" variant="outline" onClick={onClose}>{t("productEditor.cancel")}</Button>
            <Button type="submit">{t("productEditor.done")}</Button>
          </DialogFooter>
        </form>}
    </DialogContent>
  </Dialog>;
}
