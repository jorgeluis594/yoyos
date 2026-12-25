import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { shortDispatchDay, type DeliveryModel } from "@mobile/features/orders/presentation/order-delivery-form";

/** No day; a `DispatchDate` is never this. */
const noDay = "none";

/** «Día de despacho»: one choice per day, «Sin día», the estimated arrival and what saving will change. */
export function DispatchDayField({ model, locale, disabled = false, onChange }: {
  model: Pick<DeliveryModel, "day" | "dayOptions" | "arrival" | "notice">; locale: string; disabled?: boolean; onChange: (day: string | null) => void;
}) {
  const { t } = useTranslation();
  const format = (day: string) => shortDispatchDay(day, locale);
  return <View style={styles.section}>
    <ThemedText type="subtitle" accessibilityRole="header">{t("deliveryForm.dispatchDay")}</ThemedText>
    <ChipGroup accessibilityLabel={t("deliveryForm.dispatchDay")} disabled={disabled} value={model.day ?? noDay}
      options={[...model.dayOptions.map(day => ({ value: day, label: format(day) })), { value: noDay, label: t("deliveryForm.noDay") }]}
      onValueChange={value => onChange(value === noDay ? null : value)} />
    {model.arrival ? <ThemedText type="small" accessibilityLiveRegion="polite">{t("deliveryForm.arrives", { day: format(model.arrival) })}</ThemedText> : null}
    {model.notice ? <ThemedText type="small" accessibilityRole="alert">{model.notice.kind === "cleared"
      ? t("deliveryForm.dayCleared", { day: format(model.notice.day) })
      : t("deliveryForm.dayChanged", { from: format(model.notice.from), to: format(model.notice.to) })}</ThemedText> : null}
  </View>;
}

const styles = StyleSheet.create({ section: { gap: 8 } });
