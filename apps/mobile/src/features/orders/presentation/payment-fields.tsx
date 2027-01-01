import { StyleSheet, Switch, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import { Field, FieldDescription, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { PaymentMethodPicker } from "@mobile/features/orders/presentation/payment-method-picker";
import type { PaymentMethodChoices } from "@mobile/features/orders/presentation/use-payment-methods";
import { ThemedText } from "@mobile/components/themed-text";

/** What the seller typed; `selection` is null while nothing is chosen (the list still loading, or no wallet or transfer to preset). */
export type PaymentFieldsValue = Readonly<{ amount: string; deductStockIfPartial: boolean; selection: PaymentSelection | null }>;
export function PaymentFields({ value, onChange, currency, busy, choices, compact = false, showStockOption = true, amountError = "", amountNote = "", selectionError = "" }: {
  /** Said above the amount. */
  amountNote?: string; amountError?: string; selectionError?: string; value: PaymentFieldsValue; onChange: (value: PaymentFieldsValue) => void; currency: string; busy: boolean;
  choices: PaymentMethodChoices; compact?: boolean; showStockOption?: boolean }) {
  const { t } = useTranslation();
  return <View style={styles.fields}>
    <Field required invalid={!!amountError} disabled={busy}>
      {amountNote ? <FieldDescription>{amountNote}</FieldDescription> : null}<FieldLabel>{t(compact ? 'amountShort' : 'paymentAmount')} ({currency})</FieldLabel>
      <Input value={value.amount} onChangeText={amount => onChange({ ...value, amount })} keyboardType="decimal-pad" accessibilityLabel={t('paymentAmount')} accessibilityHint={amountNote || undefined} />
      {amountError ? <FieldError>{amountError}</FieldError> : null}</Field>
    <PaymentMethodPicker state={choices.state} value={value.selection} onChange={selection => onChange({ ...value, selection })} onRetry={choices.retry}
      busy={busy} error={selectionError} label={t(compact ? 'methodShort' : 'paymentMethod')} />
    {showStockOption ? <View style={styles.toggle}><ThemedText style={styles.label}>{t('deductStockIfPartial')}</ThemedText>
      <Switch disabled={busy} value={value.deductStockIfPartial} onValueChange={deductStockIfPartial => onChange({ ...value, deductStockIfPartial })} accessibilityLabel={t('deductStockIfPartial')} /></View> : null}
  </View>;
}
const styles = StyleSheet.create({ fields: { gap: 12 }, toggle: { flexDirection: "row", alignItems: "center", gap: 16, minHeight: 48 }, label: { flex: 1 } });
