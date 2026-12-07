import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { walletProviderLabel, type WalletProvider } from "@shared/wallet-providers";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { noticeVisible } from "@mobile/features/orders/presentation/approval-prefill";
import { walletPaymentTime } from "@mobile/features/orders/presentation/wallet-labels";

export type AmountMismatchView = Readonly<{ provider: WalletProvider; amount: Money; code: string | null; occurredAt: string }>;

type Props = Readonly<{
  notice: AmountMismatchView;
  /** The order's current total: the notice hides while it equals the received amount. */
  total: Money;
  format: (money: Money) => string;
  locale: string;
}>;

/** «El nombre coincide, pero el monto no» with what was received; plain text on the warning surface. */
export function AmountMismatchNotice({ notice, total, format, locale }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  if (!noticeVisible(total, notice.amount)) return null;
  const parts = { amount: format(notice.amount), provider: walletProviderLabel(notice.provider), when: walletPaymentTime(t, notice.occurredAt, locale), total: format(total) };
  const detail = t("amountMismatchReceived", { ...parts, code: notice.code ? ` · ${t("walletCode", { code: notice.code })}` : "" });
  const spoken = t("amountMismatchReceived", { ...parts, code: notice.code ? `, ${t("walletCodeSpoken", { code: notice.code })}` : "" });
  return <View testID="amount-mismatch-notice" style={[styles.block, { backgroundColor: theme.warningSurface, borderColor: theme.border }]}>
    <SymbolView name={{ ios: "exclamationmark.triangle", android: "warning" }} size={24} tintColor={theme.warning} />
    <View style={styles.text}>
      <ThemedText style={[styles.title, { color: theme.warning }]}>{t("amountMismatchTitle")}</ThemedText>
      <ThemedText accessibilityLabel={spoken}>{detail}</ThemedText>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  block: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 12, borderRadius: 8, borderWidth: StyleSheet.hairlineWidth },
  text: { flex: 1, gap: 4 },
  title: { fontWeight: "600" },
});
