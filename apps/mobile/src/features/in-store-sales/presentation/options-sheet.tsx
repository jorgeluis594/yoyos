import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { SaleProduct, SaleVariant } from "@shared/in-store-sale";
import { optionTable } from "@shared/in-store-option-table";
import { priceRange, unitsText } from "@shared/in-store-sale-lines";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { Sheet } from "@mobile/features/in-store-sales/presentation/sheet";
import tokens from "../../../../../../docs/design-tokens.json";

/** The sizes and colors of a product with their units: one tap adds. */
export function OptionsSheet({ product, onAdd, onClose }: Readonly<{ product: SaleProduct; onAdd: (variant: SaleVariant) => void; onClose: () => void }>) {
  const { t } = useTranslation();
  const money = useMoney();
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({});
  const table = optionTable(product, chosen);
  const { from, same } = priceRange(product.variants);

  const cell = (variant: SaleVariant | null, value: string, name: string) => {
    const soldOut = !!variant && variant.available <= 0;
    const said = !variant ? t("inStoreSale.options.missing") : soldOut ? t("inStoreSale.catalog.soldOut") : t("inStoreSale.catalog.stock", { stock: unitsText(variant.available) });
    const lines = [value, variant ? unitsText(Math.max(0, variant.available)) : "—", variant && !same ? money(variant.unitPrice) : null];
    return <View key={value} style={styles.cell}>
      <Button variant="outline" compact disabled={!variant || soldOut} accessibilityLabel={`${name}: ${said}`} onPress={() => { if (variant) onAdd(variant); }}>
        {lines.filter(Boolean).join("\n")}
      </Button>
    </View>;
  };

  return <Sheet title={product.name} onClose={onClose}>
    <ScrollView contentContainerStyle={styles.body}>
      <ThemedText type="smallBold">{same ? money(from) : t("inStoreSale.catalog.from", { price: money(from) })}</ThemedText>
      {table?.steps.map((step) => <View key={step.name} style={styles.group}>
        <ThemedText type="small" themeColor="textSecondary">{step.name}</ThemedText>
        <ChipGroup accessibilityLabel={step.name} value={step.chosen} onValueChange={(value) => setChosen({ ...chosen, [step.name]: value })}
          options={step.values.map((value) => ({ value, label: value }))} />
      </View>)}
      {table && table.columns === null ? <View style={styles.group}>
        <ThemedText type="small" themeColor="textSecondary">{table.rows.name}</ThemedText>
        <View style={styles.cells}>{table.rows.values.map((value) => cell(table.variantAt(value, null), value, value))}</View>
      </View> : null}
      {table?.columns ? table.rows.values.map((row) => <View key={row} style={styles.group}>
        <ThemedText type="small" themeColor="textSecondary">{row}</ThemedText>
        <View style={styles.cells}>{table.columns!.values.map((column) => cell(table.variantAt(row, column), column, `${row} · ${column}`))}</View>
      </View>) : null}
      <ThemedText type="small" themeColor="textSecondary">{t("inStoreSale.options.units")}</ThemedText>
    </ScrollView>
  </Sheet>;
}

const styles = StyleSheet.create({
  body: { padding: tokens.spacing["4"], gap: tokens.spacing["3"] },
  group: { gap: tokens.spacing["2"] },
  cells: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"] },
  cell: { minWidth: 72 },
});
