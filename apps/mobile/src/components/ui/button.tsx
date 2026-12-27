/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useState } from 'react';
import type { SymbolViewProps } from 'expo-symbols';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { interStyle } from '@mobile/constants/typography';
import { ScaledSymbol } from '@mobile/components/ui/scaled-symbol';
import tokens from '../../../../../docs/design-tokens.json';
import { useTheme } from '@mobile/hooks/use-theme';

export type ButtonProps = {
  children: string;
  onPress: () => void;
  /** `outline` is a card-colored button on the page background; `link` is the brand-colored action of a card heading, flush with the card's right edge. */
  variant?: 'default' | 'secondary' | 'outline' | 'ghost' | 'link' | 'destructive';
  /** A symbol before the text. */
  icon?: SymbolViewProps['name'];
  disabled?: boolean;
  loading?: boolean;
  /** Announced as busy by a button that tells what it is doing in its own words. */
  busy?: boolean;
  /** For a button that toggles one of several choices: announced as selected or not. */
  selected?: boolean;
  /** Less side padding, for buttons that share a narrow row. */
  compact?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

export function Button({ children, onPress, variant = 'default', icon, disabled = false, loading = false, busy = loading, selected, compact = false, accessibilityLabel, accessibilityHint }: ButtonProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const blocked = disabled || loading;
  const foreground = variant === 'default' ? theme.primaryForeground
    : variant === 'destructive' ? theme.destructiveForeground
    : variant === 'secondary' ? theme.secondaryForeground
    : variant === 'link' ? theme.primary : theme.text;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? children}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: blocked, busy, selected }}
      disabled={blocked}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => [
        styles.button,
        compact && styles.compact,
        variant === 'link' && styles.link,
        {
          backgroundColor: variant === 'default' ? (pressed ? theme.primaryPressed : theme.primary)
            : variant === 'destructive' ? (pressed ? theme.destructivePressed : theme.destructive)
            : variant === 'secondary' ? (pressed ? theme.accent : theme.secondary)
            : variant === 'outline' ? (pressed ? theme.accent : theme.backgroundElement)
            : pressed ? theme.accent : 'transparent',
          borderColor: focused ? (variant === 'default' || variant === 'destructive' ? foreground : theme.ring) : variant === 'outline' ? theme.border : 'transparent',
          ...(variant === 'outline' && !focused ? styles.outline : null),
          opacity: blocked ? 0.5 : 1,
        },
        // The outline padding above wins over `compact`; a label beside an icon needs the room to break between words.
        compact && icon ? styles.compact : null,
      ]}
    >
      {icon ? <View style={[styles.withIcon, { opacity: loading ? 0 : 1 }]}>
        <ScaledSymbol name={icon} size={tokens.sizing.iconAction} tintColor={foreground} />
        <Text style={[styles.label, styles.shrink, { color: foreground }]}>{children}</Text>
      </View> : <Text style={[styles.label, { color: foreground, opacity: loading ? 0 : 1 }]}>{children}</Text>}
      {loading && <View pointerEvents="none" style={styles.spinner}><ActivityIndicator color={foreground} /></View>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: tokens.sizing.touchTargetMinSize,
    borderRadius: tokens.radius.control,
    borderWidth: tokens.sizing.focusWidth,
    paddingHorizontal: tokens.spacing['4'],
    paddingVertical: tokens.spacing['2'],
    justifyContent: 'center',
    alignItems: 'center',
  },
  // The focus ring is wider than the resting border; the padding keeps the size when it appears.
  outline: { borderWidth: tokens.sizing.borderWidth, paddingHorizontal: tokens.spacing['2'] + 1, paddingVertical: tokens.spacing['2'] + 1 },
  link: { paddingHorizontal: 0, borderWidth: 0, minWidth: tokens.sizing.touchTargetMinSize, alignItems: 'flex-end' },
  compact: { paddingHorizontal: tokens.spacing['1'] },
  withIcon: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: tokens.spacing['2'] },
  shrink: { flexShrink: 1 },
  label: {
    ...interStyle('600'),
    fontSize: tokens.typography.roles.label.size,
    lineHeight: tokens.typography.roles.label.lineHeight,
    textAlign: 'center',
  },
  spinner: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center' },
});
