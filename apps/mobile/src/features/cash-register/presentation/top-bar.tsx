/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The bar of the register screens, which hide the tab bar: back, the title and an action. */
export function RegisterTopBar({ title, onBack, children }: { title: string; onBack: () => void; children?: ReactNode }) {
  const { t } = useTranslation();
  const theme = useTheme();
  return <View style={[styles.bar, { borderBottomColor: theme.border }]}>
    <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={onBack}
      style={({ pressed }) => [styles.back, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
      <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
    </Pressable>
    <ThemedText type="subtitle" accessibilityRole="header" style={styles.title}>{title}</ThemedText>
    {children}
  </View>;
}

const styles = StyleSheet.create({
  bar: { minHeight: tokens.layout.appHeaderMinHeight, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.spacing["2"], paddingLeft: tokens.spacing["1"], paddingRight: tokens.spacing["4"], paddingVertical: tokens.spacing["1"], borderBottomWidth: tokens.sizing.borderWidth },
  back: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  title: { flex: 1, minWidth: 120 },
});
