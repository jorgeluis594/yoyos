import type { ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type TextProps } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type HeadingAction = Readonly<{ label: string; accessibilityLabel?: string; disabled: boolean; onPress: () => void }>;

/** One section of the order detail: its heading with an optional action («Editar») and its content. */
export function DetailCard({ title, action, onLayout, children }: { title: string; action?: HeadingAction; onLayout?: (event: LayoutChangeEvent) => void; children: ReactNode }) {
  const theme = useTheme();
  return <View onLayout={onLayout} style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View style={styles.header}>
      <ThemedText type="subtitle" accessibilityRole="header" style={styles.title}>{title}</ThemedText>
      {action ? <Button variant="link" disabled={action.disabled} accessibilityLabel={action.accessibilityLabel} onPress={action.onPress}>{action.label}</Button> : null}
    </View>
    {children}
  </View>;
}

/** The secondary line of the detail: compact, regular weight and muted. */
export function DetailNote({ style, ...props }: TextProps) {
  return <ThemedText type="small" themeColor="textSecondary" style={[styles.note, style]} {...props} />;
}

const styles = StyleSheet.create({
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["1"], paddingBottom: tokens.spacing["4"], gap: tokens.spacing["2"] },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], minHeight: tokens.sizing.touchTargetMinSize },
  title: { flex: 1 },
  note: { fontWeight: "400" },
});
