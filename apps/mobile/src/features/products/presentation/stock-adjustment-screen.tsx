/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useTranslation } from "react-i18next";
import { SafeAreaView } from "react-native-safe-area-context";
import { stockAdjustmentLimits } from "@shared/contracts/stock";
import { maxAdjustmentQuantity, type AdjustmentQuantityIssue } from "@shared/stock-adjustment";
import { announceFocus } from "@mobile/components/announce-focus";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { QuantityStepper } from "@mobile/components/ui/quantity-stepper";
import { showConfirmation } from "@mobile/components/ui/show-confirmation";
import { Textarea } from "@mobile/components/ui/textarea";
import { useToast } from "@mobile/components/ui/toast";
import { useTheme } from "@mobile/hooks/use-theme";
import { stock } from "@mobile/features/products/composition";
import { variantChoices, signedQuantity, type VariantChoice } from "../domain/stock-movement";
import { InlineNotice } from "./inline-notice";
import { ProductTopBar } from "./product-top-bar";
import { StockVariantSearchSheet } from "./stock-variant-search-sheet";
import { useStockPlaces } from "./use-stock-places";
import { WarehouseField } from "./warehouse-field";
import { useStockAdjustment, type AdjustmentRow } from "./use-stock-adjustment";
import tokens from "../../../../../../docs/design-tokens.json";

const issueKey: Readonly<Record<AdjustmentQuantityIssue, string>> = {
  REQUIRED: "stockIssueRequired", ZERO: "stockIssueRequired", NOT_A_NUMBER: "stockIssueRequired", NOT_WHOLE: "stockIssueWhole", TOO_LARGE: "stockIssueTooLarge", BELOW_STOCK: "stockIssueBelow",
};

/** «Nuevo ajuste»: add or subtract units on several variants at once, with one optional note. */
export default function StockAdjustmentScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const navigation = useNavigation();
  const showToast = useToast();
  const params = useLocalSearchParams<{ variantId?: string; search?: string; warehouseId?: string }>();
  const places = useStockPlaces();
  const finishedRef = useRef(false);
  const [finished, setFinished] = useState(false);
  const form = useStockAdjustment({ places, initialWarehouseId: params.warehouseId, onFinished: () => {
    finishedRef.current = true;
    setFinished(true);
    router.dismissTo({ pathname: "/products/stock-movements", params: { fresh: String(Date.now()) } });
  } });
  const [searching, setSearching] = useState(false);
  const notice = useRef<View>(null);
  const inDoubt = form.phase === "in_doubt";
  // While a save is out or in doubt it may already be saved, so leaving warns about that.
  const lockedRef = useRef(form.locked);
  useEffect(() => { lockedRef.current = form.locked; }, [form.locked]);
  const { add, warehouseId } = form;

  // «Nuevo ajuste» from a variant's history opens with that variant already added, once the places are known.
  // A warehouse chosen while it is searched drops that answer and searches again: its stock is of the chosen one.
  const prefilled = useRef(false);
  useEffect(() => {
    const { variantId, search } = params;
    if (!variantId || !search || places.status !== "ready" || form.reading !== "idle" || prefilled.current) return;
    let current = true;
    void stock.searchStockVariants(search, undefined, warehouseId ?? undefined).then((result) => {
      if (!current) return;
      prefilled.current = true;
      const found = result.success ? variantChoices(result.data).find((choice) => choice.variantId === variantId) : undefined;
      if (found) add(found); else showToast({ tone: "error", message: t("stockAddVariantFailed") });
    });
    return () => { current = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- until one current answer arrives
  }, [places.status, warehouseId, form.reading]);

  useEffect(() => { if (inDoubt) announceFocus(notice.current); }, [inDoubt]);

  usePreventRemove(form.dirty && !finished, ({ data }) => {
    if (finishedRef.current) { navigation.dispatch(data.action); return; }
    showConfirmation({
      title: t("stockDiscardTitle"),
      description: lockedRef.current ? t("stockDiscardInDoubtBody") : t("stockDiscardBody"),
      confirmLabel: t("stockDiscard"), cancelLabel: t("stockKeepEditing"), destructive: true,
      onConfirm: () => { finishedRef.current = true; navigation.dispatch(data.action); },
    });
  });

  const choose = (choice: VariantChoice) => { setSearching(false); form.add(choice); };
  const groups = form.rows.reduce<readonly (readonly AdjustmentRow[])[]>((all, row) => {
    const index = all.findIndex((group) => group[0]?.productId === row.productId);
    return index < 0 ? [...all, [row]] : all.map((group, at) => at === index ? [...group, row] : group);
  }, []);

  const rowView = (row: AdjustmentRow, withName: boolean) => {
    const issue = form.checked ? form.issueOf(row) : null;
    const name = withName ? row.optionValues.join(" / ") : row.productName;
    const result = form.resultOf(row);
    const reason = row.mark === "short" ? t("stockRowShort", { count: row.stock }) : row.mark === "gone" ? t("stockRowGone") : row.mark === "total" ? t("stockRowTotal")
      : issue ? t(issue === "BELOW_STOCK" && form.warehouseName ? "stockWarehouseBelow" : issueKey[issue], { warehouse: form.warehouseName, stock: row.stock, quantity: Math.abs(Number(row.quantity.replace("−", "-"))) }) : null;
    return <View key={row.variantId} style={[styles.row, { borderColor: reason ? theme.error : theme.border, backgroundColor: theme.backgroundElement }]}>
      <View style={styles.rowHeader}>
        <ThemedText style={styles.name}>{name}</ThemedText>
        {row.status !== "active" ? <ThemedText type="small" themeColor="textSecondary">{t("stockInactive")}</ThemedText> : null}
        <Pressable accessibilityRole="button" accessibilityLabel={t("stockRemoveVariant", { name })} accessibilityState={{ disabled: form.locked }} disabled={form.locked}
          onPress={() => form.remove(row.variantId)} style={[styles.remove, { opacity: form.locked ? 0.5 : 1 }]}>
          <SymbolView name={{ ios: "trash", android: "delete" }} size={20} tintColor={theme.textSecondary} />
          <ThemedText type="small" themeColor="textSecondary">{t("stockRemove")}</ThemedText>
        </Pressable>
      </View>
      <ThemedText type="small" themeColor="textSecondary">{t("stockCurrentStock", { count: row.stock })}</ThemedText>
      <QuantityStepper signed value={row.quantity} onChange={(value) => form.setQuantity(row.variantId, value)} disabled={form.locked}
        min={-maxAdjustmentQuantity} max={maxAdjustmentQuantity} accessibilityLabel={t("stockQuantityFor", { name })}
        decreaseLabel={t("stockSubtractOne", { name })} increaseLabel={t("stockAddOne", { name })} />
      {result !== null ? <ThemedText type="small" accessibilityLabel={`${signedQuantity(Number(row.quantity.replace("−", "-")))}. ${t("stockResult", { from: row.stock, to: result })}`}>
        {t("stockResult", { from: row.stock, to: result })}
      </ThemedText> : null}
      {reason ? <ThemedText type="small" accessibilityLiveRegion="polite" accessibilityRole="alert" style={{ color: theme.error }}>{reason}</ThemedText> : null}
    </View>;
  };

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <ProductTopBar title={t("stockAdjustmentTitle")} onClose={() => router.back()} />
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {inDoubt ? <View ref={notice} accessible><InlineNotice tone="warning">{t("stockInDoubtNotice")}</InlineNotice></View> : null}
        {places.status === "failed" ? <View style={styles.note}>
          <InlineNotice tone="warning">{t("stockWarehousesError")}</InlineNotice>
          <Button variant="secondary" onPress={() => void places.refresh()}>{t("stockRetry")}</Button>
        </View> : null}
        {places.status === "loading" ? <ThemedText type="small" themeColor="textSecondary">{t("stockWarehousesLoading")}</ThemedText> : null}
        {places.noWarehouse ? <InlineNotice tone="warning">{[t("stockWarehouseNone"), t("stockWarehouseAsk")]}</InlineNotice> : null}
        {/* The only warehouse is named nowhere: it comes chosen. */}
        {places.enabled && !places.noWarehouse && (places.warehouses.length > 1 || form.unchosen) ? <WarehouseField warehouses={form.warehouses} value={form.warehouseId} disabled={form.locked}
          onChange={(next) => void form.chooseWarehouse(next)} help={form.unchosen ? t("stockWarehouseChooseFirst") : undefined} /> : null}
        {form.reading === "failed" && warehouseId ? <View style={styles.note}>
          <ThemedText type="small" accessibilityRole="alert" style={{ color: theme.error }}>{t("stockWarehouseReadError")}</ThemedText>
          <Button variant="secondary" onPress={() => void form.chooseWarehouse(warehouseId)}>{t("stockRetry")}</Button>
        </View> : null}
        <Button variant="secondary" disabled={form.locked || form.atLimit || !form.canAdd} loading={form.reading === "busy"} onPress={() => setSearching(true)}>{t("stockAddVariant")}</Button>
        {form.atLimit ? <ThemedText type="small" themeColor="textSecondary">{t("stockLimitReached", { max: stockAdjustmentLimits.lines })}</ThemedText> : null}
        {groups.length === 0 ? <ThemedText type="small" themeColor="textSecondary">{t("stockAddRows")}</ThemedText> : null}
        {groups.map((group) => {
          const first = group[0];
          const named = first !== undefined && first.optionValues.length > 0;
          return <View key={first?.productId} style={styles.group}>
            {named ? <ThemedText accessibilityRole="header" style={styles.groupTitle}>{first.hidden ? `${first.productName} · ${t("stockHidden")}` : first.productName}</ThemedText> : null}
            {group.map((row) => rowView(row, named))}
          </View>;
        })}
        <View style={styles.note}>
          <ThemedText type="small">{t("stockNote")}</ThemedText>
          <Textarea value={form.note} onChangeText={form.setNote} maxLength={stockAdjustmentLimits.noteLength} editable={!form.locked}
            accessibilityLabel={t("stockNote")} placeholder={t("stockNotePlaceholder")} />
        </View>
      </ScrollView>
      <View style={[styles.actions, { borderTopColor: theme.border }]}>
        <Button disabled={form.rows.length === 0 || (!inDoubt && (form.reading !== "idle" || form.unchosen))} loading={form.phase === "saving"} onPress={() => void form.submit()}>{inDoubt || form.notSent ? t("stockRetry") : t("stockSave")}</Button>
        <Button variant="ghost" onPress={() => router.back()}>{t("stockCancel")}</Button>
      </View>
    </KeyboardAvoidingView>
    {searching ? <StockVariantSearchSheet warehouseId={warehouseId ?? undefined} taken={form.rows.map((row) => row.variantId)} onChoose={choose} onClose={() => setSearching(false)} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
  group: { gap: tokens.spacing["2"] },
  groupTitle: { fontWeight: "700" },
  row: { gap: tokens.spacing["2"], padding: tokens.spacing["3"], borderRadius: tokens.radius.control, borderWidth: tokens.sizing.borderWidth },
  rowHeader: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"] },
  name: { flex: 1, fontWeight: "600" },
  remove: { minHeight: tokens.sizing.touchTargetMinSize, minWidth: tokens.sizing.touchTargetMinSize, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: tokens.spacing["1"] },
  note: { gap: tokens.spacing["1"] },
  actions: { padding: tokens.spacing["4"], gap: tokens.spacing["2"], borderTopWidth: tokens.sizing.borderWidth },
});
