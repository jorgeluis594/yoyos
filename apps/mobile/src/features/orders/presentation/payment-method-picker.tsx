import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { useTheme } from "@mobile/hooks/use-theme";
import { isPaymentChoice, paymentChoices, walletProviderLabel, type PaymentChoice } from "@shared/wallet-providers";
import { catalogApplies, type PaymentChoiceState } from "@mobile/features/orders/domain/payment-method-choice";
import type { PaymentSelection } from "@mobile/features/orders/domain/order-draft";
import { selectionOfCatalogChoice, selectionOfMethod } from "@mobile/features/orders/domain/payment-selection";

/** More methods than this and the app's option selector replaces the chips. */
export const maxMethodChips = 4;

type Props = {
  state: PaymentChoiceState;
  /** What is chosen now; null when nothing is. */
  value: PaymentSelection | null;
  onChange: (selection: PaymentSelection) => void;
  onRetry: () => void;
  busy?: boolean;
  /** Shown under the field, e.g. «Elige el medio de pago.». */
  error?: string;
  label?: string;
};

/**
 * «Medio de pago» where money is recorded: the company's methods by name in the list's order (chips up to four, the
 * option selector above), the country catalog only when the list is known empty, never an empty choice.
 */
export function PaymentMethodPicker({ state, value, onChange, onRetry, busy = false, error = "", label }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const fieldLabel = label ?? t("paymentMethod");
  if (state.kind === "unavailable") return <View style={styles.gap8}>
    <ThemedText type="small">{fieldLabel}</ThemedText>
    <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("paymentMethodsError")}</ThemedText>
    <Button variant="secondary" disabled={busy} onPress={onRetry}>{t("retry")}</Button>
  </View>;
  if (state.kind === "loading") return <Field required disabled><FieldLabel>{fieldLabel}</FieldLabel>
    <OptionSelector options={[]} value={null} allowEmpty={false} onValueChange={() => {}} placeholder={t("paymentMethodsLoading")} /></Field>;
  const disabled = busy;
  const listed = state.methods.map(method => ({ value: method.id, label: method.name }));
  const catalog = catalogApplies(state);
  const options = catalog ? paymentChoices.map(choice => ({ value: choice, label: choice === "bank_transfer" ? t("bankTransfer") : walletProviderLabel(choice) })) : listed;
  const current = value === null ? null : value.paymentMethodId ?? (value.method === "bank_transfer" ? "bank_transfer" : value.walletProvider ?? null);
  const choose = (next: string | null) => {
    if (next === null) return;
    if (catalog) { if (isPaymentChoice(next)) onChange(selectionOfCatalogChoice(next as PaymentChoice)); return; }
    const method = state.methods.find(candidate => candidate.id === next);
    if (method) onChange(selectionOfMethod(method));
  };
  return <View style={styles.gap8}>
    <Field required invalid={!!error} disabled={disabled}>
      <FieldLabel>{fieldLabel}</FieldLabel>
      {options.length > maxMethodChips
        ? <OptionSelector options={options} value={current} allowEmpty={false} onValueChange={choose} placeholder={t("choosePaymentMethod")} />
        : <ChipGroup options={options} value={current} onValueChange={choose} disabled={disabled} accessibilityLabel={fieldLabel} />}
      {error ? <FieldError>{error}</FieldError> : null}
    </Field>
    {catalog ? <ThemedText type="small" themeColor="textSecondary">{t("paymentMethodsCatalogHint")}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({ gap8: { gap: 8 } });
