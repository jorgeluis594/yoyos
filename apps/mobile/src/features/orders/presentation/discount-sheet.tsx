/** @jsxImportSource react */
import { useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { maxDiscountReasonLength } from "@shared/contracts/order-discounts";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import type { SellerCap } from "@shared/discount-cap";
import type { ManualDiscountInput } from "@mobile/features/orders/domain/order-discounts";
import { capNote, discountFormOf, readDiscountForm, type DiscountForm, type DiscountTarget, type FormatMoney } from "@mobile/features/orders/presentation/discount-model";
import tokens from "../../../../../../docs/design-tokens.json";

export type DiscountSheetProps = Readonly<{
  /** The product's name, or nothing for the order discount. */
  subject?: string;
  target: DiscountTarget;
  current: ManualDiscountInput | null;
  /** A seller's cap; null or absent when the person gives discounts without one. */
  cap?: SellerCap | null;
  /** Nothing is stored yet: without a cap there is no discount to lower. */
  newSale?: boolean;
  format: FormatMoney;
  onApply: (discount: ManualDiscountInput) => void;
  onRemove: () => void;
  onClose: () => void;
}>;

/** The form of a discount given by hand, for a product or for the order. Mount it to open it. */
export function DiscountSheet({ subject, target, current, cap = null, newSale = false, format, onApply, onRemove, onClose }: DiscountSheetProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [form, setForm] = useState<DiscountForm>(() => discountFormOf(current));
  const [tried, setTried] = useState(false);
  const read = readDiscountForm(form, target);
  // Nothing is complained about while the seller has not typed a value.
  const problem = !read.success && (tried || form.value.trim() !== "") ? read.error.code : null;
  const over = read.success && cap !== null && cap.refuses(read.data.discount.value);
  const note = cap ? capNote(cap, t, format, newSale) : "";
  const currency = target.kind === "line" ? target.regularUnitPrice.currency : target.products.currency;
  const valueLabel = t(form.kind === "percent" ? "orderDiscounts.percentValue" : target.kind === "line" ? "orderDiscounts.amountPerUnit" : "orderDiscounts.amountValue");
  const errorValues = { price: target.kind === "line" ? format(target.regularUnitPrice) : "", minimum: format({ amount: 0.01, currency }) };
  const error = over ? (cap.blocked ? note : `${t("orderDiscounts.overCap")} ${note}`) : problem ? t(`orderDiscounts.${problem}`, errorValues) : null;
  const title = t(current ? "orderDiscounts.edit" : "orderDiscounts.line");
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={onClose} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={styles.header}>
          <View style={styles.flex}>
            <ThemedText type="subtitle" accessibilityRole="header">{title}</ThemedText>
            {subject ? <ThemedText type="small" themeColor="textSecondary">{subject}</ThemedText> : null}
          </View>
          <Button variant="ghost" onPress={onClose}>{t("detailClose")}</Button>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <FieldGroup>
            <ChipGroup accessibilityLabel={t("orderDiscounts.kind")} value={form.kind} onValueChange={(kind) => { setTried(false); setForm({ ...form, kind: kind === "amount" ? "amount" : "percent", value: "" }); }}
              options={[{ value: "percent", label: t("orderDiscounts.percent") }, { value: "amount", label: t("orderDiscounts.amount") }]} />
            <Field required invalid={!!error}><FieldLabel>{valueLabel}</FieldLabel>
              <Input value={form.value} onChangeText={(value) => setForm({ ...form, value })} keyboardType="decimal-pad" accessibilityLabel={valueLabel} />
              {error ? <FieldError>{error}</FieldError> : null}
            </Field>
            <Field><FieldLabel>{t("orderDiscounts.reason")}</FieldLabel>
              <Input value={form.reason} onChangeText={(reason) => setForm({ ...form, reason })} maxLength={maxDiscountReasonLength} accessibilityLabel={t("orderDiscounts.reason")} />
              <FieldDescription>{t("orderDiscounts.reasonHint")}</FieldDescription>
            </Field>
          </FieldGroup>
          {note && !over ? <ThemedText type="small" themeColor="textSecondary">{note}</ThemedText> : null}
          {read.success && !over ? <ThemedText accessibilityLiveRegion="polite">{t("orderDiscounts.result", { off: format(read.data.off), rest: format(read.data.rest) })}</ThemedText> : null}
          <Button onPress={() => { if (read.success && !over) onApply(read.data.discount); else setTried(true); }}>{t("orderDiscounts.apply")}</Button>
          {current ? <Button variant="ghost" onPress={onRemove}>{t("orderDiscounts.remove")}</Button> : null}
        </ScrollView>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { maxHeight: "85%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["3"] },
  content: { gap: tokens.spacing["3"], padding: tokens.spacing["4"] },
});
