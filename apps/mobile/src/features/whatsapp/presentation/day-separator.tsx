import { StyleSheet } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import tokens from "../../../../../../docs/design-tokens.json";

/** A day between messages; a screen reader reads it as a heading with the date written out. */
export function DaySeparator({ text, spoken }: Readonly<{ text: string; spoken: string }>) {
  return <ThemedText themeColor="textSecondary" accessibilityRole="header" accessibilityLabel={spoken} style={styles.day}>{text}</ThemedText>;
}

const { caption } = tokens.typography.roles;
const styles = StyleSheet.create({
  day: { alignSelf: "center", marginTop: tokens.spacing["4"], marginBottom: tokens.spacing["1"], fontSize: caption.size, lineHeight: caption.lineHeight, fontWeight: "500" },
});
