import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import { ThemedText } from "@mobile/components/themed-text";
import { useTheme } from "@mobile/hooks/use-theme";
import { pendingOrderStore } from "@mobile/features/orders/composition-pending-sales";
import type { PendingOrderConfirmation } from "@mobile/features/orders/application/order-operations";
import { draftPaymentLabel } from "@mobile/features/orders/domain/payment-selection";

/** The kept sales of a deactivated person, with what the business needs to register them. Nothing here sends or discards. */
export function UnsentSales({ companyId, companyName, attempt }: Readonly<{ companyId: string; companyName: string; attempt: number }>) {
  const { t } = useTranslation();
  const [pending, setPending] = useState<Awaited<ReturnType<typeof pendingOrderStore.list>> | null>(null);
  useEffect(() => {
    let active = true;
    void pendingOrderStore.list(companyId).then(result => { if (active) setPending(result); });
    return () => { active = false; };
  }, [companyId, attempt]);
  if (!pending) return null;
  if (!pending.success) return <ThemedText accessibilityRole="alert">{t("pendingReadError")}</ThemedText>;
  const count = pending.data.length;
  if (!count) return null;
  return <View style={styles.section}>
    <ThemedText type="smallBold" accessibilityRole="header">{t("unsentSalesTitle", { count, store: companyName })}</ThemedText>
    <ThemedText>{t("unsentSalesHint", { count })}</ThemedText>
    {pending.data.map(sale => <UnsentSale key={sale.id} sale={sale} />)}
  </View>;
}

function UnsentSale({ sale }: Readonly<{ sale: PendingOrderConfirmation }>) {
  const theme = useTheme();
  const { t, i18n } = useTranslation();
  const format = ({ amount, currency }: Money) => new Intl.NumberFormat(i18n.language === "pt-BR" ? "pt-BR" : "es-PE",
    { style: "currency", currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
  const customer = sale.request.customer;
  return <View testID="unsent-sale" style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    {sale.branchName ? <ThemedText type="small" themeColor="textSecondary">{t("saleBranch.current", { branch: sale.branchName })}</ThemedText> : null}
    {customer ? <ThemedText type="smallBold">{[customer.name, customer.phone].filter(Boolean).join(" · ")}</ThemedText> : null}
    {sale.request.items.map((item, index) => <ThemedText key={item.variantId}>{[
      `${item.quantity} × ${sale.productNames?.[item.variantId] ?? t("unnamedProduct", { number: index + 1 })}`,
      sale.itemLabels?.[item.variantId],
    ].filter(Boolean).join(" · ")}</ThemedText>)}
    <View style={styles.amountRow}><ThemedText type="smallBold">{t("totalLabel")}</ThemedText>
      <ThemedText type="smallBold" style={styles.amount}>{format(sale.shownTotal)}</ThemedText></View>
    {sale.request.payments?.map(payment => {
      const name = sale.paymentNames?.[payment.paymentId]
        ?? ("method" in payment ? draftPaymentLabel(t, { method: payment.method, walletProvider: payment.walletProvider }, { kind: "loading" }) : undefined);
      return <View key={payment.paymentId} style={styles.amountRow}>
        <ThemedText type="small" themeColor="textSecondary">{name ? t("unsentPaymentNamed", { name }) : t("unsentPayment")}</ThemedText>
        <ThemedText type="small" style={styles.amount}>{format(payment.amount)}</ThemedText>
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  card: { borderWidth: 1, borderRadius: 8, padding: 16, gap: 8 },
  amountRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 },
  amount: { fontVariant: ["tabular-nums"], textAlign: "right", flexShrink: 1 },
});
