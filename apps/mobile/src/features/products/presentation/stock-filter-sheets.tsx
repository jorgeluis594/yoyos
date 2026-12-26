/** @jsxImportSource react */
import { Pressable, ScrollView, StyleSheet } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { movementKindFilters, type MovementKindFilter } from "../domain/stock-movement";
import { StockSheetFrame } from "./stock-sheet-frame";
import { StockVariantSearchSheet } from "./stock-variant-search-sheet";
import tokens from "../../../../../../docs/design-tokens.json";

type SheetOption = Readonly<{ key: string; value: string | null; label: string }>;

function OptionSheet({ title, options, value, onChoose, onClose }: {
  title: string; options: readonly SheetOption[]; value: string | null; onChoose: (value: string | null) => void; onClose: () => void;
}) {
  const theme = useTheme();
  return <StockSheetFrame title={title} height="60%" onClose={onClose}>
    <ScrollView contentContainerStyle={styles.list}>
      {options.map((option) => {
        const selected = value === option.value;
        return <Pressable key={option.key} accessibilityRole="button" accessibilityLabel={option.label} accessibilityState={{ selected }} onPress={() => onChoose(option.value)}
          style={({ pressed }) => [styles.row, selected || pressed ? { backgroundColor: theme.accent } : null]}>
          <ThemedText style={styles.label}>{option.label}</ThemedText>
          {selected ? <SymbolView name={{ ios: "checkmark", android: "check" }} size={20} tintColor={theme.primary} /> : null}
        </Pressable>;
      })}
    </ScrollView>
  </StockSheetFrame>;
}

/** «Tipo» sheet: the seven options of the web select. */
export function StockKindSheet({ value, onChoose, onClose }: { value: MovementKindFilter | null; onChoose: (kind: MovementKindFilter | null) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const options = [null, ...movementKindFilters].map((kind) => ({ key: kind ?? "all", value: kind, label: t(`stockKindOption_${kind ?? "all"}`) }));
  return <OptionSheet title={t("stockKindSheetTitle")} options={options} value={value} onClose={onClose} onChoose={(chosen) => onChoose(chosen as MovementKindFilter | null)} />;
}

/** «Almacén» sheet of the history: «Todos los almacenes» and the person's. */
export function StockWarehouseSheet({ warehouses, value, onChoose, onClose }: {
  warehouses: readonly Readonly<{ id: string; name: string }>[]; value: string | null; onChoose: (warehouseId: string | null) => void; onClose: () => void;
}) {
  const { t } = useTranslation();
  const options = [{ key: "all", value: null, label: t("stockWarehouseAll") }, ...warehouses.map((warehouse) => ({ key: warehouse.id, value: warehouse.id, label: warehouse.name }))];
  return <OptionSheet title={t("stockWarehouse")} options={options} value={value} onChoose={onChoose} onClose={onClose} />;
}

/** «Variante» sheet: the same search as «Agregar variante». */
export const StockVariantFilterSheet = StockVariantSearchSheet;

const styles = StyleSheet.create({
  list: { paddingHorizontal: 8, paddingBottom: 16 },
  row: { minHeight: tokens.sizing.listRowMobileMinHeight, paddingHorizontal: tokens.spacing["4"], flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], borderRadius: tokens.radius.control },
  label: { flex: 1 },
});
