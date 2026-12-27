import { useState } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join("");

/** A product's photo, or its initials without one. */
export function ProductPhoto({ name, url, style }: Readonly<{ name: string; url: string | null; style: StyleProp<ViewStyle> }>) {
  const theme = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  return <View style={[styles.box, { backgroundColor: theme.secondary }, style]}>
    {url && failed !== url ? <Image source={{ uri: url }} style={styles.photo} contentFit="cover" onError={() => setFailed(url)} accessibilityIgnoresInvertColors />
      : <ThemedText type="subtitle" themeColor="textSecondary">{initials(name)}</ThemedText>}
  </View>;
}

const styles = StyleSheet.create({
  box: { alignItems: "center", justifyContent: "center", overflow: "hidden" },
  photo: { width: "100%", height: "100%" },
});
