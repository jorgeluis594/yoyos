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
  // One basis for every tile, wide enough for the longest word of either line, so none is broken in the middle.
  const labelWidth = longestWordWidth(options.map(option => option.label), labelCharWidth);
  const descriptionWidth = longestWordWidth(options.map(option => option.description ?? ''), () => descriptionCharWidth);
  const tileBasis = Math.max(tileMinWidth, labelWidth + tileInset, descriptionWidth + tileInset) * fontScale;
  return <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={styles.chips}>
    {options.map(option => {
      const selected = value === option.value;
      const blocked = disabled || option.disabled === true;
      return <Pressable key={option.value} accessibilityRole="radio" accessibilityState={{ checked: selected, disabled: blocked }} accessibilityLabel={option.description ? `${option.label}, ${option.description}` : option.label} disabled={blocked}
        onPress={() => onValueChange(option.value)}
        style={({ pressed }) => [tiles ? [styles.tile, { flexBasis: tileBasis }] : styles.chip, {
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
/** A generous width of a character of the label: an M or a W, another capital, any other. */
const labelCharWidth = (char: string) => /[mw]/i.test(char) ? 15 : /\p{Lu}/u.test(char) ? 12 : 9.6;
/** The same for the smaller description. */
const descriptionCharWidth = 6;
const longestWordWidth = (texts: readonly string[], charWidth: (char: string) => number) =>
  Math.max(0, ...texts.flatMap(text => text.split(/\s+/).map(word => [...word].reduce((width, char) => width + charWidth(char), 0))));
/** The padding and borders around the text of a tile. */
const tileInset = tokens.spacing['1'] * 2 + tokens.sizing.focusWidth * 2;

const styles = StyleSheet.create({
  tile: { flexGrow: 1, maxWidth: '100%', minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: tokens.spacing['1'], paddingVertical: tokens.spacing['1'], borderRadius: tokens.radius.control, alignItems: 'center', justifyContent: 'center' },
  centered: { alignItems: 'center' },
  center: { textAlign: 'center' },
  caption: { textAlign: 'center', fontSize: tokens.typography.roles.caption.size, lineHeight: tokens.typography.roles.caption.lineHeight },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: tokens.sizing.touchTargetMinSize, paddingHorizontal: 14, borderRadius: 24, borderWidth: tokens.sizing.borderWidth, flexDirection: 'row', alignItems: 'center', gap: 6 },
});
