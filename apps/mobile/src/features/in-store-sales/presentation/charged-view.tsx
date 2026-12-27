import { ScrollView, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import type { ChargeState } from "@shared/in-store-charge";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { useTheme } from "@mobile/hooks/use-theme";
import { TicketAction } from "@mobile/features/tickets/ui-composition";
import { useMoney } from "@mobile/features/in-store-sales/presentation/money";
import tokens from "../../../../../../docs/design-tokens.json";

/** The sale just charged, until **Nueva venta**. */
export function ChargedView({ charge, onNewSale }: Readonly<{ charge: Extract<ChargeState, { step: "charged" }>; onNewSale: () => void }>) {
  const { t } = useTranslation();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const { sale, change, voucher } = charge;
  const { kind, outcome } = voucher;
  const voucherText = kind === "none" || outcome === "none" ? null : t(`inStoreSale.voucher.${outcome === "issued" ? "issued" : outcome === "failed" ? "issueFailed" : "issueUnknown"}.${kind}`);

  return <ScrollView contentContainerStyle={styles.content}>
    <View style={[styles.mark, { backgroundColor: theme.successSurface }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <SymbolView name={{ ios: "checkmark", android: "check" }} size={32} tintColor={theme.success} />
    </View>
    <ThemedText type="subtitle" accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.center}>{t("inStoreSale.done.sale", { number: sale.number })}</ThemedText>
    {change ? <View style={styles.change}>
      <ThemedText themeColor="textSecondary">{t("inStoreSale.charge.change")}</ThemedText>
      <ThemedText type="title" style={styles.figures}>{money(change)}</ThemedText>
    </View> : null}
    {voucherText ? <ThemedText accessibilityRole={outcome === "issued" ? "text" : "alert"} style={[styles.center, outcome === "issued" ? null : { color: theme.error }]}>{voucherText}</ThemedText> : null}
    <View style={styles.actions}>
      <Button onPress={onNewSale}>{t("inStoreSale.done.newSale")}</Button>
      <TicketAction orderId={sale.orderId} />
      <Button variant="ghost" onPress={() => router.push({ pathname: "/in-store-sale/order/[id]", params: { id: sale.orderId } })}>{t("inStoreSale.done.view")}</Button>
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, alignItems: "center", justifyContent: "center", gap: tokens.spacing["4"], padding: tokens.spacing["4"] },
  mark: { width: 64, height: 64, borderRadius: 32, alignItems: "center", justifyContent: "center" },
  center: { textAlign: "center" },
  change: { alignItems: "center" },
  figures: { fontVariant: ["tabular-nums"] },
  actions: { alignSelf: "stretch", gap: tokens.spacing["3"], maxWidth: 480, width: "100%" },
});
