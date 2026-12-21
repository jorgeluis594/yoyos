import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Platform, useWindowDimensions } from 'react-native';

/** A symbol whose box grows with the text size. Android draws symbols as text, so the fixed box of `SymbolView` cuts them with large text. */
export function ScaledSymbol({ size = 24, style, ...props }: SymbolViewProps & { size?: number }) {
  const { fontScale } = useWindowDimensions();
  const box = Platform.OS === 'android' ? size * fontScale : size;
  return <SymbolView {...props} size={size} style={[{ width: box, height: box }, style]} />;
}
