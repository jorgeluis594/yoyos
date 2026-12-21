import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import type { DetailBarAction } from "@mobile/features/orders/presentation/order-detail-bar";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Props = Readonly<{
  action: DetailBarAction;
  format: (value: Money) => string;
  busy: boolean;
  /** The fulfillment step in flight shows its spinner. */
  loading: boolean;
  onPress: () => void;
}>;

/** The fixed bar above the tab bar: the amount that matters now on the left, the one primary action on the right. */
export function OrderDetailBottomBar({ action, format, busy, loading, onPress }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const label = t(`orderDetail.bar.${action.amount.label}`);
  const amount = format(action.amount.amount);
  const button = action.kind === "review" ? t("orderDetail.bar.review")
    : action.kind === "collect" ? t(action.firstPayment ? "orderDetail.bar.register" : "orderDetail.bar.collect")
    : t(`orderFulfillment.${action.operation}`);
  return <View style={[styles.bar, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View style={styles.amount} accessible accessibilityLabel={`${label}: ${amount}`}>
      <ThemedText type="small" themeColor="textSecondary">{label}</ThemedText>
      <ThemedText style={styles.value}>{amount}</ThemedText>
    </View>
    <View style={styles.action}>
      <Button disabled={busy || (action.kind === "fulfill" && !action.enabled)} loading={loading} onPress={onPress}>{button}</Button>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  bar: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  amount: { flexShrink: 1, gap: 2 },
  value: { fontWeight: "700", fontSize: 18, lineHeight: 24, fontVariant: ["tabular-nums"] },
  action: { flex: 1, maxWidth: 240, marginLeft: "auto" },
});
