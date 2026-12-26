import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** The two letters on the product tile: the first letters of its first two words. */
export const productInitials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(word => word.charAt(0).toUpperCase()).join("");

/** A product's photo, or its initials without one. */
export function ProductTile({ name, url }: Readonly<{ name: string; url: string | null | undefined }>) {
  const theme = useTheme();
  const [failed, setFailed] = useState<string | null>(null);
  return <View style={[styles.tile, { backgroundColor: theme.secondary }]}>
    {url && failed !== url ? <Image source={{ uri: url }} style={styles.photo} contentFit="cover" onError={() => setFailed(url)} accessibilityIgnoresInvertColors />
      : <ThemedText type="smallBold" themeColor="textSecondary">{productInitials(name)}</ThemedText>}
  </View>;
}

const styles = StyleSheet.create({
  tile: { width: 40, height: 40, borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  photo: { width: "100%", height: "100%" },
});
