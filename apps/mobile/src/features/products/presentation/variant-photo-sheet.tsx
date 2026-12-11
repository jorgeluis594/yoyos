/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import type { EditorRow } from "@shared/product-variants";
import { Button } from "@mobile/components/ui/button";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { chooserPreselection, type PhotoChoice } from "@shared/variant-photos";
import tokens from "../../../../../../docs/design-tokens.json";

// Four tiles and their gaps fit the 326 px of a 360 px screen.
const tile = 74;
/** `undefined`: nothing chosen yet; `null`: «Sin foto». */
type Picked = string | null | undefined;

export type VariantPhotoSubtitle = Readonly<{ kind: "one"; name: string }> | Readonly<{ kind: "many"; count: number }>;

/** The chooser: one of the product's uploaded photos, or none, for the selected variants. Applying only writes pending edits. */
export function VariantPhotoSheet({ rows, subtitle, chipNames, choices, hasPhotos, onApply, onClose }: {
  rows: readonly EditorRow[];
  subtitle: VariantPhotoSubtitle;
  chipNames: string;
  choices: readonly PhotoChoice[];
  hasPhotos: boolean;
  onApply: (photoId: string | null) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [picked, setPicked] = useState<Picked>(() => {
    const start = chooserPreselection(rows, choices);
    return start.kind === "photo" ? start.imageId : start.kind === "none" ? null : undefined;
  });
  const count = rows.length;
  const empty = choices.length === 0;
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.scrim}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("close")} style={styles.dismiss} onPress={onClose} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <ThemedText type="subtitle" accessibilityRole="header">{t("choosePhoto")}</ThemedText>
        <ThemedText type="small" themeColor="textSecondary">{subtitle.kind === "one" ? t("photoSheetForOne", { name: subtitle.name }) : t("photoSheetForMany", { count: subtitle.count })}</ThemedText>
        {empty ? <>
          <ThemedText type="small">{hasPhotos ? t("photosNotReady") : t("noPhotosToChoose")}</ThemedText>
          <Button variant="secondary" onPress={onClose}>{t("close")}</Button>
        </> : <>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.grid}>
            <Pressable accessibilityRole="radio" accessibilityLabel={t("noPhoto")} accessibilityState={{ checked: picked === null }} onPress={() => setPicked(null)}
              style={[styles.none, { borderColor: picked === null ? theme.primary : theme.border, borderWidth: picked === null ? 2 : tokens.sizing.borderWidth }]}>
              <ThemedText type="smallBold">{t("noPhoto")}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">{t("noPhotoHelp")}</ThemedText>
              {picked === null ? <Check /> : null}
            </Pressable>
            <View style={styles.photos}>
              {choices.map((choice) => {
                const on = picked === choice.imageId;
                const name = [t("photoPosition", { position: choice.number, total: choice.total }), choice.primary ? t("photoPrimaryWord") : null].filter(Boolean).join(", ");
                return <Pressable key={choice.imageId} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked: on }} onPress={() => setPicked(choice.imageId)}
                  style={[styles.tile, { borderColor: on ? theme.primary : theme.border, borderWidth: on ? 2 : tokens.sizing.borderWidth, backgroundColor: theme.secondary }]}>
                  <Image source={{ uri: choice.url }} style={styles.image} contentFit="cover" cachePolicy="memory-disk" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
                  {choice.primary ? <View style={[styles.badge, { backgroundColor: theme.backgroundElement }]}><ThemedText type="small">{t("photoPrimary")}</ThemedText></View> : null}
                  {on ? <Check /> : null}
                </Pressable>;
              })}
            </View>
          </ScrollView>
          {count > 1 ? <ThemedText type="small" themeColor="textSecondary">{chipNames ? t("applyToSelectedBy", { count, chips: chipNames }) : t("applyToSelected", { count })}</ThemedText> : null}
          <Button onPress={() => { if (picked !== undefined) onApply(picked); }} disabled={picked === undefined}>{t("apply")}</Button>
          <Button variant="ghost" onPress={onClose}>{t("cancel")}</Button>
        </>}
      </SafeAreaView>
    </View>
  </Modal>;
}

function Check() {
  const theme = useTheme();
  return <View style={[styles.check, { backgroundColor: theme.primary }]}><SymbolView name={{ ios: "checkmark", android: "check" }} size={14} tintColor={theme.primaryForeground} /></View>;
}

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0, 0, 0, 0.5)" },
  dismiss: { flex: 1 },
  sheet: { maxHeight: "85%", gap: tokens.spacing["3"], padding: tokens.spacing["4"], borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderWidth: tokens.sizing.borderWidth, borderBottomWidth: 0 },
  scroll: { flexGrow: 0 },
  grid: { gap: tokens.spacing["3"] },
  none: { minHeight: tokens.sizing.touchTargetMinSize, borderRadius: tokens.radius.control, padding: tokens.spacing["3"] },
  photos: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  tile: { width: tile, height: tile, borderRadius: tokens.radius.control, overflow: "hidden" },
  image: { width: "100%", height: "100%" },
  badge: { position: "absolute", left: 2, bottom: 2, borderRadius: tokens.radius.control, paddingHorizontal: 4 },
  check: { position: "absolute", top: 4, right: 4, width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
});
