/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import { paymentProgress } from "@shared/orders-payment";
import { ThemedText } from "@mobile/components/themed-text";
import type { OrderInProgress } from "@mobile/features/whatsapp/domain/chat-orders";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

const money = (amount: number, currency: string, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);

/**
 * The chat's order in progress, fixed under the header: number, payment state and total. Pressing opens the order.
 * `children` are the order's actions and notices, on their own rows under that line so pressing them does not open it.
 */
export function OrderStrip({ order, onPress, children }: Readonly<{ order: OrderInProgress; onPress: () => void; children?: ReactNode }>) {
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  // The same locales as the order list, so the amounts read the same.
  const locale = i18n.language === "pt-BR" ? "pt-BR" : "es-PE";
  const progress = paymentProgress(order);
  const status = progress.kind === "paid" ? t("orderListPaid")
    : progress.kind === "partial" ? t("paymentPartialLeft", { amount: money(progress.balanceDue.amount, progress.balanceDue.currency, locale) })
    : t("orderListPaymentPending");
  const total = money(order.total.amount, order.total.currency, locale);
  return (
    <View style={{ backgroundColor: theme.backgroundElement, borderBottomWidth: tokens.sizing.borderWidth, borderBottomColor: theme.border }}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("whatsappOrderStripSpoken", { number: order.number, progress: status, total })} onPress={onPress}
      style={({ pressed }) => [styles.strip, { backgroundColor: pressed ? theme.backgroundSelected : "transparent" }]}>
      <View style={styles.text}>
        <ThemedText style={styles.title}>{t("whatsappOrderStripTitle", { number: order.number })}</ThemedText>
        <ThemedText themeColor={progress.kind === "paid" ? "success" : "textSecondary"} style={styles.status}>{status}</ThemedText>
      </View>
      <ThemedText style={styles.total}>{total}</ThemedText>
      <ScaledSymbol name={{ ios: "chevron.right", android: "chevron_right" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} />
    </Pressable>
    {children}
    </View>
  );
}

const { label, caption } = tokens.typography.roles;
const styles = StyleSheet.create({
  strip: {
    minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"],
    paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"],
  },
  text: { flex: 1, minWidth: 0 },
  title: { fontSize: label.size, lineHeight: label.lineHeight, fontWeight: "500" },
  status: { fontSize: caption.size, lineHeight: caption.lineHeight, fontWeight: "400" },
  total: { fontSize: label.size, lineHeight: label.lineHeight, fontWeight: "600" },
});
