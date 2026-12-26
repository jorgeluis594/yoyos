import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { unitsIn, type WarehouseStock } from "./use-warehouse-stock";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Stock por almacén»: one line per warehouse with the variant's units. A failed read shows a retry, never a 0. */
export function StockByWarehouse({ stock, variantId }: { stock: WarehouseStock; variantId: string }) {
  const { t } = useTranslation();
  const theme = useTheme();
  return <View style={styles.block}>
    <ThemedText type="smallBold" accessibilityRole="header">{t("stockByWarehouse")}</ThemedText>
    {stock.failed ? <View style={styles.failed}>
      <ThemedText type="small" accessibilityRole="alert">{t("stockByWarehouseError")}</ThemedText>
      <Button variant="secondary" onPress={stock.retry}>{t("stockRetry")}</Button>
    </View>
      : !stock.data ? <View accessible accessibilityLabel={t("stockByWarehouseLoading")} style={[styles.skeleton, { backgroundColor: theme.backgroundSelected }]} />
      : stock.data.warehouses.map((warehouse) => <View key={warehouse.id} accessible style={styles.line}>
        <ThemedText type="small" themeColor="textSecondary" style={styles.name}>{warehouse.name}</ThemedText>
        <ThemedText type="small" style={styles.units}>{unitsIn(stock.data!, variantId, warehouse.id)}</ThemedText>
      </View>)}
  </View>;
}

const styles = StyleSheet.create({
  block: { gap: tokens.spacing["1"] },
  failed: { gap: tokens.spacing["2"], alignItems: "flex-start" },
  skeleton: { height: 40, borderRadius: tokens.radius.control },
  line: { flexDirection: "row", justifyContent: "space-between", gap: tokens.spacing["3"] },
  name: { flex: 1 },
  units: { fontVariant: ["tabular-nums"] },
});
