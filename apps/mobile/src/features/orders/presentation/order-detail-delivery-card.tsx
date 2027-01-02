import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import { ThemedText } from "@mobile/components/themed-text";
import { formatPhone } from "@mobile/features/customers/ui-composition";
import { documentTypeLabel, type Language } from "@mobile/features/orders/presentation/order-labels";
import { DetailCard, DetailNote } from "@mobile/features/orders/presentation/order-detail-card";
import { OrderDayField } from "@mobile/features/orders/presentation/order-day-field";
import { shortDispatchDay } from "@mobile/features/orders/presentation/order-delivery-form";
import { arrivalDate } from "@shared/dispatch-days";
import { parseDispatchDate } from "@shared/dispatch-date";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";
import { salesTimeZone } from "@shared/orders-date";

type Order = OrderAggregateResponse;
type Row = Readonly<{ label: string; value: string; details?: readonly string[]; mark?: string }>;

/** The saved delivery as label-value rows, as on the web: modality, place, instructions, who receives and the internal cost. */
function deliveryRows(order: Order, t: (key: string, options?: Record<string, unknown>) => string, language: Language, format: (value: Money) => string): readonly Row[] {
  const delivery = order.delivery;
  if (!delivery) return order.deliveryStatus === "delivered" ? [] : [{ label: t("orderDetail.delivery.modality"), value: t("orderDetail.delivery.undefined") }];
  const modality: Row = { label: t("orderDetail.delivery.modality"), value: t(`orderDetail.delivery.method.${delivery.method}`) };
  const identity = delivery.recipient.identity;
  const document = identity.kind === "document" ? `${documentTypeLabel(identity.documentType, language)} ${identity.document}` : null;
  const receives: Row = { label: t("orderDetail.delivery.receives"), value: delivery.recipient.name, details: [formatPhone(delivery.recipient.phone), ...(document ? [document] : [])] };
  if (delivery.method === "store") {
    const point = delivery.pickupPoint;
    return [modality, { label: t("orderDetail.delivery.pickupPoint"), value: point.name, details: [point.address] },
      ...(point.instructions ? [{ label: t("orderDetail.delivery.instructions"), value: point.instructions }] : []), receives];
  }
  const atDestination = delivery.pricing.deliveryPayment === "at_destination";
  const cost: Row = order.deliveryCost === null ? { label: t("orderDetail.delivery.internalCost"), value: t("deliveryUnpriced") }
    : { label: t("orderDetail.delivery.internalCost"), value: format(order.deliveryCost), mark: atDestination ? t("detailPaidAtDestination") : undefined };
  if (delivery.method === "agency") {
    const { agency, courier } = delivery;
    return [modality, { label: t("orderDetail.delivery.agency"), value: `${courier.name} · ${agency.name}`, details: [`${agency.address}, ${agency.location.district}, ${agency.location.province}`] }, receives, cost];
  }
  const destination = delivery.destination;
  return [modality, { label: t("orderDetail.delivery.address"), value: destination.address, details: [`${destination.district}, ${destination.province}`] },
    ...(destination.instructions ? [{ label: t("orderDetail.delivery.instructions"), value: destination.instructions }] : []), receives, cost];
}

function LabelValue({ row }: { row: Row }) {
  const theme = useTheme();
  return <View style={styles.row} accessible accessibilityLabel={[`${row.label}: ${row.value}`, ...(row.details ?? []), row.mark].filter(Boolean).join(", ")}>
    <View style={styles.label}>
      <ThemedText themeColor="textSecondary">{row.label}</ThemedText>
      {row.mark ? <View style={styles.mark}>
        <ScaledSymbol name={{ ios: "banknote", android: "payments" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} />
        <DetailNote>{row.mark}</DetailNote>
      </View> : null}
    </View>
    <View style={styles.value}>
      <ThemedText style={styles.right} selectable>{row.value}</ThemedText>
      {row.details?.map(line => <DetailNote key={line} style={styles.right} selectable>{line}</DetailNote>)}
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

/** «Entrega»: the saved delivery, the dispatch day, the shipped and delivered dates and why the next step is blocked; the action lives in the fixed bar. */
export function OrderDetailDeliveryCard({ order, locale, language, format, onEdit, editDisabled, onReschedule, blockedReason, status }: Props) {
  const { t } = useTranslation();
  const rows = deliveryRows(order, t, language, format);
  const day = order.scheduledDispatchDate;
  const parsed = day ? parseDispatchDate(day) : null;
  const transit = order.deliveryTransitDays ?? null;
  const shortDay = !parsed?.success ? undefined : transit === null ? shortDispatchDay(parsed.data, locale)
    : t("orderDetail.delivery.dispatchArrival", { day: shortDispatchDay(parsed.data, locale), arrival: shortDispatchDay(arrivalDate(parsed.data, transit), locale) });
  const longDate = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: salesTimeZone }).format(new Date(value));
  return <DetailCard title={t("orderDetail.delivery.title")} action={onEdit ? { label: t(order.delivery ? "orderDetail.delivery.edit" : "orderDetail.delivery.assign"), accessibilityLabel: order.delivery ? t("orderDetail.delivery.editLabel") : undefined, disabled: editDisabled, onPress: onEdit } : undefined}>
    {rows.map(row => <LabelValue key={row.label} row={row} />)}
    {!order.cancelled ? onReschedule
      ? <OrderDayField row="summary" label={t("orderDetail.delivery.dispatch")} value={day ?? ""} display={shortDay} onChange={onReschedule} />
      : <LabelValue row={{ label: t("orderDetail.delivery.dispatch"), value: shortDay ?? t("noScheduledDispatch") }} /> : null}
    {order.shippedAt ? <DetailNote>{order.shippedByVoucher ? t("shippedOnByVoucher", { date: longDate(order.shippedAt), courier: order.shippedByVoucher.courier })
      : t("shippedOn", { date: longDate(order.shippedAt) })}</DetailNote> : null}
    {order.deliveredAt ? <DetailNote>{t(order.deliveredBy === "buyer_message" ? "deliveredOnByMessage" : "deliveredOn", { date: longDate(order.deliveredAt) })}</DetailNote> : null}
    {/* Where the goods are picked up, or will be; a cancelled order names no warehouse. */}
    {order.place?.warehouse && !order.cancelled ? <DetailNote>{t(order.stockDeducted ? "orderDetail.delivery.deductedFrom" : "orderDetail.delivery.leavesFrom", { warehouse: order.place.warehouse.name })}</DetailNote> : null}
    {blockedReason ? <DetailNote>{blockedReason}</DetailNote> : null}
    {status}
  </DetailCard>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["4"] },
  label: { flexShrink: 0, maxWidth: "45%", gap: 2 },
  value: { flex: 1, alignItems: "flex-end" },
  right: { textAlign: "right", fontVariant: ["tabular-nums"] },
  mark: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
});
