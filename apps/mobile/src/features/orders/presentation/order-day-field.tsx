/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { DateTimePicker } from "@expo/ui/community/datetime-picker";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { calendarDay, initialPickerDate } from "@mobile/features/orders/presentation/calendar-day";
import { DeliveryRow, deliveryRowSymbols } from "@mobile/features/orders/presentation/order-delivery-parts";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** `row` is the icon row of the new sale; `"summary"` is a label-value row (label left, day right) like the order detail's delivery rows. `display` is how the day reads there. */
export function OrderDayField({ label, value, onChange, row = false, display }: { label: string; value: string; onChange: (day: string) => void; row?: boolean | "summary"; display?: string }) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation();
  const theme = useTheme();
  const shown = value ? display ?? value : t('chooseDay');
  return <View style={{ gap: 4 }}>
    {row === "summary" ? <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${shown}`} onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.summary, { backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>
      <ThemedText themeColor="textSecondary" style={styles.label}>{label}</ThemedText>
      <ThemedText style={styles.value}>{shown}</ThemedText>
      <ScaledSymbol name={{ ios: "chevron.right", android: "chevron_right" }} size={20} tintColor={theme.textSecondary} />
    </Pressable> : row ? <DeliveryRow symbol={deliveryRowSymbols.dispatch} label={label} value={value || t('chooseDay')} muted={!value} onPress={() => setOpen(true)} /> : <>
      <ThemedText type="small">{label}</ThemedText>
      <Button variant="secondary" accessibilityLabel={`${label}: ${value || t('chooseDay')}`} onPress={() => setOpen(true)}>{value || t('chooseDay')}</Button>
    </>}
    {value ? <Button variant="ghost" onPress={() => onChange("")}>{t('clearDay', { label: label.toLowerCase() })}</Button> : null}
    {open ? <DateTimePicker testID={`order-${label.toLowerCase()}-picker`} value={initialPickerDate(value, new Date())}
      mode="date" onValueChange={(_event, date) => { onChange(calendarDay(date)); setOpen(false); }} onDismiss={() => setOpen(false)} /> : null}
  </View>;
}

const styles = StyleSheet.create({
  summary: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"], minHeight: tokens.sizing.touchTargetMinSize, borderRadius: tokens.radius.control },
  label: { flexGrow: 1, flexShrink: 1 },
  value: { flexShrink: 1, textAlign: "right" },
});
