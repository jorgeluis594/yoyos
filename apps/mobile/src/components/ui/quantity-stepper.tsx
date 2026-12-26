/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Input } from "@mobile/components/ui/input";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../docs/design-tokens.json";

function wholeNumber(value: string, blank: number, signed: boolean): number | null {
  if (value.trim() === "") return blank;
  return (signed ? /^-?\d+$/ : /^\d+$/).test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
}

const minus = "\u2212";
/** «+12» and «−2» with the typographic minus; text that is not a whole number yet (a lone «-») is shown as typed. */
const signedText = (value: string) => /^-?\d+$/.test(value) ? (Number(value) > 0 ? `+${value}` : value.replace("-", minus)) : value.replace("-", minus);
/** What the field holds after typing: no plus sign, ASCII minus. */
const typedValue = (text: string) => text.replace(minus, "-").replace(/^\+/, "");

/** Whole-number field with minus/plus buttons; typing stays possible and validation belongs to the caller. */
export function QuantityStepper({ value, onChange, disabled, min = 0, max = Number.MAX_SAFE_INTEGER, signed = false, accessibilityLabel, decreaseLabel, increaseLabel }: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  min?: number;
  max?: number;
  /** Shows «+12» / «−2» and accepts a minus sign; an empty field counts as 0 and `min` may be negative. */
  signed?: boolean;
  accessibilityLabel: string;
  decreaseLabel: string;
  increaseLabel: string;
}) {
  const theme = useTheme();
  const blank = signed ? 0 : min;
  const current = wholeNumber(value, blank, signed);
  const canDecrease = !disabled && current !== null && current > min;
  const canIncrease = !disabled && current !== null && current < max;
  const step = (label: string, enabled: boolean, next: () => string, icon: { ios: "minus" | "plus"; android: "remove" | "add" }) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !enabled }} disabled={!enabled}
      onPress={() => onChange(next())}
      style={({ pressed }) => [styles.step, { backgroundColor: pressed ? theme.accent : theme.secondary, opacity: enabled ? 1 : 0.5 }]}>
      <ScaledSymbol name={icon} size={tokens.sizing.iconAction} tintColor={theme.secondaryForeground} />
    </Pressable>;
  return <View style={styles.row}>
    {step(decreaseLabel, canDecrease, () => String((current ?? blank) - 1), { ios: "minus", android: "remove" })}
    <Input value={signed ? signedText(value) : value} onChangeText={signed ? (text) => onChange(typedValue(text)) : onChange}
      keyboardType={signed ? Platform.select({ ios: "numbers-and-punctuation", default: "numeric" }) : "number-pad"} placeholder={String(blank)} accessibilityLabel={accessibilityLabel} style={styles.input} />
    {step(increaseLabel, canIncrease, () => String((current ?? blank) + 1), { ios: "plus", android: "add" })}
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "stretch", gap: tokens.spacing["1"] },
  step: { width: tokens.sizing.touchTargetMinSize, minHeight: tokens.sizing.touchTargetMinSize, borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center" },
  input: { flex: 1, minWidth: 0, textAlign: "center", paddingHorizontal: tokens.spacing["1"], fontVariant: ["tabular-nums"] },
});
