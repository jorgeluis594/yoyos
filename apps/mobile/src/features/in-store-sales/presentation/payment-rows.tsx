import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { maxInStorePayments } from "@shared/in-store-charge";
import { addedRows, isCashRow, quickCashAmounts, typedAmount, withoutRow, withRemainder, type PaymentRow } from "@shared/in-store-payment-rows";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldError, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import { useCan } from "@mobile/features/users/ui-composition";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import tokens from "../../../../../../docs/design-tokens.json";

/** How the sale is paid and what was received, with the change. */
export function PaymentRows({ disabled }: Readonly<{ disabled: boolean }>) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const canConfigure = useCan("settings.manage");
  const { total, methods, checkout } = useInStoreSale();
  const { rows, check, setRows } = checkout;

  if (methods.kind === "loading") return <ThemedText accessibilityRole="progressbar">{t("inStoreSale.charge.loadingMethods")}</ThemedText>;
  if (methods.kind === "unavailable") return <View style={styles.block}>
    <ThemedText accessibilityRole="alert">{t("inStoreSale.charge.methodsFailed")}</ThemedText>
    <Button variant="outline" onPress={methods.retry}>{t("retry")}</Button>
  </View>;

  const cash = isCashRow(methods);
  const noCash = !methods.methods.some((method) => method.kind === "cash");
  const change = (index: number, patch: Partial<PaymentRow>) => setRows(withRemainder(rows.map((row, at) => at === index ? { ...row, ...patch } : row), total));
  const amountOf = (value: number) => ({ amount: value, currency: total.currency });
  const written = (amount: string) => i18n.language === "pt-BR" ? amount.replace(".", ",") : amount;

  return <View style={styles.block}>
    {noCash ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
      <ThemedText type="small">{t("inStoreSale.methods.noCash")}</ThemedText>
      <ThemedText type="small">{t(canConfigure ? "inStoreSale.methods.addOnWeb" : "inStoreSale.methods.askAdmin")}</ThemedText>
    </View> : null}
    {rows.map((row, index) => {
      const checked = check.rows[index]!;
      const amount = typedAmount(row.amount);
      const received = row.received.trim() === "" ? amount : typedAmount(row.received);
      const invalidAmount = row.typed && checked.amount === null;
      return <View key={index} style={[styles.block, rows.length > 1 && [styles.row, { borderBottomColor: theme.border }]]}>
        <View style={styles.heading}>
          <ThemedText type="smallBold">{t("inStoreSale.charge.method")}</ThemedText>
          {rows.length > 1 ? <Button variant="ghost" disabled={disabled} onPress={() => setRows(withoutRow(rows, index, total))}>{t("inStoreSale.charge.removeRow")}</Button> : null}
        </View>
        <ChipGroup accessibilityLabel={t("inStoreSale.charge.method")} disabled={disabled} value={row.paymentMethodId}
          options={methods.methods.map((method) => ({ value: method.id, label: method.name }))}
          onValueChange={(paymentMethodId) => change(index, { paymentMethodId, received: "" })} />
        {rows.length > 1 ? <Field invalid={invalidAmount} disabled={disabled}>
          <FieldLabel>{t("inStoreSale.charge.amount")}</FieldLabel>
          <Input value={row.typed ? row.amount : written(row.amount)} keyboardType="decimal-pad" onChangeText={(value) => change(index, { amount: value, typed: true })} />
          {invalidAmount ? <FieldError>{t("inStoreSale.charge.invalidAmount")}</FieldError> : null}
        </Field> : null}
        {cash(row) ? <>
          <Field invalid={checked.shortReceived} disabled={disabled}>
            <FieldLabel>{t("inStoreSale.charge.received")}</FieldLabel>
            <Input value={row.received} placeholder={written(row.amount)} keyboardType="decimal-pad" onChangeText={(value) => change(index, { received: value })} />
            {checked.shortReceived ? <FieldError>{t("inStoreSale.charge.shortReceived", { amount: money(amountOf(amount ?? 0)) })}</FieldError> : null}
          </Field>
          <View style={styles.quick}>
            <Button variant="outline" disabled={disabled} selected={amount !== null && received === amount} onPress={() => change(index, { received: "" })}>{t("inStoreSale.charge.exact")}</Button>
            {quickCashAmounts(amount ?? 0, total.currency).map((value) => <Button key={value} variant="outline" disabled={disabled} selected={received === value}
              onPress={() => change(index, { received: written(value.toFixed(2)) })}>{money(amountOf(value)).replace(/[.,]00$/, "")}</Button>)}
          </View>
        </> : null}
      </View>;
    })}
    {check.change !== null ? <View accessible accessibilityLiveRegion="polite" style={[styles.change, { backgroundColor: theme.successSurface }]}>
      <ThemedText>{t("inStoreSale.charge.change")}</ThemedText>
      <ThemedText type="title" style={styles.figures}>{money(check.change)}</ThemedText>
    </View> : null}
    <Button variant="ghost" disabled={disabled || rows.length >= maxInStorePayments} onPress={() => setRows(addedRows(rows, methods.methods, total))}>{t("inStoreSale.charge.addRow")}</Button>
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: tokens.spacing["3"] },
  row: { paddingBottom: tokens.spacing["4"], borderBottomWidth: tokens.sizing.borderWidth },
  heading: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between" },
  quick: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  notice: { padding: tokens.spacing["3"], borderRadius: tokens.radius.control, gap: tokens.spacing["1"] },
  change: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", padding: tokens.spacing["4"], borderRadius: tokens.radius.control },
  figures: { fontVariant: ["tabular-nums"] },
});
