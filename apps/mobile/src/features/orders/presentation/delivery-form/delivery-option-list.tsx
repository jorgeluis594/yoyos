/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet, View } from "react-native";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../../docs/design-tokens.json";

/** `price` is only the amount, which stays whole on one line; how it is paid and any other text go in `details`, under the title. */
export type DeliveryOptionItem = Readonly<{ key: string; title: string; price: string; details: readonly string[] }>;

/** Every way to ship the order as one list of radio rows, each with its price and what goes with it. */
export function DeliveryOptionList({ label, options, value, disabled = false, onChange }: {
  label: string; options: readonly DeliveryOptionItem[]; value: string; disabled?: boolean; onChange: (key: string) => void;
}) {
  const theme = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.list}>
    {options.map(option => {
      const checked = option.key === value;
      return <Pressable key={option.key} accessibilityRole="radio" accessibilityState={{ checked, disabled }} disabled={disabled}
        accessibilityLabel={[option.title, option.price, ...option.details].filter(Boolean).join(", ")} onPress={() => onChange(option.key)}
        style={[styles.row, { borderColor: checked ? theme.primary : theme.border, opacity: disabled ? 0.5 : 1 }]}>
        <View style={[styles.radio, { borderColor: checked ? theme.primary : theme.input }]}>
          {checked ? <View style={[styles.dot, { backgroundColor: theme.primary }]} /> : null}
        </View>
        <View style={styles.flex}>
          <ThemedText>{option.title}</ThemedText>
          {option.details.map(detail => <ThemedText key={detail} type="small" themeColor="textSecondary">{detail}</ThemedText>)}
        </View>
        {option.price ? <ThemedText style={styles.price} numberOfLines={1}>{option.price}</ThemedText> : null}
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  list: { gap: tokens.spacing["2"] },
  flex: { flex: 1 },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], minHeight: tokens.sizing.touchTargetMinSize, borderWidth: 1.5, borderRadius: tokens.radius.card, padding: tokens.spacing["3"] },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  dot: { width: 10, height: 10, borderRadius: 5 },
  price: { fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 0 },
});
