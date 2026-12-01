import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import type { RowPatch } from "@shared/product-variants";

export type BulkKind = "salePrice" | "purchasePrice" | "stock";

export function ConfirmDialog({ title, description, confirm, cancel, onConfirm, onCancel }: Readonly<{
  title: string; description: string; confirm: string; cancel: string; onConfirm: () => void; onCancel: () => void;
}>) {
  return <Dialog open onOpenChange={(open) => { if (!open) onCancel(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>{cancel}</Button>
        <Button type="button" onClick={onConfirm}>{confirm}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

const amount = (text: string): number | null => text.trim() === "" ? null : Number(text);

export function BulkDialog({ kind, selected, hidden, onApply, onClose }: Readonly<{
  kind: BulkKind; selected: number; hidden: number; onApply: (patch: RowPatch) => void; onClose: () => void;
}>) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const applies = selected;
  const title = { salePrice: t("productEditor.bulkSalePrice"), purchasePrice: t("productEditor.bulkPurchasePrice"), stock: t("productEditor.bulkStock") }[kind];
  const number = amount(text);
  const valid = kind === "purchasePrice" ? true : number !== null && Number.isFinite(number) && number >= (kind === "stock" ? 0 : 0.01);
  function submit(event: FormEvent) {
    // The dialog renders in a portal, but React still bubbles its events to the product form that owns it.
    event.preventDefault();
    event.stopPropagation();
    if (!valid || applies === 0) return;
    onApply(kind === "purchasePrice" ? { purchasePrice: number } : kind === "salePrice" ? { salePrice: number ?? 0 } : { stock: number ?? 0 });
    onClose();
  }
  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent>
      <form onSubmit={submit} className="grid gap-4">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("productEditor.bulkApplies", { count: selected })}{hidden > 0 && ` ${t("productEditor.bulkHidden", { count: hidden })}`} {t("productEditor.bulkReplaces")}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="bulk-value">{title}</FieldLabel>
          <Input id="bulk-value" type="number" inputMode={kind === "stock" ? "numeric" : "decimal"} step={kind === "stock" ? "1" : "0.01"} min={kind === "stock" ? "0" : "0.01"} value={text} onChange={(event) => setText(event.target.value)} autoFocus />
        </Field>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("productEditor.cancel")}</Button>
          <Button type="submit" disabled={!valid || applies === 0}>{t("productEditor.bulkApply", { count: applies })}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
