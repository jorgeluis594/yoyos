/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { SaleProduct } from "@shared/in-store-sale";
import { priceRange, unitsInStock, unitsText } from "@shared/in-store-sale-lines";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { ProductPhoto } from "@mobile/features/in-store-sales/presentation/product-photo";
import tokens from "../../../../../../docs/design-tokens.json";

/** One product of the grid: a tap adds it or opens its sizes and colors. */
export const ProductCard = memo(function ProductCard({ product, count, onPress }: Readonly<{
  product: SaleProduct; count: number; onPress: (product: SaleProduct) => void;
}>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const money = useMoney();
  const stock = unitsInStock(product.variants);
  const { from, same } = priceRange(product.variants);
  const price = same ? money(from) : t("inStoreSale.catalog.from", { price: money(from) });
  const units = stock === 0 ? t("inStoreSale.catalog.soldOut") : t("inStoreSale.catalog.stock", { stock: unitsText(stock) });
  const label = [product.name, price, units, count > 0 ? t("inStoreSale.catalog.inSale", { count }) : null].filter(Boolean).join(", ");
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: stock === 0 }} disabled={stock === 0} onPress={() => onPress(product)}
    style={({ pressed }) => [styles.card, { backgroundColor: pressed ? theme.accent : theme.backgroundElement, borderColor: theme.border, opacity: stock === 0 ? 0.5 : 1 }]}>
    <ProductPhoto name={product.name} url={product.imageUrl} style={styles.photo} />
    {count > 0 ? <View style={[styles.badge, { backgroundColor: theme.primary }]}>
      <ThemedText type="smallBold" style={{ color: theme.primaryForeground }}>{count}</ThemedText>
    </View> : null}
    <View style={styles.text}>
      <ThemedText type="small" numberOfLines={2}>{product.name}</ThemedText>
      <ThemedText type="smallBold" style={styles.figures}>{price}</ThemedText>
      <ThemedText type="small" themeColor="textSecondary">{units}</ThemedText>
    </View>
  </Pressable>;
});

const styles = StyleSheet.create({
  card: { flex: 1, borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.control, overflow: "hidden" },
  photo: { width: "100%", height: 140 },
  badge: { position: "absolute", top: tokens.spacing["2"], right: tokens.spacing["2"], minWidth: 28, minHeight: 28, paddingHorizontal: tokens.spacing["1"],
    borderRadius: tokens.radius.control, alignItems: "center", justifyContent: "center" },
  text: { padding: tokens.spacing["2"], gap: tokens.spacing["1"] },
  figures: { fontVariant: ["tabular-nums"] },
});
