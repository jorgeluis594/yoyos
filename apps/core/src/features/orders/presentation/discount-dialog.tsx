import { useId, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import type { DiscountValue } from "@shared/discounts";
import type { SellerCap } from "@shared/discount-cap";
import { maxDiscountReasonLength } from "@shared/contracts/order-discounts";
import { Button } from "@core/app/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@core/app/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@core/app/components/ui/toggle-group";
import { checkDiscount, maxPercentOf, type DiscountTarget, type FormatAmount } from "@core/src/features/orders/presentation/order-discount-view";
import type { DraftDiscount } from "@core/src/features/orders/presentation/order-view-state";

const textOf = (value: DiscountValue) => value.kind === "percent" ? String(value.percent) : String(value.amount.amount);

/** The form of a discount on a line or on the order. It only changes the draft: the order's save records it. */
export function DiscountDialog({ subject, target, current, cap = null, newSale = false, money, onApply, onRemove, onClose }: Readonly<{
  /** The product's name; absent for the order. */
  subject?: string; target: DiscountTarget; current: DraftDiscount | null; money: FormatAmount;
  /** A seller's cap; null when the person gives discounts without one. */
  cap?: SellerCap | null;
  /** Nothing is stored yet: without a cap there is no discount to lower. */
  newSale?: boolean;
  onApply: (discount: DraftDiscount) => void; onRemove: () => void; onClose: () => void;
}>) {
  const { t } = useTranslation();
  const id = useId();
  const [kind, setKind] = useState<DiscountValue["kind"]>(current?.value.kind ?? "percent");
  const [text, setText] = useState(current ? textOf(current.value) : "");
  const [reason, setReason] = useState(current?.reason ?? "");
  const [tried, setTried] = useState(false);
  const checked = checkDiscount(kind, text, target);
  const currency = target.scope === "line" ? target.regular.currency : target.products.currency;
  // A wrong value is said while typing only when it is complete enough to be judged; an empty field waits for **Aplicar**.
  const problem = !checked.success && (tried || text.trim() !== "") ? checked.error.code : null;
  const over = checked.success && cap !== null && cap.refuses(checked.data.value);
  /** The whole maximum, never what is left, with what the other discounts already take. */
  const capNote = cap === null ? "" : cap.maximum === null ? t(newSale ? "orderDiscounts.form.stopped" : "orderDiscounts.form.lowerOnly")
    : [t("orderDiscounts.form.cap", { maximum: money(cap.maximum) }), ...cap.others.amount > 0 ? [t("orderDiscounts.form.others", { amount: money(cap.others) })] : []].join(" ");
  const error = over ? (cap.blocked ? capNote : `${t("orderDiscounts.form.overCap")} ${capNote}`)
    : problem && t(`orderDiscounts.form.errors.${problem}`, { max: maxPercentOf(target), minimum: money({ amount: 0.01, currency }) });
  const amountLabel = t(target.scope === "line" ? "orderDiscounts.form.amountPerUnit" : "orderDiscounts.form.amount");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!checked.success || over) { setTried(true); return; }
    // The same value keeps who gave it; another one is from the person who saves.
    const kept = current && textOf(current.value) === textOf(checked.data.value) && current.value.kind === checked.data.value.kind;
    onApply({ value: checked.data.value, reason: reason.trim() || null, givenBy: kept ? current.givenBy : null });
  };

  return <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent aria-describedby={subject ? `${id}-subject` : undefined} closeLabel={t("orderDiscounts.form.close")}>
      <DialogHeader><DialogTitle>{t("orderDiscounts.form.title")}</DialogTitle>{subject && <DialogDescription id={`${id}-subject`}>{subject}</DialogDescription>}</DialogHeader>
      <form className="grid gap-4" noValidate onSubmit={submit}>
        <ToggleGroup type="single" variant="outline" spacing={0} aria-label={t("orderDiscounts.form.kind")} value={kind}
          onValueChange={(next) => { if (next === "percent" || next === "amount") { setKind(next); setText(""); setTried(false); } }}>
          <ToggleGroupItem value="percent" className="min-h-touch md:min-h-control">{t("orderDiscounts.form.percent")}</ToggleGroupItem>
          <ToggleGroupItem value="amount" className="min-h-touch md:min-h-control">{t("orderDiscounts.form.amount")}</ToggleGroupItem>
        </ToggleGroup>
        <Field data-invalid={error !== null}>
          <FieldLabel htmlFor={`${id}-value`}>{kind === "percent" ? t("orderDiscounts.form.percent") : amountLabel}</FieldLabel>
          <Input id={`${id}-value`} inputMode={kind === "percent" ? "numeric" : "decimal"} autoComplete="off" value={text} aria-invalid={error !== null}
            aria-describedby={error ? `${id}-error` : undefined} onChange={(event) => setText(event.target.value)} />
          {error && <FieldError id={`${id}-error`} role="alert">{error}</FieldError>}
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-reason`}>{t("orderDiscounts.form.reason")}</FieldLabel>
          <Input id={`${id}-reason`} autoComplete="off" maxLength={maxDiscountReasonLength} aria-describedby={`${id}-hint`} value={reason} onChange={(event) => setReason(event.target.value)} />
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">{t("orderDiscounts.form.reasonHint")}</p>
        </Field>
        {capNote && !over && <p className="text-sm text-muted-foreground">{capNote}</p>}
        <p role="status" className="text-sm font-medium tabular-nums empty:hidden">{checked.success && !over ? t("orderDiscounts.form.result", { off: money(checked.data.off), left: money(checked.data.left) }) : ""}</p>
        <div className="flex flex-wrap justify-end gap-3">
          {current && <Button type="button" variant="outline" className="mr-auto" onClick={onRemove}>{t("orderDiscounts.form.remove")}</Button>}
          <Button type="submit">{t("orderDiscounts.form.apply")}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
