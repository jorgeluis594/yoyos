/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { categoryLimits, type CategoryChip } from "@shared/product-categories";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { announceFocus } from "@mobile/components/announce-focus";
import { CategoryPickerSheet } from "./category-picker-sheet";
import type { CategorySource } from "./use-category-source";
import tokens from "../../../../../../docs/design-tokens.json";

/** The visible «×»; its hit slop completes the app's touch target. */
const removeSize = 24;

type Props = Readonly<{
  chips: readonly CategoryChip[];
  onChange: (chips: readonly CategoryChip[]) => void;
  source: CategorySource;
  /** The refusal of the last save about the categories. */
  error?: string;
  disabled?: boolean;
}>;

/** The «Categorías» card of the product form: chips in assignment order and a sheet that opens from «Agregar categoría». */
export function ProductCategoriesCard({ chips, onChange, source, error, disabled = false }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const [refocus, setRefocus] = useState(0);
  const addLink = useRef<View>(null);
  const full = chips.length >= categoryLimits.perProduct;
  // Focus returns to the link once the new chips are rendered (the link may only exist again after a removal at the limit).
  useEffect(() => {
    if (refocus === 0) return;
    const timer = setTimeout(() => announceFocus(addLink.current), 250);
    return () => clearTimeout(timer);
  }, [refocus]);

  const change = (next: readonly CategoryChip[]) => { onChange(next); setRefocus((value) => value + 1); };
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <ThemedText type="small" accessibilityRole="header" style={styles.heading}>{t("categoriesTitle")}</ThemedText>
    <ThemedText type="small" themeColor="textSecondary">{t("categoriesCaption")}</ThemedText>
    {chips.length > 0 ? <View style={styles.chips}>
      {chips.map((chip, index) => <View key={`${chip.id ?? "new"}-${index}`} style={[styles.chip, { backgroundColor: theme.secondary, borderColor: theme.border }]}>
        <ThemedText type="small" style={styles.chipText}>{chip.name}</ThemedText>
        <Pressable accessibilityRole="button" accessibilityLabel={t("removeCategory", { name: chip.name })} accessibilityState={{ disabled }} disabled={disabled}
          hitSlop={(tokens.sizing.touchTargetMinSize - removeSize) / 2} onPress={() => change(chips.filter((_, other) => other !== index))} style={styles.remove}>
          <SymbolView name={{ ios: "xmark", android: "close" }} size={12} tintColor={theme.textSecondary} />
        </Pressable>
      </View>)}
    </View> : null}
    {full ? <ThemedText type="small" themeColor="textSecondary">{t("categoryProductLimit", { max: categoryLimits.perProduct })}</ThemedText>
      : <Pressable ref={addLink} accessibilityRole="button" accessibilityLabel={t("addCategory")} accessibilityState={{ disabled }} disabled={disabled} onPress={() => setOpen(true)} style={styles.link}>
        <SymbolView name={{ ios: "plus", android: "add" }} size={14} tintColor={theme.textSecondary} />
        <ThemedText type="small" themeColor="textSecondary" style={styles.linkText}>{t("addCategory")}</ThemedText>
      </Pressable>}
    {error ? <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{error}</ThemedText> : null}
    <CategoryPickerSheet visible={open} chips={chips} source={source} onClose={() => setOpen(false)}
      onChoose={(chip) => { setOpen(false); change([...chips, chip]); }} />
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["2"] },
  heading: { fontWeight: 600 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"], paddingVertical: tokens.spacing["1"] },
  chip: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"], maxWidth: "100%", borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, paddingVertical: tokens.spacing["1"], paddingLeft: tokens.spacing["2"], paddingRight: tokens.spacing["1"] },
  chipText: { flexShrink: 1 },
  remove: { width: removeSize, height: removeSize, alignItems: "center", justifyContent: "center" },
  link: { minHeight: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"], alignSelf: "flex-start" },
  linkText: { textDecorationLine: "underline" },
});
