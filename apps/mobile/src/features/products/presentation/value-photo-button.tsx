/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { forwardRef } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import type { PhotoField } from "@shared/product-photos";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** What the value row says about the photos of its value. */
export function valuePhotoState(field: PhotoField | undefined) {
  const photos = field?.photos ?? [];
  return {
    count: photos.length,
    uploading: photos.some((photo) => photo.kind === "uploading"),
    failed: photos.filter((photo) => photo.kind === "failed").length,
    rejected: photos.some((photo) => (photo.kind === "saved" || photo.kind === "uploaded") && photo.rejected),
  };
}

/** The line under the value field when a photo of the value failed or was refused by the save; uploading alone shows none. */
export function valuePhotoLine(field: PhotoField | undefined, t: (key: string, options?: Record<string, unknown>) => string): string | null {
  const state = valuePhotoState(field);
  if (state.failed > 0) return t("photosFailed", { count: state.failed });
  return state.rejected ? t("valuePhotoRejectedLine") : null;
}

/** The square button before a value's field: its first photo and count, a spinner while any uploads, a warning when one failed. */
export const ValuePhotoButton = forwardRef<View, {
  name: string;
  field: PhotoField | undefined;
  previewOf: (key: string) => string | null;
  disabled?: boolean;
  onPress: () => void;
}>(function ValuePhotoButton({ name, field, previewOf, disabled = false, onPress }, ref) {
  const { t } = useTranslation();
  const theme = useTheme();
  const state = valuePhotoState(field);
  const first = field?.photos.find((photo) => photo.kind === "saved" || photo.kind === "uploaded" || photo.kind === "uploading");
  const uri = first ? first.kind === "uploading" ? previewOf(first.key) ?? first.previewUrl : first.url : null;
  const label = state.failed > 0 ? t("valuePhotosFailedName", { name, count: state.failed })
    : state.rejected ? t("valuePhotosRejectedName", { name })
    : state.count > 0 ? t("valuePhotosCount", { name, count: state.count }) : t("valuePhotosNone", { name });
  const warning = state.failed > 0 || state.rejected;
  return <Pressable ref={ref} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.button, {
      borderColor: warning ? theme.error : theme.border, borderStyle: state.count === 0 ? "dashed" : "solid",
      backgroundColor: pressed ? theme.secondary : theme.backgroundElement, opacity: disabled ? 0.45 : 1,
    }]}>
    {uri ? <Image source={{ uri }} contentFit="cover" style={styles.image} accessibilityElementsHidden importantForAccessibility="no" />
      : <SymbolView name={{ ios: "photo", android: "image" }} size={tokens.sizing.iconAction} tintColor={theme.textSecondary} />}
    {state.count > 0 ? <View style={[styles.count, { backgroundColor: theme.text }]}><ThemedText type="small" style={[styles.countText, { color: theme.background }]}>{state.count}</ThemedText></View> : null}
    {state.uploading ? <View style={styles.badge}><ActivityIndicator size="small" color={theme.text} /></View> : null}
    {warning ? <View style={styles.badge}><SymbolView name={{ ios: "exclamationmark.triangle.fill", android: "warning" }} size={16} tintColor={theme.error} /></View> : null}
  </Pressable>;
});

const size = tokens.sizing.touchTargetMinSize;
const styles = StyleSheet.create({
  button: { width: size, height: size, borderWidth: 1, borderRadius: 8, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  image: { width: "100%", height: "100%" },
  count: { position: "absolute", right: 0, bottom: 0, minWidth: 16, paddingHorizontal: 3, borderTopLeftRadius: 6, alignItems: "center" },
  countText: { fontSize: 11, lineHeight: 14 },
  badge: { position: "absolute", top: 1, left: 1, borderRadius: 8, backgroundColor: "rgba(255,255,255,0.8)", padding: 1 },
});
