/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Image } from "expo-image";
import { SymbolView } from "expo-symbols";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { combinationLabel } from "@shared/product-variants";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { useTheme } from "@mobile/hooks/use-theme";
import { products } from "@mobile/features/products/composition";
import { usePrint } from "@mobile/features/printing/ui-composition";
import type { CopyCount } from "@mobile/features/printing/composition";
import type { Product, ProductId, VariantId } from "../domain/product";
import { formEdges } from "./form-edges";
import { ProductPrintSheet } from "./product-print-sheet";
import { productPrintWork } from "./product-print-work";
import { ProductTopBar } from "./product-top-bar";
import { InlineNotice } from "./inline-notice";
import { useStockPlaces } from "./use-stock-places";
import { unitsIn, useWarehouseStock } from "./use-warehouse-stock";
import { WarehousePicker } from "./warehouse-picker";
import { StockMovementsLink } from "./stock-movements-link";
import { moneyText } from "./volume-price-texts";
import tokens from "../../../../../../docs/design-tokens.json";

type Load = Readonly<{ id: string; product: Product | null; error: "not_found" | "failed" | null }>;

/** A product to read, for who sells but may not change it: no purchase price anywhere, and label printing stays. */
export default function ProductReadOnlyScreen() {
  const { productId } = useLocalSearchParams<{ productId: string }>();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const theme = useTheme();
  const { startAttempt } = usePrint();
  const [load, setLoad] = useState<Load | null>(null);
  const [printing, setPrinting] = useState(false);
  const request = useRef(0);
  const places = useStockPlaces();

  /** Reading again keeps what is shown when it fails: the screen only loses its data for another product. */
  const read = useCallback(async () => {
    const ticket = ++request.current;
    const result = await products.loadProduct(productId as ProductId);
    if (ticket !== request.current) return;
    if (result.success) setLoad({ id: productId, product: result.data, error: null });
    else setLoad((shown) => shown?.id === productId && shown.product && result.error.code !== "PRODUCT_NOT_FOUND" ? shown
      : { id: productId, product: null, error: result.error.code === "PRODUCT_NOT_FOUND" ? "not_found" : "failed" });
  }, [productId]);
  useFocusEffect(useCallback(() => {
    void read();
    return () => { request.current++; };
  }, [read]));

  const close = () => router.canGoBack() ? router.back() : router.replace("/products");
  const current = load?.id === productId ? load : null;
  const product = current?.product ?? null;
  const several = places.warehouses.length > 1;
  const [chosen, setChosen] = useState<string | null>(null);
  /** `null` is «Todos los almacenes», also when the access to the chosen one was lost. */
  const warehouse = several ? places.warehouses.find((candidate) => candidate.id === chosen) ?? null : null;
  const byWarehouse = useWarehouseStock(several && product ? product.id : null, product);
  const stockText = (variantId: string, total: number) => {
    if (!several) return t("variantStockLabel", { count: total });
    if (warehouse === null) return t("stockTotalCount", { count: total });
    const units = unitsIn(byWarehouse.data, variantId, warehouse.id);
    // While the figures are read again the units are unknown, not 0.
    return t("stockInCount", { name: warehouse.name, count: units ?? "…" });
  };
  const card = [styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }];
  const printVariant = (variantId: VariantId, copies: CopyCount) => {
    if (product) startAttempt(productPrintWork({ kind: "saved-product", product, variantId }, copies));
    setPrinting(false);
  };

  return <ThemedView style={styles.page}><SafeAreaView edges={formEdges} style={styles.page}>
    <ProductTopBar title={t("productDetailTitle")} onClose={close}>
      {product && product.variants.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={t("printLabel")} onPress={() => setPrinting(true)}
        style={({ pressed }) => [styles.printAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
        <SymbolView name={{ ios: "printer", android: "print" }} size={24} tintColor={theme.text} />
      </Pressable> : null}
    </ProductTopBar>
    {!product ? current?.error
      ? <ScreenState status="error" title={t(current.error === "not_found" ? "productNotFound" : "loadProductError")} onRetry={() => { setLoad(null); void read(); }} />
      : <ScreenState status="loading" title={t("loadingProduct")} />
      : <ScrollView contentContainerStyle={styles.content}>
        {product.photos.length > 0 ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
          {product.photos.map((photo) => <Image key={photo.id} testID="product-photo" source={{ uri: photo.url }} style={[styles.photo, { backgroundColor: theme.backgroundSelected }]} contentFit="cover" accessible={false} />)}
        </ScrollView> : null}
        <View style={styles.section}>
          <ThemedText type="subtitle" accessibilityRole="header">{product.name}</ThemedText>
          {product.hidden ? <View style={styles.hiddenMark}>
            <SymbolView name={{ ios: "eye.slash", android: "visibility_off" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} />
            <ThemedText type="small" themeColor="textSecondary">{t("hiddenProduct")}</ThemedText>
          </View> : null}
          {product.description ? <ThemedText>{product.description}</ThemedText> : null}
        </View>
        {product.categories.length > 0 ? <View style={styles.section}>
          <ThemedText type="small" accessibilityRole="header" style={styles.heading}>{t("productCategoriesLabel")}</ThemedText>
          <ThemedText>{product.categories.map((category) => category.name).join(", ")}</ThemedText>
        </View> : null}
        {places.noWarehouse ? <InlineNotice tone="warning">{[t("stockWarehouseNone"), t("stockWarehouseAsk")]}</InlineNotice> : null}
        {several ? <WarehousePicker warehouses={places.warehouses} value={warehouse} all onChange={setChosen}
          figures={{ stock: byWarehouse, variantIds: product.variants.filter((variant) => variant.status === "active").map((variant) => variant.id) }} /> : null}
        {product.variants.map((variant, index) => <View key={variant.id} style={card}>
          {product.variants.length > 1 ? <ThemedText accessibilityRole="header" style={styles.heading}>
            {combinationLabel(product.options, variant.combination) || t("numberedVariant", { count: index + 1 })}
          </ThemedText> : null}
          <View style={styles.row}>
            <ThemedText type="small" themeColor="textSecondary">{t("salePrice")}</ThemedText>
            <ThemedText style={styles.amount}>{moneyText(variant.salePrice.amount, product.currency, i18n.language)}</ThemedText>
          </View>
          {variant.volumePrices.map((tier) => <ThemedText key={tier.minQuantity} type="small">
            {t("variantVolumeTier", { min: tier.minQuantity, price: moneyText(tier.unitPrice.amount, product.currency, i18n.language) })}
          </ThemedText>)}
          {places.noWarehouse ? null : <ThemedText type="small">{stockText(variant.id, variant.stock)}</ThemedText>}
          {warehouse ? <ThemedText type="small" themeColor="textSecondary">{t("stockInAll", { count: variant.stock })}</ThemedText> : null}
          <ThemedText type="small" themeColor="textSecondary">{variant.sku ? `SKU ${variant.sku}` : t("noSku")}</ThemedText>
          {variant.status === "inactive" ? <ThemedText type="small" themeColor="textSecondary">{t("rowInactive")}</ThemedText> : null}
          <StockMovementsLink variantId={variant.id} />
        </View>)}
      </ScrollView>}
    {printing && product ? <ProductPrintSheet visible product={product} unsavedChanges={false} onClose={() => setPrinting(false)} onPrint={printVariant} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  printAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  content: { gap: tokens.spacing["3"], padding: tokens.spacing["4"], paddingBottom: tokens.spacing["8"], width: "100%", maxWidth: 640, alignSelf: "center" },
  photos: { gap: tokens.spacing["2"] },
  photo: { width: 144, height: 144, borderRadius: tokens.radius.control },
  section: { gap: tokens.spacing["2"] },
  hiddenMark: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  heading: { fontWeight: 600 },
  card: { borderWidth: tokens.sizing.borderWidth, borderRadius: tokens.radius.card, padding: tokens.spacing["4"], gap: tokens.spacing["2"] },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: tokens.spacing["3"] },
  amount: { fontVariant: ["tabular-nums"], fontWeight: 600 },
});
