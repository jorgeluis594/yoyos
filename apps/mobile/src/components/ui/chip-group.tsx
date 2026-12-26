/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { Pressable, StyleSheet, View, useWindowDimensions } from 'react-native';
import { SymbolView } from 'expo-symbols';

import { ThemedText } from '@mobile/components/themed-text';
import { useTheme } from '@mobile/hooks/use-theme';
import tokens from '../../../../../docs/design-tokens.json';

/** `description` is a second line under the label; a disabled option is shown but cannot be chosen. */
export type ChipOption = { value: string; label: string; description?: string; disabled?: boolean };

/**
 * A few mutually exclusive choices as wrapping chips; nothing is chosen until the seller taps one. `tiles` shares the width of the row
 * in equal boxes, with the description centered under the label: the choice of a variant.
 */
export function ChipGroup({ options, value, onValueChange, disabled = false, accessibilityLabel, variant = 'chips' }: {
  options: readonly ChipOption[]; value: string | null; onValueChange: (value: string) => void; disabled?: boolean; accessibilityLabel: string; variant?: 'chips' | 'tiles' }) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const tiles = variant === 'tiles';
  return <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={styles.chips}>
    {options.map(option => {
      const selected = value === option.value;
      const blocked = disabled || option.disabled === true;
      return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: blocked }} accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label} disabled={blocked}
        onPress={() => onValueChange(option.value)}
        style={({ pressed }) => [tiles ? [styles.tile, { minWidth: tileMinWidth * fontScale }] : styles.chip, {
          // The wider border tells the chosen tile apart without its color.
          borderColor: selected ? tiles ? theme.primary : theme.accent : tiles ? theme.input : theme.border, borderWidth: tiles && selected ? tokens.sizing.focusWidth : tokens.sizing.borderWidth,
          backgroundColor: selected || pressed ? theme.accent : 'transparent', opacity: option.disabled ? 0.5 : 1 }]}>
        {selected && !tiles ? <SymbolView name={{ ios: 'checkmark', android: 'check' }} size={16} tintColor={theme.primary} /> : null}
        <View style={tiles ? styles.centered : undefined}>
          <ThemedText type={tiles ? 'default' : 'small'} style={[tiles ? styles.center : null, { color: selected && !tiles ? theme.primary : theme.text }]}>{option.label}</ThemedText>
          {option.description ? <ThemedText type="small" themeColor="textSecondary" style={tiles ? styles.caption : undefined}>{option.description}</ThemedText> : null}
        </View>
      </Pressable>;
    })}
  </View>;
}

/** Four sizes fit side by side on a screen 360 wide. */
const tileMinWidth = 64;

const styles = StyleSheet.create({
  tile: { flexGrow: 1, flexBasis: 0, minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: tokens.spacing['1'], paddingVertical: tokens.spacing['1'], borderRadius: tokens.radius.control, alignItems: 'center', justifyContent: 'center' },
  centered: { alignItems: 'center' },
  center: { textAlign: 'center' },
  caption: { textAlign: 'center', fontSize: tokens.typography.roles.caption.size, lineHeight: tokens.typography.roles.caption.lineHeight },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: 14, borderRadius: 24, borderWidth: tokens.sizing.borderWidth, flexDirection: 'row', alignItems: 'center', gap: 6 },
});
