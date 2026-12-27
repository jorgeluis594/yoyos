/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import type { SaleProduct } from "@shared/in-store-sale";
import { unitsOf } from "@shared/in-store-sale-lines";
import { useLeaveGuard } from "@mobile/components/leave-guard";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import { SaleBranchLine } from "@mobile/features/branches/sale-ui-composition";
import { useCan } from "@mobile/features/users/ui-composition";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { OptionsSheet } from "@mobile/features/in-store-sales/presentation/options-sheet";
import { ProductGrid } from "@mobile/features/in-store-sales/presentation/product-grid";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { SaleSheet } from "@mobile/features/in-store-sales/presentation/sale-sheet";
import { ScanButton } from "@mobile/features/in-store-sales/presentation/scan-button";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Venta en tienda»: the catalog and, at the bottom, what the sale adds up to. */
export function SaleScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const canConfigure = useCan("settings.manage");
  const sale = useInStoreSale();
  const { lines, total, text, setText, saleBranch, methods, notices, charge, pending, requestCharge, closeCharge, emptySale } = sale;
  /** The product whose sizes are open. It is read from the catalog each time, so its units are those of now. */
  const [openId, setOpenId] = useState<string | null>(null);
  const product = sale.catalog.products.find((item) => item.productId === openId) ?? null;
  // A product that left the catalog closes its sheet for good.
  if (openId !== null && !product) setOpenId(null);
  const [saleOpen, setSaleOpen] = useState(false);

  useLeaveGuard(lines.length === 0 ? null : {
    title: t("inStoreSale.leave.title"), description: t("inStoreSale.leave.description"),
    confirmLabel: t("inStoreSale.leave.discard"), cancelLabel: t("inStoreSale.leave.stay"),
    onLeave: async () => {
      // A sheet would stay over the screen the person is going to.
      setOpenId(null);
      setSaleOpen(false);
      emptySale();
      return "leave";
    },
  });

  // Nothing is charged yet: a granted request opens nothing.
  useEffect(() => { if (charge === "open") closeCharge(); }, [charge, closeCharge]);
  // What a read that added nothing has to say is on this screen, under the sheet.
  const said = notices.length;
  const [seen, setSeen] = useState(said);
  if (said !== seen) {
    setSeen(said);
    if (said > seen) setSaleOpen(false);
  }

  const { pick } = sale;
  // The cards keep the same handler, so typing or a change in the sale draws again only the ones it touches.
  const latestPick = useRef(pick);
  useEffect(() => { latestPick.current = pick; });
  const tap = useCallback((tapped: SaleProduct) => {
    const [only, ...others] = tapped.variants;
    if (only && others.length === 0) latestPick.current(only);
    else setOpenId(tapped.productId);
  }, []);

  const noMethods = methods.kind === "ready" && methods.methods.length === 0;
  const canCharge = lines.length > 0 && !noMethods && saleBranch.ready;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <View style={[styles.bar, { borderBottomColor: theme.border }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={() => router.back()}
        style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
        <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
      </Pressable>
      <Input value={text} onChangeText={setText} accessibilityLabel={t("inStoreSale.search")} placeholder={t("inStoreSale.search")}
        returnKeyType="search" autoCorrect={false} autoCapitalize="none" style={styles.flex} />
      <ScanButton />
    </View>
    <View style={styles.notices}>
      <SaleBranchLine sale={saleBranch} />
      {noMethods ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        <ThemedText type="small">{t("inStoreSale.methods.empty")}</ThemedText>
        <ThemedText type="small">{t(canConfigure ? "inStoreSale.methods.configure" : "inStoreSale.methods.askAdmin")}</ThemedText>
      </View> : null}
      {notices.length > 0 ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        {notices.map((notice, index) => <ThemedText key={index} type="small">{notice}</ThemedText>)}
      </View> : null}
    </View>
    {saleBranch.ready ? <ProductGrid onProduct={tap} />
      : <View style={styles.page}>{saleBranch.kind === "loading" ? <ScreenState status="loading" title={t("inStoreSale.catalog.loading")} /> : null}</View>}
    <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.backgroundElement }]}>
      <View style={styles.flex}>
        <ThemedText type="smallBold">{t("inStoreSale.lines.products", { count: unitsOf(lines) })}</ThemedText>
        {pending > 0 ? <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">{t("inStoreSale.lines.resolving")}</ThemedText> : null}
        <Button variant="ghost" onPress={() => setSaleOpen(true)}>{t("inStoreSale.lines.view")}</Button>
      </View>
      <View style={styles.action}>
        <Button disabled={!canCharge} loading={charge === "waiting"} onPress={requestCharge}>{t("inStoreSale.lines.charge", { total: money(total) })}</Button>
      </View>
    </View>
    {product ? <OptionsSheet key={product.productId} product={product} onClose={() => setOpenId(null)}
      onAdd={(variant) => { setOpenId(null); pick(variant); }} /> : null}
    {saleOpen ? <SaleSheet canCharge={canCharge} onClose={() => setSaleOpen(false)} /> : null}
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  bar: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], paddingLeft: tokens.spacing["1"], paddingRight: tokens.spacing["3"], paddingVertical: tokens.spacing["2"], borderBottomWidth: tokens.sizing.borderWidth },
  iconAction: { width: tokens.sizing.touchTargetMinSize, height: tokens.sizing.touchTargetMinSize, borderRadius: tokens.sizing.touchTargetMinSize / 2, alignItems: "center", justifyContent: "center" },
  notices: { paddingHorizontal: tokens.spacing["3"], paddingTop: tokens.spacing["2"], gap: tokens.spacing["2"] },
  notice: { padding: tokens.spacing["3"], borderRadius: tokens.radius.control, gap: tokens.spacing["1"] },
  footer: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["3"], padding: tokens.spacing["3"], borderTopWidth: tokens.sizing.borderWidth },
  action: { flex: 1.5 },
});
