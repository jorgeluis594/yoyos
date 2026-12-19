/** @jsxImportSource react */
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { movementKindFilters, type MovementKindFilter } from "../domain/stock-movement";
import { StockSheetFrame } from "./stock-sheet-frame";
import { StockVariantSearchSheet } from "./stock-variant-search-sheet";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Tipo» sheet: the seven options of the web select. */
export function StockKindSheet({ value, onChoose, onClose }: { value: MovementKindFilter | null; onChoose: (kind: MovementKindFilter | null) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const options = [null, ...movementKindFilters] as const;
  return <StockSheetFrame title={t("stockKindSheetTitle")} height="60%" onClose={onClose}>
    <View style={styles.list}>
      {options.map((kind) => {
        const selected = value === kind;
        const label = t(`stockKindOption_${kind ?? "all"}`);
        return <Pressable key={kind ?? "all"} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected }} onPress={() => onChoose(kind)}
          style={({ pressed }) => [styles.row, selected || pressed ? { backgroundColor: theme.accent } : null]}>
          <ThemedText style={styles.label}>{label}</ThemedText>
          {selected ? <SymbolView name={{ ios: "checkmark", android: "check" }} size={20} tintColor={theme.primary} /> : null}
        </Pressable>;
      })}
    </View>
  </StockSheetFrame>;
}

/** «Variante» sheet: the same search as «Agregar variante». */
export const StockVariantFilterSheet = StockVariantSearchSheet;

const styles = StyleSheet.create({
  list: { paddingHorizontal: 8, paddingBottom: 16 },
  row: { minHeight: tokens.sizing.listRowMobileMinHeight, paddingHorizontal: tokens.spacing["4"], flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], borderRadius: tokens.radius.control },
  label: { flex: 1 },
});
