/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { ThemedText } from '@mobile/components/themed-text';
import { useTheme } from '@mobile/hooks/use-theme';
import tokens from '../../../../../docs/design-tokens.json';

/** `description` is a second line under the label; a disabled option is shown but cannot be chosen. */
export type ChipOption = { value: string; label: string; description?: string; disabled?: boolean };

/** A few mutually exclusive choices as wrapping chips; nothing is chosen until the seller taps one. */
export function ChipGroup({ options, value, onValueChange, disabled = false, accessibilityLabel }: {
  options: readonly ChipOption[]; value: string | null; onValueChange: (value: string) => void; disabled?: boolean; accessibilityLabel: string }) {
  const theme = useTheme();
  return <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={styles.chips}>
    {options.map(option => {
      const selected = value === option.value;
      const blocked = disabled || option.disabled === true;
      return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: blocked }} accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label} disabled={blocked}
        onPress={() => onValueChange(option.value)}
        style={({ pressed }) => [styles.chip, { borderColor: selected ? theme.accent : theme.border, backgroundColor: selected || pressed ? theme.accent : 'transparent', opacity: option.disabled ? 0.5 : 1 }]}>
        {selected ? <SymbolView name={{ ios: 'checkmark', android: 'check' }} size={16} tintColor={theme.primary} /> : null}
        <View>
          <ThemedText type="small" style={{ color: selected ? theme.primary : theme.text }}>{option.label}</ThemedText>
          {option.description ? <ThemedText type="small" themeColor="textSecondary">{option.description}</ThemedText> : null}
        </View>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: 14, borderRadius: 24, borderWidth: tokens.sizing.borderWidth, flexDirection: 'row', alignItems: 'center', gap: 6 },
});
