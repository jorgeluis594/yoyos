/** @jsxImportSource react */
// Preserve native Pressable style callbacks outside NativeWind interop.
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SymbolView } from "expo-symbols";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import type { SaleProduct } from "@shared/in-store-sale";
import { unitsOf } from "@shared/in-store-sale-lines";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Input } from "@mobile/components/ui/input";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { useTheme } from "@mobile/hooks/use-theme";
import { SaleBranchLine } from "@mobile/features/branches/sale-ui-composition";
import { useCan } from "@mobile/features/users/ui-composition";
import { OpenRegisterForm } from "@mobile/features/cash-register/ui-composition";
import { ChargedView } from "@mobile/features/in-store-sales/presentation/charged-view";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { OptionsSheet } from "@mobile/features/in-store-sales/presentation/options-sheet";
import { ProductGrid } from "@mobile/features/in-store-sales/presentation/product-grid";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { SaleSheet } from "@mobile/features/in-store-sales/presentation/sale-sheet";
import { ScanButton } from "@mobile/features/in-store-sales/presentation/scan-button";
import { useSaleGuard } from "@mobile/features/in-store-sales/presentation/use-sale-guard";
import tokens from "../../../../../../docs/design-tokens.json";

/** «Venta en tienda»: the catalog and, at the bottom, what the sale adds up to. */
export function SaleScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const canConfigure = useCan("settings.manage");
  const sale = useInStoreSale();
  const { lines, total, text, setText, saleBranch, methods, notices, charge, pending, requestCharge, register, readRegister, branchId, checkout } = sale;
  const { step } = checkout.checkout;
  /** The product whose sizes are open. It is read from the catalog each time, so its units are those of now. */
  const [openId, setOpenId] = useState<string | null>(null);
  const product = sale.catalog.products.find((item) => item.productId === openId) ?? null;
  // A product that left the catalog closes its sheet for good.
  if (openId !== null && !product) setOpenId(null);
  const [saleOpen, setSaleOpen] = useState(false);

  useSaleGuard({ discard: lines.length === 0 || step !== "selling" ? null : {
    title: t("inStoreSale.leave.title"), description: t("inStoreSale.leave.description"),
    confirmLabel: t("inStoreSale.leave.discard"), cancelLabel: t("inStoreSale.leave.stay"),
    onLeave: () => {
      // A sheet would stay over the screen the person is going to.
      setOpenId(null);
      setSaleOpen(false);
      return checkout.discard();
    },
  } });

  // A granted **Cobrar** opens the charge over the sale.
  const [granted, setGranted] = useState(charge);
  if (granted !== charge) {
    setGranted(charge);
    // No sheet stays over the charge.
    if (charge === "open") {
      setOpenId(null);
      setSaleOpen(false);
    }
  }
  useEffect(() => { if (charge === "open") router.push("/in-store-sale/charge"); }, [charge, router]);
  // The person left from the charge: the sale leaves too.
  useFocusEffect(useCallback(() => { if (checkout.exited) router.dismissTo("/"); }, [checkout.exited, router]));
  const takeUp = useRef(checkout.takeUp);
  useEffect(() => { takeUp.current = checkout.takeUp; });
  useFocusEffect(useCallback(() => { takeUp.current(); }, []));
  // «Caja» can have closed or opened the register while it was over the sale.
  const fromRegister = useRef(false);
  const latestRead = useRef(readRegister);
  useEffect(() => { latestRead.current = readRegister; });
  useFocusEffect(useCallback(() => {
    if (!fromRegister.current) return;
    fromRegister.current = false;
    void latestRead.current();
  }, []));
  const openRegisterScreen = () => {
    fromRegister.current = true;
    setSaleOpen(false);
    router.push({ pathname: "/cash-register", params: branchId ? { branchId } : {} });
  };
  // The opening form stays mounted while the register cannot be read, so what was typed and its shift id are not lost.
  const [formKept, setFormKept] = useState(false);
  if (register.status === "closed" && !formKept) setFormKept(true);
  if (register.status === "open" && formKept) setFormKept(false);
  const closed = register.status === "closed";
  // The lines that explain a refusal are in the sale.
  const [shownLines, setShownLines] = useState(checkout.showLines);
  if (shownLines !== checkout.showLines) {
    setShownLines(checkout.showLines);
    setSaleOpen(true);
  }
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
  const canCharge = lines.length > 0 && !noMethods && saleBranch.ready && register.status === "open";

  const newSale = () => checkout.newSale();
  const back = <Pressable accessibilityRole="button" accessibilityLabel={t("back")} onPress={() => router.back()}
    style={({ pressed }) => [styles.iconAction, { backgroundColor: pressed ? theme.accent : "transparent" }]}>
    <SymbolView name={{ ios: "chevron.left", android: "arrow_back" }} size={tokens.sizing.iconNavigation} tintColor={theme.text} />
  </Pressable>;
  const settling = checkout.resuming || checkout.doubt || step === "issuing";
  // A sheet left open would come back over the sale once it is settled.
  if (settling && saleOpen) setSaleOpen(false);
  if (checkout.checkout.step === "charged" || (settling && charge !== "open")) return <ThemedView style={styles.page}>
    <SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
      <View style={[styles.bar, { borderBottomColor: theme.border }]}>{back}</View>
      {checkout.checkout.step === "charged" ? <ChargedView charge={checkout.checkout} onNewSale={newSale} />
        : step === "unverified" ? <ScreenState status="error" title={t("inStoreSale.charge.unverified")}
          action={<Button onPress={() => void checkout.checkAgain()}>{t("inStoreSale.charge.checkAgain")}</Button>} />
        : <ScreenState status="loading" title={t(step === "issuing" ? "inStoreSale.charge.issuing" : step === "verifying" ? "inStoreSale.charge.verifying" : "inStoreSale.charge.loading")} />}
    </SafeAreaView>
  </ThemedView>;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <View style={[styles.bar, { borderBottomColor: theme.border }]}>
      {back}
      <Input value={text} onChangeText={setText} accessibilityLabel={t("inStoreSale.search")} placeholder={t("inStoreSale.searchPlaceholder")}
        returnKeyType="search" autoCorrect={false} autoCapitalize="none" style={styles.flex} />
      <ScanButton />
    </View>
    <View style={styles.notices}>
      <SaleBranchLine sale={saleBranch} />
      {noMethods ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        <ThemedText type="small">{t("inStoreSale.methods.empty")}</ThemedText>
        <ThemedText type="small">{t(canConfigure ? "inStoreSale.methods.configure" : "inStoreSale.methods.askAdmin")}</ThemedText>
      </View> : null}
      {register.status === "unavailable" ? <View accessibilityRole="alert" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        <ThemedText type="small">{t("inStoreSale.register.unavailable")}</ThemedText>
        <Button variant="link" onPress={() => void readRegister()}>{t("retry")}</Button>
      </View> : null}
      {checkout.said ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        <ThemedText type="small">{checkout.said.text}</ThemedText>
      </View> : null}
      {notices.length > 0 ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.notice, { backgroundColor: theme.warningSurface }]}>
        {notices.map((notice, index) => <ThemedText key={index} type="small">{notice}</ThemedText>)}
      </View> : null}
    </View>
    <View style={styles.page}>
      <View style={styles.page} accessibilityElementsHidden={closed} importantForAccessibility={closed ? "no-hide-descendants" : "auto"}>
        {saleBranch.ready ? <ProductGrid onProduct={tap} />
          : saleBranch.kind === "loading" ? <ScreenState status="loading" title={t("inStoreSale.catalog.loading")} /> : null}
      </View>
      {formKept && saleBranch.ready ? <ThemedView style={[StyleSheet.absoluteFill, closed ? null : styles.hidden]}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.form}>
          <OpenRegisterForm key={branchId ?? "main"} branch={branchId ? { id: branchId, name: saleBranch.branch?.name ?? null } : null}
            onOpened={() => { checkout.setSaid(null); void readRegister(); }}
            onAlreadyOpen={(said) => { checkout.setSaid({ text: said, error: false }); void readRegister(); }} onBranchRefused={saleBranch.refuse} />
        </ScrollView>
      </ThemedView> : null}
    </View>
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
    {saleOpen ? <SaleSheet canCharge={canCharge} onRegister={openRegisterScreen} onClose={() => setSaleOpen(false)} /> : null}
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
  form: { padding: tokens.spacing["4"], width: "100%", maxWidth: 480, alignSelf: "center" },
  hidden: { display: "none" },
});
