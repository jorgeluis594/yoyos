/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Ver movimientos» next to the stock of a saved variant: opens the history filtered by it, over the form, which keeps its unsaved changes. */
export function StockMovementsLink({ variantId, disabled = false }: { variantId: string; disabled?: boolean }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  return <Pressable accessibilityRole="link" accessibilityLabel={t("stockViewMovements")} accessibilityState={{ disabled }} disabled={disabled}
    onPress={() => router.push({ pathname: "/products/stock-movements", params: { variantId } })} style={[styles.link, { opacity: disabled ? 0.5 : 1 }]}>
    <ThemedText type="small" style={{ color: theme.primary, fontWeight: "600" }}>{t("stockViewMovements")}</ThemedText>
  </Pressable>;
}

const styles = StyleSheet.create({
  link: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center", alignSelf: "flex-start" },
});
