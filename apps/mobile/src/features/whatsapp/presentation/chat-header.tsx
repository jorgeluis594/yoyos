/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** Arrow back, the contact and, under it, the number or username. The contact is one heading for a screen reader. */
export function ChatHeader({ title, subtitle, onBack, action }: Readonly<{ title: string; subtitle: string | null; onBack: () => void; action?: ReactNode }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  return (
    <View style={[styles.bar, { borderBottomColor: theme.border }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={onBack}
        style={({ pressed }) => [styles.back, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
        <ScaledSymbol name={{ ios: "chevron.left", android: "arrow_back" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
      </Pressable>
      <View accessible accessibilityRole="header" accessibilityLabel={subtitle === null ? title : `${title}, ${subtitle}`} style={styles.contact}>
        <ThemedText type="subtitle" numberOfLines={1}>{title}</ThemedText>
        {subtitle !== null ? <ThemedText type="small" themeColor="textSecondary" numberOfLines={1}>{subtitle}</ThemedText> : null}
      </View>
      {action}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { minHeight: tokens.layout.appHeaderMinHeight, flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingLeft: tokens.spacing["1"], paddingRight: tokens.spacing["4"], borderBottomWidth: tokens.sizing.borderWidth },
  back: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  contact: { flex: 1, minWidth: 0 },
});
