/** @jsxImportSource react */
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { useTheme } from "@mobile/hooks/use-theme";
import { stock } from "@mobile/features/products/composition";
import { stockVariantSearchLimits } from "@shared/contracts/stock";
import { variantChoices, type SearchedProduct, type VariantChoice } from "../domain/stock-movement";
import { StockSheetFrame } from "./stock-sheet-frame";
import tokens from "../../../../../../docs/design-tokens.json";

const debounceMs = 300;
type Search = Readonly<{ status: "idle" | "loading" | "error" } | { status: "ready"; products: readonly SearchedProduct[] }>;

/** Bottom sheet that searches variants by product name or SKU. Only the response to the latest text is shown. Variants in `taken` cannot be chosen. */
export function StockVariantSearchSheet({ taken = [], warehouseId, onChoose, onClose }: { taken?: readonly string[]; /** Whose stock each result shows. */ warehouseId?: string | undefined; onChoose: (choice: VariantChoice) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [text, setText] = useState("");
  const [search, setSearch] = useState<Search>({ status: "idle" });
  const latest = useRef(0);
  const run = useCallback(async (value: string) => {
    const ticket = ++latest.current;
    setSearch({ status: "loading" });
    const result = await stock.searchStockVariants(value, undefined, warehouseId);
    if (ticket !== latest.current) return;
    setSearch(result.success ? { status: "ready", products: result.data } : { status: "error" });
  }, [warehouseId]);
  const typed = text.trim();
  // Nothing typed shows the hint whatever the last search left behind; clearing the text also drops a search still in flight.
  const shown: Search = typed === "" ? { status: "idle" } : search;
  useEffect(() => {
    if (typed === "") return;
    const timer = setTimeout(() => { void run(typed.slice(0, stockVariantSearchLimits.searchLength)); }, debounceMs);
    return () => clearTimeout(timer);
  }, [typed, run]);
  useEffect(() => () => { latest.current++; }, []);

  const choices = shown.status === "ready" ? variantChoices(shown.products) : [];
  const message = shown.status === "idle" ? t("stockSearchHint") : shown.status === "loading" ? t("stockSearching")
    : shown.status === "ready" && shown.products.length === 0 ? t("stockSearchNone", { search: typed }) : null;
  return <StockSheetFrame title={t("stockSearchTitle")} onClose={onClose}>
    <View style={styles.search}>
      <Input autoFocus value={text} onChangeText={(value) => { if (value.trim() === "") latest.current++; setText(value); }} returnKeyType="search" autoCapitalize="none" autoCorrect={false}
        accessibilityLabel={t("stockSearchPlaceholder")} placeholder={t("stockSearchPlaceholder")} />
    </View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
      {shown.status === "ready" ? shown.products.map((product) => <View key={product.id}>
        {product.hasOptions ? <ThemedText type="small" themeColor="textSecondary" accessibilityRole="header" style={styles.group}>
          {product.hidden ? `${product.name} · ${t("stockHidden")}` : product.name}
        </ThemedText> : null}
        {choices.filter((choice) => choice.productId === product.id).map((choice) => {
          const inactive = choice.status !== "active";
          const already = taken.includes(choice.variantId);
          const name = choice.optionValues.length ? choice.optionValues.join(" / ") : choice.productName;
          const marks = [inactive ? t("stockInactive") : null, !product.hasOptions && choice.hidden ? t("stockHidden") : null, already ? t("stockAlreadyInAdjustment") : null].filter(Boolean);
          return <Pressable key={choice.variantId} accessibilityRole="button" accessibilityState={{ disabled: already }} disabled={already}
            accessibilityLabel={[t("stockVariantStock", { label: name, count: choice.stock }), ...marks].join(". ")}
            onPress={() => onChoose(choice)} style={({ pressed }) => [styles.row, { opacity: already ? 0.5 : 1 }, pressed ? { backgroundColor: theme.accent } : null]}>
            <ThemedText>{t("stockVariantStock", { label: name, count: choice.stock })}</ThemedText>
            {marks.length ? <ThemedText type="small" themeColor="textSecondary">{marks.join(" · ")}</ThemedText> : null}
          </Pressable>;
        })}
      </View>) : null}
      {message ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite" style={styles.message}>{message}</ThemedText> : null}
      {shown.status === "error" ? <View style={styles.error}>
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite" style={styles.message}>{t("stockSearchError")}</ThemedText>
        <Button variant="secondary" onPress={() => void run(typed)}>{t("stockRetry")}</Button>
      </View> : null}
    </ScrollView>
  </StockSheetFrame>;
}

const styles = StyleSheet.create({
  search: { paddingHorizontal: 16, paddingVertical: 8 },
  list: { paddingHorizontal: 8, paddingBottom: 16 },
  group: { paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["3"] },
  row: { minHeight: tokens.sizing.listRowMobileMinHeight, paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"], justifyContent: "center", borderRadius: tokens.radius.control },
  message: { paddingHorizontal: tokens.spacing["4"], paddingVertical: tokens.spacing["2"] },
  error: { alignItems: "flex-start", paddingHorizontal: tokens.spacing["4"] },
});
