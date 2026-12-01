import { Pressable, StyleSheet } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The grey link right under Precio de venta: the only volume pricing element of a form. `review` turns it into the error state. */
export function VolumePricesLink({ count, review, disabled = false, onPress }: Readonly<{ count: number; review: boolean; disabled?: boolean; onPress: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const text = review ? t("volumePricesReviewOne") : count === 0 ? t("volumePricesAdd") : count === 1 ? t("volumePricesOne") : t("volumePricesMany", { count });
  const label = review ? t("volumePricesReviewLabel") : count === 0 ? t("volumePricesAddLabel") : count === 1 ? t("volumePricesOneLabel") : t("volumePricesManyLabel", { count });
  return <Pressable accessibilityRole="link" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.link}>
    <ThemedText type="small" themeColor={review ? undefined : "textSecondary"} style={[styles.text, review && { color: theme.error }]}>{text}</ThemedText>
  </Pressable>;
}

const styles = StyleSheet.create({
  link: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center", alignSelf: "flex-start" },
  text: { textDecorationLine: "underline" },
});
