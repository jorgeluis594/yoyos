import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Modal } from "@mobile/components/ui/modal";
import { SafeAreaView } from "react-native-safe-area-context";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

/** One button per place, the current one highlighted; for a sheet or a screen that lists them itself. */
export function PlaceOptions({ options, value, onPress }: {
  options: readonly Readonly<{ id: string; name: string }>[]; value: string | null; onPress: (id: string) => void;
}) {
  return options.map((option) => <Button key={option.id} variant={option.id === value ? "default" : "outline"} onPress={() => onPress(option.id)}>{option.name}</Button>);
}

/** Floating sheet that picks one place of a short list. */
export function PlaceSheet({ visible, title, options, value, onSelect, onClose }: {
  visible: boolean; title: string; options: readonly Readonly<{ id: string; name: string }>[]; value: string | null; onSelect: (id: string) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const theme = useTheme();
  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.flex}>
      <Pressable style={styles.scrim} accessible={false} importantForAccessibility="no" accessibilityElementsHidden onPress={onClose} />
      <SafeAreaView edges={["bottom"]} style={[styles.sheet, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
        <View style={styles.header}>
          <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{title}</ThemedText>
          <Button variant="ghost" onPress={onClose}>{t("detailClose")}</Button>
        </View>
        <ScrollView contentContainerStyle={styles.options}>
          <PlaceOptions options={options} value={value} onPress={(id) => { onClose(); if (id !== value) onSelect(id); }} />
        </ScrollView>
      </SafeAreaView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: { maxHeight: "80%", borderTopLeftRadius: tokens.radius.overlay, borderTopRightRadius: tokens.radius.overlay, borderTopWidth: tokens.sizing.borderWidth },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 8 },
  options: { gap: 12, padding: 16 },
});
