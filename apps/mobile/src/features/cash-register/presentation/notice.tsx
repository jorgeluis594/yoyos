import { StyleSheet, View } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** A message that stays on screen and is announced; `error` marks what has to be solved. */
export function Notice({ children, error = false }: { children: string; error?: boolean }) {
  const theme = useTheme();
  return <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite"
    style={[styles.notice, { borderColor: error ? theme.error : theme.border, backgroundColor: theme.backgroundElement }]}>
    <ThemedText type="small" style={error ? { color: theme.error } : undefined}>{children}</ThemedText>
  </View>;
}

const styles = StyleSheet.create({ notice: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, padding: tokens.spacing["3"] } });
