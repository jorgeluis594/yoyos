import { useTranslation } from "react-i18next";
import { Button } from "@core/app/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { choiceKey, choiceOptions, type PaymentChoiceFields, type PaymentMethodsState } from "@core/src/features/orders/presentation/payment-methods-state";

type Props = Readonly<{ id: string; state: PaymentMethodsState; value: PaymentChoiceFields | null; onChange: (fields: PaymentChoiceFields) => void;
  invalid?: boolean; describedBy?: string }>;

/** «No se pudieron cargar tus medios de cobro.» with **Reintentar**: the list is unknown, so no choice is offered. */
export function PaymentMethodsUnavailable({ retry, id }: Readonly<{ retry: () => void; id?: string }>) {
  const { t } = useTranslation();
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
    <p id={id} role="alert" className="text-sm text-destructive">{t("paymentChoice.loadError")}</p>
    <Button type="button" variant="link" size="inline" onClick={retry}>{t("paymentChoice.retry")}</Button>
  </div>;
}

/** The «Medio de pago» field: the design-system select over the company's methods (the catalog while the list is empty), disabled while it loads. */
export function PaymentMethodSelect({ id, state, value, onChange, invalid = false, describedBy }: Props) {
  const { t } = useTranslation();
  if (state.kind === "unavailable") return <PaymentMethodsUnavailable retry={state.retry} />;
  const options = choiceOptions(state, t("orders.bankTransfer"));
  const items = (options ?? []).map((option) => ({ value: option.key, label: option.label }));
  return <Select items={items} value={value ? choiceKey(value) : null} disabled={options === null}
    onValueChange={(picked) => { const option = options?.find((candidate) => candidate.key === picked); if (option) onChange(option.fields); }}>
    <SelectTrigger id={id} className="h-control" aria-invalid={invalid || undefined} aria-describedby={describedBy}>
      <SelectValue placeholder={options === null ? t("paymentChoice.loading") : undefined} /></SelectTrigger>
    <SelectContent>{items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
  </Select>;
}
