import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { ScaledSymbol } from "@mobile/components/ui/scaled-symbol";
import { useTranslation } from "react-i18next";
import type { Money } from "@shared/money";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { PaymentNames } from "@mobile/features/orders/application/load-order-detail";
import { ThemedText } from "@mobile/components/themed-text";
import { ActionMenu } from "@mobile/components/ui/action-menu";
import { Button } from "@mobile/components/ui/button";
import { DetailCard, DetailNote } from "@mobile/features/orders/presentation/order-detail-card";
import { PaymentRow, paymentMethodLabel } from "@mobile/features/orders/presentation/order-payment-parts";
import type { OrderEstimate } from "@mobile/features/orders/domain/order-estimates";
import type { ManualDiscountInput } from "@mobile/features/orders/domain/order-discounts";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { manualDetail } from "@mobile/features/orders/presentation/discount-model";
import { walletPaymentTime } from "@mobile/features/orders/presentation/wallet-labels";
import { useTheme } from "@mobile/hooks/use-theme";
import tokens from "../../../../../../docs/design-tokens.json";
import { salesTimeZone } from "@shared/orders-date";

type Order = OrderAggregateResponse;
type Payment = Order["payments"][number];

const longDate = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short", timeZone: salesTimeZone }).format(new Date(value));

const shortDate = (value: string, locale: string) => new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: salesTimeZone }).format(new Date(value));

/** A confirmed payment is an advance when the running total after it (oldest first, in whole cents) still leaves a balance. */
function advancePayments(order: Order): ReadonlySet<string> {
  const ids = new Set<string>();
  order.payments.flatMap(payment => payment.status === "confirmed" && payment.amount ? [{ id: payment.id, at: payment.data.confirmedAt, cents: Math.round(payment.amount.amount * 100) }] : [])
    .sort((a, b) => a.at.localeCompare(b.at))
    .reduce((running, payment) => { const next = running + payment.cents; if (next < Math.round(order.total.amount * 100)) ids.add(payment.id); return next; }, 0);
  return ids;
}

type Props = Readonly<{
  order: Order;
  locale: string;
  format: (value: Money) => string;
  names: PaymentNames | null;
  /** Units in the order, or in the edit while products are being edited. */
  units: number;
  /** While products are being edited: the estimated amounts, shown with their note. */
  estimate: OrderEstimate | null;
  /** While products are being edited: the order discount as edited and the action that changes it. */
  discountEdit?: Readonly<{ discount: (ManualDiscountInput & Readonly<{ givenBy?: Readonly<{ name: string }> }>) | null; disabled: boolean;
    /** Absent when the person can neither give nor lower one. */ onPress?: () => void }>;
  /** What the last recorded payment left behind. */
  line: Readonly<{ text: string; success: boolean }> | null;
  error: string;
  busy: boolean;
  /** The report the fixed bar reviews keeps no button of its own. */
  barPaymentId: string | null;
  onReceipt: (imageId: string) => void;
  onReview: (payment: Extract<Payment, { status: "reported" }>) => void;
  /** Absent when the person may not void: the card says who can. */
  onVoid?: (paymentId: string, amount: string) => void;
  /** «Cobrar saldo» when the bar marks the delivery and a balance remains. */
  onCollect?: () => void;
}>;

function Row({ label, value, strong = false, mark, icon = false }: { label: string; value: ReactNode; strong?: boolean; mark?: string; icon?: boolean }) {
  const theme = useTheme();
  return <View style={styles.row}>
    <View style={styles.label}>
      <ThemedText themeColor={strong ? "text" : "textSecondary"} style={strong ? styles.strongLabel : undefined}>{label}</ThemedText>
      {mark ? <View style={styles.mark}>
        {icon ? <ScaledSymbol name={{ ios: "banknote", android: "payments" }} size={tokens.sizing.iconInline} tintColor={theme.textSecondary} /> : null}
        <DetailNote>{mark}</DetailNote>
      </View> : null}
    </View>
    {typeof value === "string" ? <ThemedText style={[styles.value, strong && styles.strongValue]}>{value}</ThemedText> : <View>{value}</View>}
  </View>;
}

/** «Pago»: subtotal, delivery and extra fee, total, received and balance, then every payment with its own actions. */
export function OrderDetailPaymentCard({ order, locale, format, names, units, estimate, line, error, busy, barPaymentId, onReceipt, onReview, onVoid, onCollect, discountEdit }: Props) {
  const { t } = useTranslation();
  const theme = useTheme();
  const pricing = order.delivery !== null && order.delivery.method !== "store" ? order.delivery.pricing : null;
  const atDestination = pricing?.deliveryPayment === "at_destination";
  const extraFee = pricing?.extraFee ?? null;
  const advances = advancePayments(order);
  const partly = order.paidAmount.amount > 0 && order.balanceDue.amount > 0;
  const discount = discountEdit ? discountEdit.discount : order.discounts?.order ?? null;
  const discountAmount = estimate?.discount ?? order.discounts?.order?.amount;
  const free = (estimate ? estimate.freeDelivery : !!order.discounts?.freeDelivery) ? order.discounts?.freeDelivery : null;
  const deliveryCharge = estimate?.deliveryCharge ?? order.deliveryCharge;
  return <DetailCard title={t("orderDetail.payment.title")}>
    <Row label={t("orderDetail.payment.subtotal", { count: units })} value={format(estimate?.items ?? order.itemsTotal)} />
    {discount && discountAmount ? <Row label={t("orderDiscounts.row")} value={`−${format(discountAmount)}`} mark={manualDetail(discount, t, format, false)} /> : null}
    {discountEdit?.onPress ? <Button variant="ghost" disabled={discountEdit.disabled} onPress={discountEdit.onPress}>{t(discountEdit.discount ? "orderDiscounts.edit" : "orderDiscounts.add")}</Button> : null}
    {free && order.deliveryCost ? <Row label={t("orderDetail.payment.delivery")} mark={t("orderDiscounts.freeFrom", { amount: format(free.terms.minimum) })}
      value={<DiscountPrice type="default" before={order.deliveryCost} after={{ ...order.deliveryCost, amount: 0 }} afterText={t("orderDiscounts.free")} format={format} />} />
      : atDestination ? order.deliveryCost === null ? <Row label={t("orderDetail.payment.delivery")} value={t("deliveryUnpriced")} />
      : <Row icon label={t("orderDetail.payment.delivery")} value={format(order.deliveryCost)} mark={t("detailPaidAtDestination")} />
      : deliveryCharge.amount > 0 ? <Row label={t("orderDetail.payment.delivery")} value={format(deliveryCharge)} /> : null}
    {extraFee ? extraFee.payment === "at_destination" ? <Row label={extraFee.name} value={format(extraFee.amount)} mark={t("detailPaidAtDestination")} icon />
      : <Row label={extraFee.name} value={format(order.extraFeeCharge)} /> : null}
    <Row label={t("orderDetail.payment.total")} value={format(estimate?.total ?? order.total)} strong />
    {estimate ? <DetailNote>{t("itemsEdit.estimateNote")}</DetailNote> : null}
    {partly ? <>
      <Row label={t("orderDetail.payment.received")} value={format(order.paidAmount)} />
      <Row label={t("orderDetail.payment.balance")} value={format(order.balanceDue)} strong />
    </> : null}
    {order.overpaidAmount.amount > 0 ? <ThemedText type="small" style={{ color: theme.warning }}>{t("overpaid", { amount: format(order.overpaidAmount) })}</ThemedText> : null}
    {line ? <ThemedText accessibilityLiveRegion="polite" style={line.success ? { color: theme.success } : undefined}>{line.text}</ThemedText> : null}
    {order.payments.map(payment => {
      const receiptImageId = payment.status === "reported" ? payment.data.receiptImageId
        : payment.status === "rejected" ? payment.data.report.receiptImageId
        : payment.data.evidence.kind === "buyer_report" ? payment.data.evidence.report.receiptImageId : null;
      const tag = payment.status === "reported" ? t("paymentTagReported") : payment.status === "voided" ? t("paymentTagVoided")
        : payment.status === "rejected" ? t("paymentTagRejected") : advances.has(payment.id) ? t("advancePayment") : t("detailPaymentConfirmed");
      const method = payment.method === null ? undefined : names?.get(payment.id)?.name ?? paymentMethodLabel(t, payment);
      const at = payment.status === "reported" ? payment.data.reportedAt : payment.status === "rejected" ? payment.data.rejectedAt : payment.data.confirmedAt;
      const amount = payment.amount ? format(payment.amount) : "—";
      // A payment read from a wallet notification shows its code; one confirmed by Yoyos says so, with the time of the payment.
      const wallet = payment.status === "confirmed" ? payment.data.walletPayment : undefined;
      const automatic = payment.status === "confirmed" && payment.data.confirmedBy.kind === "system";
      const code = wallet?.code ?? null;
      const lead = automatic ? (code ? t("walletAutoConfirmedWithCode", { code }) : t("walletAutoConfirmed")) : code ? t("walletCode", { code }) : null;
      const leadSpoken = automatic ? (code ? t("walletAutoConfirmedWithCodeSpoken", { code }) : t("walletAutoConfirmed")) : code ? t("walletCodeSpoken", { code }) : null;
      const time = automatic && wallet ? walletPaymentTime(t, wallet.occurredAt, locale) : null;
      const voidable = payment.status === "confirmed" && !order.cancelled;
      return <View key={payment.id}>
        <PaymentRow method={method} amount={amount} tag={payment.status === "confirmed" && method && !advances.has(payment.id) ? undefined : tag}
          meta={[lead, time ?? (payment.status === "reported" ? t("orderDetail.payment.reportedOn", { date: shortDate(at, locale) }) : shortDate(at, locale))].filter(Boolean).join("\n")}
          accessibilityLabel={[method, amount, tag, leadSpoken, time ?? longDate(at, locale), receiptImageId ? t("viewReceipt") : null].filter(Boolean).join(", ")}
          onPress={receiptImageId ? () => onReceipt(receiptImageId) : undefined}
          trailing={voidable && !busy && onVoid ? <View style={styles.menu}><ActionMenu actions={[{ id: "void", label: t("voidPayment"), destructive: true, onSelect: () => onVoid(payment.id, payment.amount ? format(payment.amount) : "") }]} /></View> : undefined} />
        {payment.status === "rejected" && payment.data.reason ? <ThemedText type="small">{payment.data.reason}</ThemedText> : null}
        {payment.status === "reported" && !order.cancelled && payment.id !== barPaymentId
          ? <Button variant="secondary" disabled={busy} onPress={() => onReview(payment)}>{t("detailReviewPayment")}</Button> : null}
      </View>;
    })}
    {!onVoid && order.payments.some(payment => payment.status === "confirmed") ? <DetailNote>{t("voidAskAdministrator")}</DetailNote> : null}
    {error ? <ThemedText style={{ color: theme.error }} accessibilityRole="alert">{error}</ThemedText> : null}
    {onCollect ? <Button variant="secondary" disabled={busy} onPress={onCollect}>{t("orderDetail.payment.collect")}</Button> : null}
  </DetailCard>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: tokens.spacing["3"] },
  label: { flex: 1, gap: 2 },
  /** The dots, not their touch target, reach the edge of the card. */
  menu: { marginRight: -tokens.spacing["3"] },
  mark: { flexDirection: "row", alignItems: "center", gap: tokens.spacing["1"] },
  value: { textAlign: "right", fontVariant: ["tabular-nums"], flexShrink: 0 },
  strongLabel: { fontWeight: "600", fontSize: 18, lineHeight: 24 },
  strongValue: { fontWeight: "600", fontSize: 18, lineHeight: 24 },
});
