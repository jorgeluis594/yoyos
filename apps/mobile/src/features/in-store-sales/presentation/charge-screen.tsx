import { useCallback, useEffect, useRef } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { typedAmount } from "@shared/in-store-payment-rows";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { SaleBranchLine } from "@mobile/features/branches/sale-ui-composition";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import { PaymentRows } from "@mobile/features/in-store-sales/presentation/payment-rows";
import { useInStoreSale } from "@mobile/features/in-store-sales/presentation/sale-provider";
import { useSaleGuard } from "@mobile/features/in-store-sales/presentation/use-sale-guard";
import { VoucherFields } from "@mobile/features/in-store-sales/presentation/voucher-fields";
import tokens from "../../../../../../docs/design-tokens.json";

/** Why **Confirmar cobro** cannot be tapped, said right above it; `null` when it can, or while a charge is on its way. */
function useBlockedReason(): string | null {
  const { t } = useTranslation();
  const money = useMoney();
  const { total, methods, voucherOptions, vouchersFailed, register, saleBranch, checkout } = useInStoreSale();
  const { rows, check } = checkout;
  if (checkout.checkout.step !== "selling") return null;
  if (saleBranch.kind === "none") return t("saleBranch.none");
  if (saleBranch.kind === "unavailable") return t("saleBranch.loadError");
  // Only a restored charge gets here without a branch: the one it was made in is no longer the person's.
  if (saleBranch.kind === "branches" && !saleBranch.branch) return t("saleBranch.noLongerThere");
  // A closed register sends the person back to the sale, where its form is.
  if (register.status === "closed") return null;
  if (register.status !== "open") return t(register.status === "loading" ? "inStoreSale.charge.loading" : "inStoreSale.register.unavailable");
  if (methods.kind !== "ready") return t(methods.kind === "loading" ? "inStoreSale.charge.loadingMethods" : "inStoreSale.charge.methodsFailed");
  if (voucherOptions === null) return t(vouchersFailed ? "inStoreSale.voucher.failed" : "inStoreSale.charge.loading");
  if (check.valid) return null;
  const short = check.rows.findIndex((row) => row.shortReceived);
  if (short >= 0) return t("inStoreSale.charge.shortReceived", { amount: money({ amount: typedAmount(rows[short]!.amount) ?? 0, currency: total.currency }) });
  if (rows.some((row, index) => row.typed && check.rows[index]!.amount === null)) return t("inStoreSale.charge.invalidAmount");
  if (check.missing !== 0) return t(check.missing > 0 ? "inStoreSale.charge.missing" : "inStoreSale.charge.over", { amount: money({ amount: Math.abs(check.missing), currency: total.currency }) });
  return t(rows.some((row) => row.paymentMethodId === null) ? "inStoreSale.refused.method" : "inStoreSale.charge.emptyAmount");
}

/** **Cobrar**: payments and voucher, with **Confirmar cobro** always in view. */
export function ChargeScreen() {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const sale = useInStoreSale();
  const { checkout, total, saleBranch, register, methods, voucherOptions, charge, closeCharge, readRegister, customer } = sale;
  const { step } = checkout.checkout;
  const reason = useBlockedReason();
  useSaleGuard({ fromCharge: true });

  const actions = useRef({ open: checkout.open, close: closeCharge });
  useEffect(() => { actions.current = { open: checkout.open, close: closeCharge }; });
  useEffect(() => {
    actions.current.open();
    return () => actions.current.close();
  }, []);
  // A refusal, a recorded sale or a register closed meanwhile send the person back to the sale.
  const done = charge !== "open" || (register.status === "closed" && !checkout.doubt && step === "selling");
  const left = useRef(false);
  useEffect(() => {
    if (!done || left.current || checkout.exited) return;
    left.current = true;
    router.back();
  }, [done, checkout.exited, router]);

  const busy = step !== "selling";
  const blocked = busy || register.status !== "open" || methods.kind !== "ready" || voucherOptions === null || !checkout.check.valid;
  // Left from a notice, the screen stays under where the person went: seen again, it has nothing to show.
  const exited = useRef(checkout.exited);
  useEffect(() => { exited.current = checkout.exited; });
  useFocusEffect(useCallback(() => { if (exited.current) router.dismissTo("/"); }, [router]));

  const branch = saleBranch.branch?.name;

  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right", "bottom"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : "height"}>
      <View style={[styles.bar, { borderBottomColor: theme.border }]}>
        <Button variant="ghost" disabled={busy} onPress={() => router.back()}>{t("inStoreSale.charge.back")}</Button>
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View>
          <ThemedText type="subtitle" accessibilityRole="header">{branch ? t("inStoreSale.charge.titleIn", { branch }) : t("inStoreSale.charge.title", { total: money(total) })}</ThemedText>
          {branch ? <ThemedText type="title" style={styles.figures}>{money(total)}</ThemedText> : null}
          {customer ? <ThemedText type="small" themeColor="textSecondary">{customer.name}</ThemedText> : null}
        </View>
        {saleBranch.kind === "branches" && !saleBranch.branch ? <SaleBranchLine sale={saleBranch} disabled={busy} /> : null}
        {step === "verifying" || step === "unverified" ? <ThemedText type="smallBold" accessibilityRole="alert" accessibilityLiveRegion="polite">
          {t(step === "verifying" ? "inStoreSale.charge.verifying" : "inStoreSale.charge.unverified")}</ThemedText> : null}
        {register.status === "unavailable" ? <Button variant="outline" onPress={() => void readRegister()}>{t("retry")}</Button> : null}
        <PaymentRows disabled={busy} />
        <VoucherFields disabled={busy} />
      </ScrollView>
      <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.backgroundElement }]}>
        {checkout.said ? <ThemedText type="small" accessibilityRole="alert" accessibilityLiveRegion="polite" style={checkout.said.error ? { color: theme.error } : undefined}>{checkout.said.text}</ThemedText> : null}
        {reason ? <ThemedText type="small" accessibilityLiveRegion="polite" style={{ color: theme.error }}>{reason}</ThemedText> : null}
        {step === "unverified" ? <Button onPress={() => void checkout.checkAgain()}>{t("inStoreSale.charge.checkAgain")}</Button>
          : <Button disabled={blocked} busy={step === "charging" || step === "issuing"} loading={checkout.holdingLeave} onPress={() => void checkout.confirm()}>
            {t(step === "charging" ? "inStoreSale.charge.charging" : step === "issuing" ? "inStoreSale.charge.issuing" : "inStoreSale.charge.confirm")}</Button>}
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  bar: { alignItems: "flex-start", paddingHorizontal: tokens.spacing["2"], paddingVertical: tokens.spacing["1"], borderBottomWidth: tokens.sizing.borderWidth },
  content: { padding: tokens.spacing["4"], gap: tokens.spacing["4"], width: "100%", maxWidth: 640, alignSelf: "center" },
  footer: { gap: tokens.spacing["2"], padding: tokens.spacing["3"], borderTopWidth: tokens.sizing.borderWidth },
  figures: { fontVariant: ["tabular-nums"] },
});
