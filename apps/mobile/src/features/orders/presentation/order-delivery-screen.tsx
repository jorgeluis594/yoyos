import { estimatedDeliveryCharge, estimatedExtraFeeCharge } from "@mobile/features/orders/domain/order-estimates";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SafeAreaView as NativeSafeAreaView } from "react-native-screens/experimental";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import type { ChangeOrderDeliveryRequest, OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { orders } from "@mobile/features/orders/composition";
import { deliverySettings } from "@mobile/features/delivery-settings";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useCan } from "@mobile/features/users/ui-composition";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { add, subtract, type Money } from "@shared/money";
import { freeDeliveryFor } from "@shared/discounts";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { askFreeDeliveryLoss } from "@mobile/features/orders/presentation/discount-dialogs";
import type { DeliveryQuotation } from "@mobile/features/delivery-settings";
import { useTheme } from "@mobile/hooks/use-theme";
import { orderLanguage } from "@mobile/features/orders/presentation/order-labels";
import { DeliveryForm, useDeliveryQuotation } from "@mobile/features/orders/presentation/delivery-form/delivery-form";
import { DispatchDayField } from "@mobile/features/orders/presentation/delivery-form/dispatch-day-field";
import { deliveryModel, deliveryRequest, deliveryValuesFromOrder, emptyDeliveryValues, startedDelivery, type DeliveryErrors, type DeliveryFormContext, type OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";

export default function OrderDeliveryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { state } = useAccess();
  const canConfigure = useCan("settings.manage");
  const theme = useTheme();
  const companyId = state.status === "ready" ? state.company.id : "";
  const locale = i18n.language === "pt-BR" ? "pt-BR" : "es-PE";
  const [order, setOrder] = useState<OrderAggregateResponse | null>(null);
  const [settings, setSettings] = useState<DeliverySettingsResponse | null>(null);
  const [values, setValues] = useState<OrderDeliveryFormValues>(() => emptyDeliveryValues("", ""));
  const [submitted, setSubmitted] = useState(false);
  /** Bumped to empty the form, so the district fields start over. */
  const [formVersion, setFormVersion] = useState(0);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const busy = loading || saving;
  const [error, setError] = useState("");
  const scroll = useRef<ScrollView>(null);
  useEffect(() => { if (error) scroll.current?.scrollToEnd({ animated: false }); }, [error]);
  const [locked, setLocked] = useState(false);
  const inFlight = useRef(false);
  const initialized = useRef(false);
  const focused = useRef(false);
  const load = useCallback(async () => {
    if (!companyId || inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    const [aggregate, config] = await Promise.all([orders.loadOrderAggregate(id), deliverySettings.get()]);
    if (aggregate.success && config.success) {
      const current = aggregate.data;
      setOrder(current); setSettings(config.data); setError(""); setSubmitted(false);
      setLocked(current.status !== "active" || current.cancelled || current.deliveryStatus !== "pending");
      setValues(deliveryValuesFromOrder(current)); setFormVersion(value => value + 1);
    } else setError(!aggregate.success && aggregate.error.code === "ORDER_NOT_FOUND" ? "orderNotFound" : "loadOrderDeliveryError");
    inFlight.current = false; setLoading(false);
  }, [companyId, id]);
  useEffect(() => { if (companyId && !initialized.current) { initialized.current = true; void load(); } }, [companyId, load]);
  const refreshSettings = useCallback(async () => {
    if (!companyId || inFlight.current) return;
    inFlight.current = true; setLoading(true);
    const result = await deliverySettings.get();
    if (result.success) { setSettings(result.data); setError(""); setQuoteAttempt(value => value + 1); }
    else setError("loadOrderDeliveryError");
    inFlight.current = false; setLoading(false);
  }, [companyId]);
  useFocusEffect(useCallback(() => {
    if (!companyId) return;
    if (focused.current) void refreshSettings();
    else focused.current = true;
  }, [companyId, refreshSettings]));

  const delivery = order?.delivery ?? null;
  const savedOptionId = delivery && delivery.method !== "store" ? delivery.pricing.optionId : undefined;
  const districtCode = values.districtCode;
  const canQuote = !!order && !!settings && !!districtCode && !locked && (settings.home.enabled || settings.agency.enabled || !!savedOptionId);
  const { quotation, quoting, quoteError } = useDeliveryQuotation({ enabled: canQuote, districtCode, savedOptionId,
    requestKey: `${companyId}/${id}/${districtCode}/${quoteAttempt}/${settings?.version}` });
  const opened = order && !delivery ? deliveryValuesFromOrder(order) : undefined;
  const context: DeliveryFormContext | null = order && settings ? { opened,
    saved: delivery ? { delivery, cost: order.deliveryCost } : null, baseDay: order.scheduledDispatchDate,
    baseTransit: order.deliveryTransitDays ?? null, settings, quotation } : null;
  const model = context ? deliveryModel(values, context) : null;

  const formatPrice = (price: Money) => new Intl.NumberFormat(locale, { style: "currency", currency: price.currency }).format(price.amount);
  const selectedRate = model?.rate ?? null;
  const method = model?.method ?? null;
  const keptDelivery = model?.kept ? delivery : null;
  const price = keptDelivery ? (keptDelivery.method === "store" ? { amount: 0, currency: order!.total.currency } : order!.deliveryCost)
    : method === "store" && order ? { amount: 0, currency: order.total.currency } : selectedRate?.price;
  const pricing = keptDelivery && keptDelivery.method !== "store" ? keptDelivery.pricing : selectedRate;
  const atDestination = pricing?.deliveryPayment === "at_destination";
  const extraFee = pricing?.extraFee ?? null;
  const discount = order?.discounts?.order?.amount ?? null;
  const afterDiscount = order && discount ? subtract(discount)(order.itemsTotal) : null;
  const products = afterDiscount?.success ? afterDiscount.data : order?.itemsTotal;
  const freeFor = (rate: DeliveryQuotation["rates"][number]) => products ? freeDeliveryFor({ offers: quotation?.freeDeliveries ?? [], kept: order?.discounts?.freeDelivery?.terms ?? null,
    products, zoneId: rate.zoneId ?? null, cost: rate.price, payment: rate.deliveryPayment }) : null;
  const savedFree = order?.discounts?.freeDelivery?.terms ?? null;
  const given = keptDelivery ? savedFree : selectedRate ? freeFor(selectedRate) : null;
  const withDelivery = products && order && price !== undefined ? add(estimatedDeliveryCharge(given ? null : price, atDestination ? "at_destination" : null, order.total.currency))(products) : null;
  // A kept delivery charges what the order already says.
  const shownTotal = keptDelivery && order ? { success: true as const, data: order.total }
    : withDelivery?.success ? add(estimatedExtraFeeCharge(extraFee, withDelivery.data.currency))(withDelivery.data) : withDelivery;
  const save = async (request: ChangeOrderDeliveryRequest, freeDeliveryLoss: "refuse" | "accept" = "refuse") => {
    if (inFlight.current || locked) return;
    inFlight.current = true; setSaving(true); setError("");
    const result = await orders.setDelivery(id, "delivery" in request ? { ...request, freeDeliveryLoss } : request);
    if (result.success) { setOrder(result.data); setValues(deliveryValuesFromOrder(result.data)); router.back(); }
    else if (result.error.code === "FREE_DELIVERY_LOST" && result.error.freeDeliveryLoss) {
      askFreeDeliveryLoss(result.error.freeDeliveryLoss, !!order?.taxSubmissionLock, t, formatPrice, () => void save(request, "accept"), () => {});
    } else {
      const code = result.error.code;
      if (["TOTAL_CHANGED", "RATE_UNAVAILABLE", "INVALID_DELIVERY_RATE", "DELIVERY_METHOD_DISABLED"].includes(code)) {
        const latest = await deliverySettings.get();
        if (latest.success) setSettings(latest.data);
        // The option is chosen again at what it costs now; everything typed stays.
        setValues(current => ({ ...current, choice: "", agencyId: "", dayChoice: model?.choice || current.dayChoice }));
        setQuoteAttempt(value => value + 1);
      }
      if (code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED" || code === "INVALID_TRANSITION") setLocked(true);
      setError(code === "TOTAL_CHANGED" ? "orderDeliveryPriceChanged"
        : code === "RATE_UNAVAILABLE" || code === "INVALID_DELIVERY_RATE" ? "orderDeliveryRateUnavailable"
        : code === "DELIVERY_UNAVAILABLE" ? "orderDeliveryUnavailable"
        : code === "DELIVERY_METHOD_DISABLED" ? (canConfigure ? "orderDeliveryDisabled" : "orderDeliveryDisabledAskAdmin")
        : code === "DELIVERY_LOCKED" || code === "ORDER_CANCELLED" || code === "INVALID_TRANSITION" ? "orderDeliveryLocked"
        : code === "INVALID_INPUT" ? "invalidOrderDelivery" : "saveOrderDeliveryError");
    }
    inFlight.current = false; setSaving(false);
  };
  if (state.status !== "ready") return null;
  if (!order || !settings || !context || !model) return busy ? <ScreenState status="loading" title={t("loadingOrderDelivery")} />
    : <ScreenState status="error" title={t("loadOrderDeliveryError")} description={error === "loadOrderDeliveryError" ? undefined : t(error)} onRetry={() => void load()} />;
  const result = submitted ? deliveryRequest(values, model, context, order.total.currency) : null;
  const errors: DeliveryErrors = result?.kind === "invalid" ? result.errors : {};
  const anyMethod = settings.store.enabled || settings.home.enabled || settings.agency.enabled;
  const withForm = anyMethod || !!delivery;
  const editable = !locked && (withForm || !!order.scheduledDispatchDate);
  const buyer = order.buyer?.name || order.buyer?.phone ? { name: order.buyer.name ?? "", phone: order.buyer.phone ?? "" } : null;
  const language = orderLanguage(state.company.country, i18n.language);
  const submit = () => {
    const request = deliveryRequest(values, model, context, order.total.currency);
    setSubmitted(true);
    if (request.kind === "unchanged") router.back();
    else if (request.kind === "send") void save(request.request);
  };
  const leaveUndefined = () => {
    setValues(deliveryValuesFromOrder(order)); setSubmitted(false); setError(""); setFormVersion(value => value + 1);
  };
  const started = !!opened && startedDelivery(values, opened);
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <NativeSafeAreaView style={styles.page} edges={{ bottom: Platform.OS === "ios" }}>
    <ScrollView ref={scroll} style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.back}><Button variant="ghost" onPress={() => router.back()} disabled={busy}>{t("backToOrder")}</Button></View>
      <ThemedText type="title" accessibilityRole="header">{t(order.delivery ? "replaceOrderDelivery" : "assignOrderDelivery")}</ThemedText>
      {locked ? (!error ? <ThemedText>{t("orderDeliveryLocked")}</ThemedText> : null) : <>
        {!anyMethod ? <View style={styles.section}>
          <ThemedText>{t(canConfigure ? "orderDeliveryDisabled" : "orderDeliveryDisabledAskAdmin")}</ThemedText>
          {canConfigure ? <Button variant="secondary" onPress={() => router.push("/settings/delivery")}>{t("configureOrderDelivery")}</Button> : null}
        </View> : null}
        {withForm ? <DeliveryForm key={formVersion} values={values} onChange={(next, automatic) => {
          // Each district chosen is quoted afresh; anything else reuses its quotation.
          if (next.districtCode !== values.districtCode) setQuoteAttempt(value => value + 1);
          setValues(next);
          // The message of a refused save stays until the seller does something.
          if (!automatic) setError("");
        }} model={model} context={context} errors={errors} busy={busy}
          quoting={quoting} quoteError={quoteError} onRetry={() => setQuoteAttempt(value => value + 1)} language={language} locale={locale} customer={buyer} internationalPhone={false}
          showDay freeFor={rate => !!freeFor(rate)} savedFree={!!savedFree} />
          : model.showDay ? <DispatchDayField model={model} locale={locale} disabled={busy} onChange={day => setValues(current => ({ ...current, day, pickedDay: day }))} /> : null}
        {started ? <Button variant="ghost" disabled={busy} onPress={leaveUndefined}>{t("removeShippingDetails")}</Button> : null}
      </>}
      {error ? <ThemedText accessibilityRole="alert" style={{ color: theme.error }}>{t(error)}</ThemedText> : null}
    </ScrollView>
    {editable ? <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.background }]}>
      <View testID="delivery-footer-amounts" style={styles.amounts}>
        <ThemedText type="small" themeColor="textSecondary">{t("orderDeliveryProductsAmount", { amount: formatPrice(order.itemsTotal) })}</ThemedText>
        {discount ? <ThemedText type="small" themeColor="textSecondary">{t("orderDiscounts.rowAmount", { amount: formatPrice(discount) })}</ThemedText> : null}
        {given && price ? <><DiscountPrice before={price} after={{ ...price, amount: 0 }} afterText={t("orderDiscounts.free")} format={formatPrice} prefix={`${t("delivery")}: `} />
          <ThemedText type="small" themeColor="textSecondary">{t("orderDiscounts.freeFrom", { amount: formatPrice(given.minimum) })}</ThemedText></>
          : price !== undefined && shownTotal?.success ? <ThemedText type="small" themeColor="textSecondary">{price === null ? t("orderDeliveryUnpriced") : t(atDestination ? "orderDeliveryAmountAtDestination" : "orderDeliveryAmount", { amount: formatPrice(price) })}</ThemedText> : null}
        {extraFee && shownTotal?.success ? <ThemedText type="small" themeColor="textSecondary">{t(extraFee.payment === "at_destination" ? "orderDeliveryExtraFeeAtDestination" : "orderDeliveryExtraFee", { name: extraFee.name, amount: formatPrice(extraFee.amount) })}</ThemedText> : null}
      </View>
      {shownTotal?.success ? <ThemedText type="subtitle" accessibilityLiveRegion="polite">{t("orderDeliveryTotalAmount", { amount: formatPrice(shownTotal.data) })}</ThemedText> : null}
      <Button onPress={submit} loading={busy} disabled={busy || (quoting && !model.kept && model.method !== "store")}>{t("saveOrderDelivery")}</Button>
    </View> : null}
    </NativeSafeAreaView>
    </KeyboardAvoidingView>
  </SafeAreaView></ThemedView>;
}
const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { gap: 16, padding: 16, paddingBottom: 24, maxWidth: 640, width: "100%", alignSelf: "center" },
  back: { alignSelf: "flex-start" },
  section: { gap: 16 },
  footer: { gap: 8, padding: 16, borderTopWidth: 1, maxWidth: 640, width: "100%", alignSelf: "center" },
  amounts: { gap: 4 },
});
