import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { documentTypeLabel, type Language } from "@mobile/features/orders/presentation/order-labels";
import { OrderDayField } from "@mobile/features/orders/presentation/order-day-field";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";

type Order = OrderAggregateResponse;
type Row = Readonly<{ label: string; value: string; detail?: string; mark?: string }>;

/** The saved delivery as label-value rows, as on the web: modality, place, instructions, who receives and the internal cost. */
function deliveryRows(order: Order, t: (key: string, options?: Record<string, unknown>) => string, language: Language, format: (value: Money) => string): readonly Row[] {
  const delivery = order.delivery;
  if (!delivery) return [{ label: t("orderDetail.delivery.modality"), value: t("orderDetail.delivery.undefined") }];
  const modality: Row = { label: t("orderDetail.delivery.modality"), value: t(`orderDetail.delivery.method.${delivery.method}`) };
  const identity = delivery.recipient.identity;
  const document = identity.kind === "document" ? `${documentTypeLabel(identity.documentType, language)} ${identity.document}` : null;
  const receives: Row = { label: t("orderDetail.delivery.receives"), value: delivery.recipient.name, detail: [formatPhone(delivery.recipient.phone), document].filter(Boolean).join(" · ") };
  if (delivery.method === "store") {
    const point = delivery.pickupPoint;
    return [modality, { label: t("orderDetail.delivery.pickupPoint"), value: point.name, detail: point.address },
      ...(point.instructions ? [{ label: t("orderDetail.delivery.instructions"), value: point.instructions }] : []), receives];
  }
  const atDestination = delivery.pricing.deliveryPayment === "at_destination";
  const cost: Row = order.deliveryCost === null ? { label: t("orderDetail.delivery.internalCost"), value: t("deliveryUnpriced") }
    : { label: t("orderDetail.delivery.internalCost"), value: format(order.deliveryCost), mark: atDestination ? t("detailPaidAtDestination") : undefined };
  if (delivery.method === "agency") {
    const { agency, courier } = delivery;
    return [modality, { label: t("orderDetail.delivery.agency"), value: `${courier.name} · ${agency.name}`, detail: `${agency.address}, ${agency.location.district}` }, receives, cost];
  }
  const destination = delivery.destination;
  return [modality, { label: t("orderDetail.delivery.address"), value: destination.address, detail: destination.district },
    ...(destination.instructions ? [{ label: t("orderDetail.delivery.instructions"), value: destination.instructions }] : []), receives, cost];
}

function LabelValue({ row }: { row: Row }) {
  const theme = useTheme();
  return <View style={styles.row} accessible accessibilityLabel={[`${row.label}: ${row.value}`, row.detail, row.mark].filter(Boolean).join(", ")}>
    <View style={styles.label}>
      <ThemedText type="small" themeColor="textSecondary">{row.label}</ThemedText>
      {row.mark ? <View style={styles.mark}>
        <SymbolView name={{ ios: "banknote", android: "payments" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} />
        <ThemedText type="small" themeColor="textSecondary">{row.mark}</ThemedText>
      </View> : null}
    </View>
    <View style={styles.value}>
      <ThemedText type="small" style={styles.right} selectable>{row.value}</ThemedText>
      {row.detail ? <ThemedText type="small" themeColor="textSecondary" style={styles.right} selectable>{row.detail}</ThemedText> : null}
    </View>
  </View>;
}

type Props = Readonly<{
  order: Order;
  locale: string;
  language: Language;
  format: (value: Money) => string;
  /** «Asignar datos» / «Editar» while the delivery can change. */
  onEdit?: () => void;
  editDisabled: boolean;
  /** Changes the dispatch day while the delivery can change; otherwise the day is read only. */
  onReschedule?: (day: string) => void;
  /** Why the next fulfillment step is blocked, or null. */
  blockedReason: string | null;
  /** The fulfillment error or saved message. */
  status: ReactNode;
}>;

/** «Entrega»: the saved delivery, the dispatch day, the shipped date and why the next step is blocked; the action lives in the fixed bar. */
export function OrderDetailDeliveryCard({ order, locale, language, format, onEdit, editDisabled, onReschedule, blockedReason, status }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const rows = deliveryRows(order, t, language, format);
  const day = order.scheduledDispatchDate;
  const shortDay = day ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)) : undefined;
  const longDate = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: "America/Lima" }).format(new Date(value));
  return <View style={[styles.card, { backgroundColor: theme.backgroundElement, borderColor: theme.border }]}>
    <View style={styles.header}>
      <ThemedText type="subtitle" accessibilityRole="header" style={styles.flex}>{t("orderDetail.delivery.title")}</ThemedText>
      {onEdit ? <Button variant="ghost" disabled={editDisabled} onPress={onEdit}>{t(order.delivery ? "orderDetail.delivery.edit" : "orderDetail.delivery.assign")}</Button> : null}
    </View>
    {rows.map(row => <LabelValue key={row.label} row={row} />)}
    {!order.cancelled ? onReschedule
      ? <OrderDayField row="summary" label={t("orderDetail.delivery.dispatch")} value={day ?? ""} display={shortDay} onChange={onReschedule} />
      : <LabelValue row={{ label: t("orderDetail.delivery.dispatch"), value: shortDay ?? t("noScheduledDispatch") }} /> : null}
    {order.shippedAt ? <ThemedText type="small" themeColor="textSecondary">{t("shippedOn", { date: longDate(order.shippedAt) })}</ThemedText> : null}
    {blockedReason ? <ThemedText type="small" themeColor="textSecondary">{blockedReason}</ThemedText> : null}
    {status}
  </View>;
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth, borderRadius: tokens.radius.card, paddingHorizontal: tokens.spacing["4"], paddingTop: tokens.spacing["1"], paddingBottom: tokens.spacing["4"], gap: tokens.spacing["3"] },
  header: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["2"], minHeight: tokens.sizing.touchTargetMinSize },
  row: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["4"] },
  label: { flexShrink: 0, maxWidth: "45%", gap: 2 },
  value: { flex: 1, alignItems: "flex-end" },
  right: { textAlign: "right" },
  mark: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  flex: { flex: 1 },
});
