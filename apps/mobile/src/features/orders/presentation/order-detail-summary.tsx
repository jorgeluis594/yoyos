import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ThemedText } from "@mobile/components/themed-text";
import { DetailNote } from "@mobile/features/orders/presentation/order-detail-card";
import { OrderBuyerName } from "@mobile/features/orders/presentation/order-buyer";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";
import { salesTimeZone } from "@shared/orders-date";

type Order = OrderAggregateResponse;
export type StateLabel = Readonly<{ key: string; text: string; tone: "warning" | "info" | "neutral" | "done" }>;

/** The labels under the title, as on the web: «Completado» or «Cancelado» alone, or the payment («Pago por revisar», «Por cobrar S/ 60.00», «Pagado») and the delivery. */
export function orderStateLabels(order: Order, t: TFunction, format: (value: Order["total"]) => string): readonly StateLabel[] {
  if (order.cancelled) return [{ key: "order", text: t("orderDetail.labels.cancelled"), tone: "neutral" }];
  if (order.status === "completed") return [{ key: "order", text: t("orderDetail.labels.completed"), tone: "done" }];
  const payment: StateLabel = order.payments.some(row => row.status === "reported") ? { key: "payment", text: t("orderDetail.labels.review"), tone: "info" }
    : order.balanceDue.amount > 0 ? { key: "payment", text: t("orderDetail.labels.toCollect", { amount: format(order.balanceDue) }), tone: "warning" }
    : { key: "payment", text: t("orderDetail.labels.paid"), tone: "done" };
  return [payment, { key: "delivery", text: t(`orderDetail.labels.${order.deliveryStatus}`), tone: "neutral" }];
}

type Props = Readonly<{
  order: Order;
  locale: string;
  format: (value: Order["total"]) => string;
  /** «Pendiente de confirmación del comprador» or «Confirmado por el comprador», or null when it does not apply. */
  confirmation: string | null;
  /** The two buttons and the link states under them. */
  actions: ReactNode;
}>;

/** State labels, buyer · date, origin, the buyer's confirmation and the two main buttons. */
export function OrderDetailSummary({ order, locale, format, confirmation, actions }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const labels = orderStateLabels(order, t, format);
  const created = new Date(order.createdAt);
  const shortDate = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: salesTimeZone }).format(created);
  const longDate = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: salesTimeZone }).format(created);
  return <View style={styles.summary}>
    <View accessible accessibilityLabel={t("orderDetail.labels.name", { labels: labels.map(label => label.text).join(", ") })} style={styles.labels}>
      {labels.map(label => label.tone === "done" ? <View key={label.key} style={styles.done}>
        <ScaledSymbol name={{ ios: "checkmark", android: "check" }} size={tokens.sizing.iconInline} tintColor={theme.success} />
        <ThemedText type="small" themeColor="textSecondary">{label.text}</ThemedText>
      </View> : <View key={label.key} style={[styles.tag, { backgroundColor: label.tone === "warning" ? theme.warningSurface : label.tone === "info" ? theme.infoSurface : theme.secondary }]}>
        <ThemedText type="small" style={{ color: label.tone === "warning" ? theme.warning : label.tone === "info" ? theme.info : theme.text }}>{label.text}</ThemedText>
      </View>)}
    </View>
    <View style={styles.line}>
      <OrderBuyerName buyer={order.buyer} buyerContact={order.buyerContact} source={order.source} labelled style={[styles.small, { color: theme.textSecondary }]} />
      <DetailNote accessibilityLabel={t("createdOn", { date: longDate })}>· {shortDate}</DetailNote>
      {order.place ? <DetailNote>· {order.place.branch.name}</DetailNote> : null}
    </View>
    {order.source === "catalog" ? <DetailNote>{t("fromCatalog")}</DetailNote> : null}
    {confirmation ? <DetailNote>{confirmation}</DetailNote> : null}
    {actions}
  </View>;
}

const styles = StyleSheet.create({
  summary: { gap: tokens.spacing["2"], paddingBottom: tokens.spacing["1"] },
  labels: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.spacing["2"] },
  tag: { paddingHorizontal: tokens.spacing["2"], paddingVertical: 2, borderRadius: tokens.radius.badge },
  done: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  line: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: tokens.spacing["1"] },
  small: { fontWeight: "400", fontSize: 14, lineHeight: 20 },
});
