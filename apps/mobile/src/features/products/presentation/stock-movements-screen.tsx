/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import { stock } from "@mobile/features/products/composition";
import {
  appendPage, isKindFilter, movementDate, signedQuantity, variantLabel,
  type MovementKindFilter, type MovementVariant, type StockMovement, type VariantChoice,
} from "../domain/stock-movement";
import { ProductTopBar } from "./product-top-bar";
import { useCan } from "@mobile/features/users/presentation/use-can";
import { StockKindSheet, StockVariantFilterSheet } from "./stock-filter-sheets";
import { StockMovementSheet, useActorText, useKindText } from "./stock-movement-sheet";
import tokens from "../../../../../../docs/design-tokens.json";

type Filters = Readonly<{ variantId: string | null; kind: MovementKindFilter | null }>;
type Load = Readonly<{ status: "loading" | "ready" | "error" }>;
const noFilters: Filters = { variantId: null, kind: null };

/** The history of stock movements: newest first, 20 per page. It keeps its filters, loaded rows and position while another screen is open above it. */
export default function StockMovementsScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const canAdjust = useCan("stock.adjust");
  const params = useLocalSearchParams<{ variantId?: string; kind?: string; fresh?: string }>();
  const kindText = useKindText();
  const actorText = useActorText();
  const [filters, setFilters] = useState<Filters>({ variantId: params.variantId ?? null, kind: isKindFilter(params.kind) ? params.kind : null });
  const [items, setItems] = useState<readonly StockMovement[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [filterVariant, setFilterVariant] = useState<MovementVariant | null>(null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [refreshing, setRefreshing] = useState(false);
  const [moreState, setMoreState] = useState<"idle" | "loading" | "error">("idle");
  const [sheet, setSheet] = useState<"variant" | "kind" | null>(null);
  const [detail, setDetail] = useState<StockMovement | null>(null);
  const ticket = useRef(0);
  const filtersRef = useRef(filters);
  useEffect(() => { filtersRef.current = filters; }, [filters]);

  /** Page 1 replaces the list; `quiet` keeps the rows on screen while it loads (pull to refresh). */
  const loadFirst = useCallback(async (current: Filters, quiet: boolean) => {
    const mine = ++ticket.current;
    if (quiet) setRefreshing(true); else setLoad({ status: "loading" });
    setMoreState("idle");
    const result = await stock.listStockMovements({ page: 1, ...(current.variantId ? { variantId: current.variantId } : {}), ...(current.kind ? { kind: current.kind } : {}) });
    if (mine !== ticket.current) return;
    setRefreshing(false);
    if (!result.success) { if (!quiet) { setItems([]); setLoad({ status: "error" }); } return; }
    setItems(result.data.items); setTotal(result.data.total); setPage(1); setFilterVariant(result.data.variant); setLoad({ status: "ready" });
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => { void loadFirst(filters, false); }, 0);
    return () => clearTimeout(timer);
  }, [filters, loadFirst]);

  // Coming back from a saved adjustment arrives with a new `fresh` value and no filters.
  const seenFresh = useRef(params.fresh);
  useEffect(() => {
    if (params.fresh === seenFresh.current) return;
    seenFresh.current = params.fresh;
    if (filtersRef.current.variantId === null && filtersRef.current.kind === null) void loadFirst(noFilters, false);
    else setFilters(noFilters);
  }, [params.fresh, loadFirst]);

  const loadMore = async () => {
    if (moreState === "loading") return;
    const current = filtersRef.current;
    const mine = ticket.current;
    setMoreState("loading");
    const result = await stock.listStockMovements({ page: page + 1, ...(current.variantId ? { variantId: current.variantId } : {}), ...(current.kind ? { kind: current.kind } : {}) });
    if (mine !== ticket.current) return;
    if (!result.success) { setMoreState("error"); return; }
    setItems((loaded) => appendPage(loaded, result.data.items)); setTotal(result.data.total); setPage(page + 1); setMoreState("idle");
  };

  const chooseVariant = (choice: VariantChoice) => { setSheet(null); setFilters((current) => ({ ...current, variantId: choice.variantId })); };
  const filtered = filters.variantId !== null || filters.kind !== null;
  const variantName = filterVariant ? variantLabel(filterVariant) : t("stockFilterVariant");
  const newAdjustment = () => router.push({ pathname: "/products/stock-movements/new", params: filters.variantId && filterVariant ? { variantId: filters.variantId, search: filterVariant.productName } : {} });

  const chip = (label: string, applied: boolean, open: () => void, clear: () => void) =>
    <View style={[styles.chip, { borderColor: applied ? theme.primary : theme.input, backgroundColor: applied ? theme.backgroundSelected : theme.background }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open} style={styles.chipLabel}>
        <ThemedText type="small" numberOfLines={1} style={{ color: applied ? theme.primary : theme.text, fontWeight: applied ? "600" : "400" }}>{label}</ThemedText>
      </Pressable>
      {applied ? <Pressable accessibilityRole="button" accessibilityLabel={t("stockClearFilter", { name: label })} onPress={clear} style={styles.chipClear}>
        <SymbolView name={{ ios: "xmark.circle.fill", android: "cancel" }} size={20} tintColor={theme.primary} />
      </Pressable> : null}
    </View>;

  const header = <View style={styles.filters}>
    {chip(filters.variantId ? variantName : t("stockFilterVariant"), filters.variantId !== null, () => setSheet("variant"), () => setFilters((current) => ({ ...current, variantId: null })))}
    {chip(filters.kind ? t(`stockKindOption_${filters.kind}`) : t("stockFilterKind"), filters.kind !== null, () => setSheet("kind"), () => setFilters((current) => ({ ...current, kind: null })))}
  </View>;

  const empty = load.status === "loading" ? <ScreenState status="loading" title={t("stockLoading")} />
    : load.status === "error" ? <ScreenState status="error" title={t("stockLoadError")} onRetry={() => void loadFirst(filters, false)} />
    : !filtered ? <ScreenState status="empty" title={t("stockEmpty")} action={canAdjust ? <Button onPress={newAdjustment}>{t("stockNewAdjustment")}</Button> : undefined} />
    : filters.variantId && !filters.kind ? <ScreenState status="no-results" title={t("stockVariantEmpty")} action={canAdjust ? <Button onPress={newAdjustment}>{t("stockNewAdjustment")}</Button> : undefined} />
    : <ScreenState status="no-results" title={t("stockNoResults")} action={<Button variant="secondary" onPress={() => setFilters(noFilters)}>{t("stockClearFilters")}</Button>} />;

  const footer = load.status !== "ready" || items.length === 0 ? null
    : moreState === "error" ? <View style={styles.footer}>
      <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t("stockLoadMoreError")}</ThemedText>
      <Button variant="secondary" onPress={() => void loadMore()}>{t("stockRetry")}</Button>
    </View>
    : items.length < total ? <View style={styles.footer}><Button variant="secondary" loading={moreState === "loading"} onPress={() => void loadMore()}>{t("stockLoadMore")}</Button></View> : null;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <ProductTopBar title={t("stockMovementsTitle")} back onClose={() => router.back()}>
      {canAdjust ? <Button variant="secondary" onPress={newAdjustment}>{t("stockNewAdjustment")}</Button> : null}
    </ProductTopBar>
    <View style={styles.container}>
      <FlatList
        data={load.status === "ready" ? items : []}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void loadFirst(filtersRef.current, true)} />}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={styles.state}>{empty}</View>}
        ListFooterComponent={footer}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <Pressable accessibilityRole="button"
          accessibilityLabel={`${variantLabel(item.variant)}. ${kindText(item)}. ${t("stockRowSummary", { quantity: signedQuantity(item.quantity), stock: item.resultingStock, date: movementDate(item.createdAt) })}. ${actorText(item.actor)}`}
          onPress={() => setDetail(item)}
          style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.backgroundSelected : theme.backgroundElement, borderColor: theme.border }]}>
          <View style={styles.rowText}>
            <ThemedText style={styles.name}>{variantLabel(item.variant)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">{kindText(item)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">{movementDate(item.createdAt)}</ThemedText>
          </View>
          <View style={styles.amounts}>
            <ThemedText style={[styles.quantity, item.quantity > 0 ? { color: theme.success } : null]}>{signedQuantity(item.quantity)}</ThemedText>
            <ThemedText type="small" themeColor="textSecondary">{t("stockRowStock", { count: item.resultingStock })}</ThemedText>
          </View>
        </Pressable>}
      />
    </View>
    {sheet === "variant" ? <StockVariantFilterSheet onChoose={chooseVariant} onClose={() => setSheet(null)} /> : null}
    {sheet === "kind" ? <StockKindSheet value={filters.kind} onChoose={(kind) => { setSheet(null); setFilters((current) => ({ ...current, kind })); }} onClose={() => setSheet(null)} /> : null}
    {detail ? <StockMovementSheet movement={detail} onClose={() => setDetail(null)}
      onViewOrder={(id) => { setDetail(null); router.push({ pathname: "/products/stock-movements/order/[id]", params: { id } }); }} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  container: { flex: 1, width: "100%", maxWidth: 640, alignSelf: "center" },
  list: { paddingHorizontal: tokens.spacing["4"], paddingBottom: tokens.spacing["6"], gap: tokens.spacing["2"] },
  filters: { flexDirection: "row", flexWrap: "wrap", gap: tokens.spacing["2"], paddingVertical: tokens.spacing["3"] },
  chip: { minHeight: tokens.sizing.touchTargetMinSize, maxWidth: "100%", borderWidth: 1, borderRadius: 28, flexDirection: "row", alignItems: "center" },
  chipLabel: { minHeight: tokens.sizing.touchTargetMinSize, justifyContent: "center", paddingHorizontal: tokens.spacing["4"], flexShrink: 1 },
  chipClear: { width: tokens.sizing.touchTargetMinSize, minHeight: tokens.sizing.touchTargetMinSize, alignItems: "center", justifyContent: "center", marginLeft: -tokens.spacing["3"] },
  state: { paddingVertical: tokens.spacing["6"] },
  row: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], padding: tokens.spacing["3"], minHeight: 72, borderRadius: tokens.radius.control, borderWidth: StyleSheet.hairlineWidth },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontWeight: "600" },
  amounts: { alignItems: "flex-end" },
  quantity: { fontVariant: ["tabular-nums"], fontWeight: "700" },
  footer: { alignItems: "center", gap: tokens.spacing["2"], paddingTop: tokens.spacing["4"] },
});
