import { StyleSheet, View } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import tokens from "../../../../../../docs/design-tokens.json";

type Action = Readonly<{ label: string; onPress: () => void }>;

/**
 * The notice of a print over the current screen. It is drawn in the stack of printing notices, outside the providers
 * of whoever places it, so it receives its texts. The card is not a button; its buttons are.
 */
export function DispatchPrintCard({ text, detail, view, stop }: Readonly<{ text: string; detail?: string | null; view?: Action; stop?: Action }>) {
  return <ThemedView type="backgroundElement" style={styles.card} testID="dispatch-print-card">
    <View accessibilityLiveRegion="polite">
      <ThemedText type="smallBold">{text}</ThemedText>
      {detail ? <ThemedText type="small" themeColor="textSecondary">{detail}</ThemedText> : null}
    </View>
    {view || stop ? <View style={styles.actions}>
      {view ? <Button variant="secondary" onPress={view.onPress}>{view.label}</Button> : null}
      {stop ? <Button variant="ghost" onPress={stop.onPress}>{stop.label}</Button> : null}
    </View> : null}
  </ThemedView>;
}

const styles = StyleSheet.create({
  card: { borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["2"], elevation: 8, shadowColor: "#000", shadowOpacity: 0.2, shadowRadius: 10 },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
});
