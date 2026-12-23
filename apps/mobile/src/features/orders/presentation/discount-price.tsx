import { StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import type { FormatMoney } from "@mobile/features/orders/presentation/discount-model";

/** An amount with the one before it struck through; only the amount when nothing was taken off. */
export function DiscountPrice({ before, after, format, afterText, prefix = "", suffix = "", type = "small", plainColor }: {
  before: Money | null; after: Money; format: FormatMoney;
  /** Instead of the amount, as «Gratis». */
  afterText?: string; prefix?: string; suffix?: string; type?: "small" | "default" | "smallBold";
  /** The colour of an amount with nothing taken off. */
  plainColor?: "textSecondary";
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const shown = afterText ?? format(after);
  const struck = before && (afterText !== undefined || before.amount > after.amount) ? format(before) : null;
  return <ThemedText type={type} themeColor={struck ? undefined : plainColor} style={styles.number} accessibilityLabel={struck ? `${prefix}${t("orderDiscounts.beforeAfter", { before: struck, after: shown })}${suffix}` : undefined}>
    {prefix}{struck ? <><ThemedText type={type} style={[styles.struck, { color: theme.textSecondary }]}>{struck}</ThemedText>{" "}</> : null}{shown}{suffix}
  </ThemedText>;
}

const styles = StyleSheet.create({ number: { fontVariant: ["tabular-nums"] }, struck: { textDecorationLine: "line-through" } });
