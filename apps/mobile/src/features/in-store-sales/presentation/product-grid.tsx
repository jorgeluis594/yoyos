import { useCallback, useEffect, useRef } from "react";
import { FlatList, RefreshControl, ScrollView, StyleSheet, View, type ViewToken } from "react-native";
import { useTranslation } from "react-i18next";
import type { SaleProduct } from "@shared/in-store-sale";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { ChipGroup } from "@mobile/components/ui/chip-group";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { ProductCard } from "@mobile/features/in-store-sales/presentation/product-card";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import tokens from "../../../../../../docs/design-tokens.json";

const everything = "all";
const viewability = { itemVisiblePercentThreshold: 1 };

/** The products that can be sold, in two columns, with the categories above them. */
export function ProductGrid({ onProduct }: Readonly<{ onProduct: (product: SaleProduct) => void }>) {
  const { t } = useTranslation();
  const { catalog, category, setCategory, units, setVisible } = useInStoreSale();
  const { products, categories, status, text, more, stale, refreshing, loadMore, retry, refresh } = catalog;
  const onViewable = useCallback(({ viewableItems }: { viewableItems: ViewToken<SaleProduct>[] }) =>
    setVisible(viewableItems.map((token) => token.item.productId)), [setVisible]);
  // Another search or category starts at its first product.
  const list = useRef<FlatList<SaleProduct>>(null);
  useEffect(() => { list.current?.scrollToOffset({ offset: 0, animated: false }); }, [text, category]);

  const failed = <ThemedText accessibilityRole="alert">{t("inStoreSale.catalog.failed")}</ThemedText>;
  const empty = status === "loading" ? <ScreenState status="loading" title={t("inStoreSale.catalog.loading")} />
    : status === "failed" ? <ScreenState status="error" title={t("inStoreSale.catalog.failed")} onRetry={retry} />
    : <ScreenState status={text ? "no-results" : "empty"} title={text ? t("inStoreSale.catalog.notFound", { query: text }) : t("inStoreSale.catalog.empty")} />;
  const footer = more === "failed" || stale ? <View style={styles.footer}>
    {failed}
    <Button variant="outline" onPress={() => { if (stale) refresh(); else void loadMore(true); }}>{t("inStoreSale.catalog.retry")}</Button>
  </View> : null;

  return <View style={styles.flex}>
    {categories.length > 0 || category !== null ? <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.categories}>
        <ChipGroup accessibilityLabel={t("inStoreSale.catalog.categories")} value={category ?? everything}
          onValueChange={(value) => setCategory(value === everything ? null : value)}
          options={[{ value: everything, label: t("inStoreSale.catalog.all") }, ...categories.map((item) => ({ value: item.id, label: item.name }))]} />
      </ScrollView>
    </View> : null}
    <FlatList ref={list} testID="sale-catalog" data={status === "failed" ? [] : products} numColumns={2} keyExtractor={(product) => product.productId}
      extraData={units} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.list}
      renderItem={({ item }) => <View style={styles.item}><ProductCard product={item} count={units.get(item.productId) ?? 0} onPress={onProduct} /></View>}
      ListEmptyComponent={empty} ListFooterComponent={footer} onEndReached={() => void loadMore()} onEndReachedThreshold={1}
      onViewableItemsChanged={onViewable} viewabilityConfig={viewability}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />} />
  </View>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  categories: { paddingHorizontal: tokens.spacing["3"], paddingTop: tokens.spacing["2"] },
  list: { flexGrow: 1, padding: tokens.spacing["2"] },
  item: { flex: 1, maxWidth: "50%", padding: tokens.spacing["1"] },
  footer: { padding: tokens.spacing["3"], gap: tokens.spacing["2"] },
});
