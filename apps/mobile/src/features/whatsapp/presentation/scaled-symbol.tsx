/** @jsxImportSource react */
import { useWindowDimensions } from "react-native";
import { SymbolView, type SymbolViewProps } from "expo-symbols";

/**
 * A symbol whose box grows with the system font size.
 * On Android the glyph is drawn as text, so it grows with the font scale while the box of `SymbolView` stays at `size`,
 * which cuts the glyph at large font sizes.
 */
export function ScaledSymbol({ size = 24, style, ...rest }: SymbolViewProps) {
  const { fontScale } = useWindowDimensions();
  const box = Math.ceil(size * Math.max(fontScale, 1));
  return <SymbolView size={size} style={[{ width: box, height: box }, style]} {...rest} />;
}
