import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldLabel } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PaymentMethodSelect } from "@core/src/features/orders/presentation/payment-method-select";
import type { PaymentChoiceFields, PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

/** `choice` is null while nothing is chosen: an approval with no preset, or a list that is not ready. */
export type PaymentDraft = { amount: string; choice: PaymentChoiceFields | null; deductStockIfPartial: boolean };

type PaymentFieldsProps = { value: PaymentDraft; onChange: (value: PaymentDraft) => void; methods: PaymentMethodsState; showStockBox?: boolean; autoFocusAmount?: boolean;
  /** A save attempt marked the amount from outside, as the view's invalid fields do. */
  invalid?: boolean;
  /** Why the typed amount cannot be sent, already worded: shown under the field. */
  error?: string | null;
  /** Show «Elige el medio de pago.» under «Medio de pago» while nothing is chosen. */
  chooseHint?: boolean;
  /** Said above the amount, which the field is described by. */
  amountNote?: string };

export function PaymentFields({ value, onChange, methods, showStockBox = true, autoFocusAmount = false, invalid = false, error = null, chooseHint = false, amountNote }: PaymentFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  const needsChoice = chooseHint && methods.kind === "ready" && value.choice === null;
  const amountDescription = [amountNote ? `${id}-amount-note` : null, error ? `${id}-amount-error` : null].filter(Boolean).join(" ") || undefined;
  return <>
    {amountNote && <p id={`${id}-amount-note`} className="col-span-full text-sm text-muted-foreground">{amountNote}</p>}
    <Field className="min-w-0"><FieldLabel htmlFor={`${id}-amount`}>{t("orders.paymentAmount")}</FieldLabel><Input id={`${id}-amount`} name="amount" className="h-control" type="text" inputMode="decimal" autoComplete="off" value={value.amount} onChange={event => onChange({ ...value, amount: event.target.value.replace(/,/g, ".") })} autoFocus={autoFocusAmount}
      aria-invalid={error !== null || invalid} aria-describedby={amountDescription} required />
      {error && <p id={`${id}-amount-error`} role="alert" className="text-sm text-destructive">{error}</p>}</Field>
    <Field className="min-w-0"><FieldLabel htmlFor={`${id}-method`}>{t("orders.paymentMethod")}</FieldLabel>
      <PaymentMethodSelect id={`${id}-method`} state={methods} value={value.choice} onChange={choice => onChange({ ...value, choice })} describedBy={needsChoice ? `${id}-method-hint` : undefined} />
      {needsChoice && <p id={`${id}-method-hint`} className="text-sm text-muted-foreground">{t("paymentChoice.choose")}</p>}
    </Field>
    {showStockBox && <Field orientation="horizontal" className="col-span-full min-h-touch items-center"><Checkbox id={`${id}-deduct`} name="deductStockIfPartial" checked={value.deductStockIfPartial} onCheckedChange={checked => onChange({ ...value, deductStockIfPartial: checked === true })} /><FieldLabel htmlFor={`${id}-deduct`}>{t("orders.deductStockIfPartial")}</FieldLabel></Field>}
  </>;
}
