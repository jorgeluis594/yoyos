import { deliveryDraftFromOrder } from "@mobile/features/orders/presentation/delivery-fields";
import { estimatedDeliveryCharge, estimatedExtraFeeCharge } from "@mobile/features/orders/domain/order-estimates";
import { useCallback, useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { SafeAreaView as NativeSafeAreaView } from "react-native-screens/experimental";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { SetRatedOrderDeliveryRequest, OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { orders } from "@mobile/features/orders/composition";
import { deliverySettings } from "@mobile/features/delivery-settings";
import { useAccess } from "@mobile/features/users/presentation/access-provider";
import { useCan } from "@mobile/features/users/ui-composition";
import { ThemedText } from "@mobile/components/themed-text";
import { ThemedView } from "@mobile/components/themed-view";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { OptionSelector } from "@mobile/components/ui/option-selector";
import { ScreenState } from "@mobile/components/ui/screen-state";
import { PeruDistrictSelect } from "@mobile/components/peru-district-select";
import { getPeruDistrict, getPeruProvinces, peruDepartments } from "@shared/peru-geography";
import { add, subtract, type Money } from "@shared/money";
import { freeDeliveryFor } from "@shared/discounts";
import { DiscountPrice } from "@mobile/features/orders/presentation/discount-price";
import { askFreeDeliveryLoss } from "@mobile/features/orders/presentation/discount-dialogs";
import type { DeliveryQuotation } from "@mobile/features/delivery-settings";
import { useTheme } from "@mobile/hooks/use-theme";
import { agencyOption, documentTypeLabel, orderLanguage, rateLabel } from "@mobile/features/orders/presentation/order-labels";
import { orderDeliveryFormSchema, type OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";

export default function OrderDeliveryScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const { state } = useAccess();
  const canConfigure = useCan("settings.manage");
  const theme = useTheme();
  const companyId = state.status === "ready" ? state.company.id : "";
  const [editingDistrict, setEditingDistrict] = useState(false);
  const [order, setOrder] = useState<OrderAggregateResponse | null>(null);
  const [settings, setSettings] = useState<DeliverySettingsResponse | null>(null);
  const { control, reset, getValues, setValue, handleSubmit, formState: { isSubmitting } } = useForm<OrderDeliveryFormValues, unknown, SetRatedOrderDeliveryRequest>({
    resolver: zodResolver(orderDeliveryFormSchema),
    defaultValues: { method: "store", rateId: "", agencyId: "", price: null, currency: "PEN", address: "", districtCode: "", instructions: "",
      name: "", phone: "", documentType: "absent", document: "" },
  });
  const [method, districtCode, rateId, agencyId, documentType] = useWatch({ control, name: ["method", "districtCode", "rateId", "agencyId", "documentType"] });
  const [quoteResult, setQuoteResult] = useState<{ key: string; quotation: DeliveryQuotation | null; error: string } | null>(null);
  const [quoteAttempt, setQuoteAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const busy = loading || isSubmitting;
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
      setOrder(current); setSettings(config.data); setError(""); setEditingDistrict(false);
      setLocked(current.status !== "active" || current.cancelled || current.deliveryStatus !== "pending");
      const { name, phone, documentType, document, method, address, instructions } = deliveryDraftFromOrder(current, config.data);
      const destination = current.delivery && "pricing" in current.delivery ? current.delivery.destination : null;
      reset({ name, phone, documentType, document, method, address, instructions, currency: current.total.currency,
        districtCode: destination?.districtCode ?? "", rateId: "", agencyId: "", price: null });
    } else setError(!aggregate.success && aggregate.error.code === "ORDER_NOT_FOUND" ? "orderNotFound" : "loadOrderDeliveryError");
    inFlight.current = false; setLoading(false);
  }, [companyId, id, reset]);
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
  const enabled = (method === "store" ? settings?.store.enabled : method === "home" ? settings?.home.enabled : method === "agency" ? settings?.agency.enabled : false);
  const canQuote = !!order && (method === "home" || method === "agency") && !!districtCode && !!enabled && !locked;
  const requestKey = `${companyId}/${id}/${method}/${districtCode}/${quoteAttempt}/${settings?.version}`;
  const quotation = canQuote && quoteResult?.key === requestKey ? quoteResult.quotation : null;
  const quoteError = canQuote && quoteResult?.key === requestKey ? quoteResult.error : "";
  const quoting = canQuote && quoteResult?.key !== requestKey;
  useEffect(() => {
    if (!canQuote) return;
    let active = true;
    void deliverySettings.createQuotation(districtCode).then(result => {
      if (!active) return;
      setValue("rateId", ""); setValue("agencyId", ""); setValue("price", null);
      setQuoteResult({ key: requestKey, quotation: result.success ? result.data : null, error: result.success ? "" : "orderQuotationError" });
    });
    return () => { active = false; };
  }, [canQuote, districtCode, requestKey, setValue]);
  const rates = quotation?.districtCode === districtCode ? quotation.rates.filter(rate => rate.method === method) : [];
  const selectedRate = rates.find(rate => rate.id === rateId);
  // One rate for the district leaves nothing to choose: it is selected (with its only agency, as when it is chosen by hand).
  const onlyRate = rates.length === 1 && !quoting ? rates[0] : null;
  useEffect(() => {
    if (!onlyRate || rateId === onlyRate.id) return;
    setValue("rateId", onlyRate.id); setValue("price", onlyRate.price);
    setValue("agencyId", "agencies" in onlyRate && onlyRate.agencies.length === 1 ? onlyRate.agencies[0].id : "");
  }, [onlyRate, rateId, setValue]);
  const formatPrice = (price: Money) => new Intl.NumberFormat(i18n.language === "pt-BR" ? "pt-BR" : "es-PE", { style: "currency", currency: price.currency }).format(price.amount);
  const price = method === "store" && order ? { amount: 0, currency: order.total.currency } : selectedRate?.price;
  const atDestination = method !== "store" && selectedRate?.deliveryPayment === "at_destination";
  const extraFee = method !== "store" ? selectedRate?.extraFee ?? null : null;
  const discount = order?.discounts?.order?.amount ?? null;
  const afterDiscount = order && discount ? subtract(discount)(order.itemsTotal) : null;
  const products = afterDiscount?.success ? afterDiscount.data : order?.itemsTotal;
  const freeFor = (rate: DeliveryQuotation["rates"][number]) => products ? freeDeliveryFor({ offers: quotation?.freeDeliveries ?? [], kept: order?.discounts?.freeDelivery?.terms ?? null,
    products, zoneId: rate.zoneId ?? null, cost: rate.price, payment: rate.deliveryPayment }) : null;
  const given = method !== "store" && selectedRate ? freeFor(selectedRate) : null;
  const withDelivery = products && order && price !== undefined ? add(estimatedDeliveryCharge(given ? null : price, atDestination ? "at_destination" : null, order.total.currency))(products) : null;
  const shownTotal = withDelivery?.success ? add(estimatedExtraFeeCharge(extraFee, withDelivery.data.currency))(withDelivery.data) : withDelivery;
  const agencyChosen = selectedRate?.method === "agency" && selectedRate.agencies.some(agency => agency.id === agencyId);
  const selectionReady = (method === "store" || (!!selectedRate && (method !== "agency" || agencyChosen))) && shownTotal?.success === true;
  const save = async (request: SetRatedOrderDeliveryRequest, freeDeliveryLoss: "refuse" | "accept" = "refuse") => {
    if (inFlight.current || locked || !enabled || !selectionReady || quoting) return;
    inFlight.current = true; setError("");
    const result = await orders.setDelivery(id, { ...request, freeDeliveryLoss });
    if (result.success) { reset(getValues()); setOrder(result.data); router.back(); }
    else if (result.error.code === "FREE_DELIVERY_LOST" && result.error.freeDeliveryLoss) {
      askFreeDeliveryLoss(result.error.freeDeliveryLoss, !!order?.taxSubmissionLock, t, formatPrice, () => void save(request, "accept"), () => {});
    } else {
      const code = result.error.code;
      if (["TOTAL_CHANGED", "RATE_UNAVAILABLE", "INVALID_DELIVERY_RATE", "DELIVERY_METHOD_DISABLED"].includes(code)) {
        const latest = await deliverySettings.get();
        if (latest.success) setSettings(latest.data);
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
    inFlight.current = false;
  };
  if (state.status !== "ready") return null;
  if (!order || !settings) return busy ? <ScreenState status="loading" title={t("loadingOrderDelivery")} />
    : <ScreenState status="error" title={t("loadOrderDeliveryError")} description={error === "loadOrderDeliveryError" ? undefined : t(error)} onRetry={() => void load()} />;
  const point = settings.store.pickupPoint;
  const district = getPeruDistrict(districtCode);
  const districtLabel = district ? `${district.name} · ${getPeruProvinces(district.departmentCode).find(item => item.code === district.provinceCode)?.name} · ${peruDepartments.find(item => item.code === district.departmentCode)?.name}` : "";
  const editable = !locked && (settings.store.enabled || settings.home.enabled || settings.agency.enabled);
  const language = orderLanguage(state.company.country, i18n.language);
  return <ThemedView style={styles.page}><SafeAreaView style={styles.page} edges={["top", "left", "right"]}>
    <KeyboardAvoidingView style={styles.page} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <NativeSafeAreaView style={styles.page} edges={{ bottom: Platform.OS === "ios" }}>
    <ScrollView ref={scroll} style={styles.page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <View style={styles.back}><Button variant="ghost" onPress={() => router.back()} disabled={busy}>{t("backToOrder")}</Button></View>
      <ThemedText type="title" accessibilityRole="header">{t(order.delivery ? "replaceOrderDelivery" : "assignOrderDelivery")}</ThemedText>
      {locked ? (!error ? <ThemedText>{t("orderDeliveryLocked")}</ThemedText> : null) : !settings.store.enabled && !settings.home.enabled && !settings.agency.enabled ? <View style={styles.section}>
        <ThemedText>{t(canConfigure ? "orderDeliveryDisabled" : "orderDeliveryDisabledAskAdmin")}</ThemedText>
        {canConfigure ? <Button variant="secondary" onPress={() => router.push("/settings/delivery")}>{t("configureOrderDelivery")}</Button> : null}
      </View> : <>
        <Controller control={control} name="method" render={({ field, fieldState }) => (
          <Field disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("orderDeliveryMethod")}</FieldLabel><OptionSelector testID="delivery-method" value={enabled ? field.value : null}
          onValueChange={method => { field.onChange(method); setValue("rateId", ""); setValue("agencyId", ""); setValue("price", null); setQuoteAttempt(value => value + 1); }} options={[
            ...(settings.store.enabled ? [{ value: "store", label: t("pickupStoreTitle") }] : []),
            ...(settings.home.enabled ? [{ value: "home", label: t("homeDeliveryTitle") }] : []),
            ...(settings.agency.enabled ? [{ value: "agency", label: t("agencyDeliveryTitle") }] : []),
          ]} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
        {!enabled ? <ThemedText>{t(canConfigure ? "orderDeliveryDisabled" : "orderDeliveryDisabledAskAdmin")}</ThemedText> : null}
        <View style={styles.section}>
        <ThemedText type="subtitle" accessibilityRole="header">{t("orderDeliveryDestinationTitle")}</ThemedText>
        {method === "store" ? <View style={styles.section}><ThemedText type="subtitle" accessibilityRole="header">{t("pickupStoreTitle")}</ThemedText>
          <ThemedText>{point?.name}</ThemedText><ThemedText>{point?.address}</ThemedText>
          {point?.instructions ? <ThemedText themeColor="textSecondary">{point.instructions}</ThemedText> : null}</View> : method === "home" ? <FieldGroup>
          <Controller control={control} name="address" render={({ field, fieldState }) => (
          <Field required disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("orderDeliveryAddress")}</FieldLabel><Input ref={field.ref} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} maxLength={500} multiline accessibilityLabel={t("orderDeliveryAddress")} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
          <Controller control={control} name="instructions" render={({ field, fieldState }) => (
          <Field disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("orderDeliveryInstructions")}</FieldLabel><Input ref={field.ref} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} maxLength={1000} multiline accessibilityLabel={t("orderDeliveryInstructions")} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
        </FieldGroup> : null}
        {method !== "store" ? <View style={styles.section}>
          {district && !editingDistrict ? <Field><FieldLabel>{t("orderDeliveryDistrict")}</FieldLabel>
            <Button variant="secondary" accessibilityLabel={`${t("orderDeliveryDistrict")}: ${districtLabel}`} disabled={busy} onPress={() => setEditingDistrict(true)}>{districtLabel}</Button>
          </Field> : <Controller control={control} name="districtCode" render={({ field }) => <PeruDistrictSelect value={getPeruDistrict(field.value)?.code ?? null}
            disabled={busy} onChange={code => { field.onChange(code ?? ""); setEditingDistrict(!code); setQuoteAttempt(value => value + 1); }} />} />}
          {quoting ? <ThemedText accessibilityLiveRegion="polite">{t("orderQuotationLoading")}</ThemedText> : null}
          {quoteError ? <ThemedText accessibilityRole="alert">{t(quoteError)}</ThemedText> : null}
          {!quoting && quotation && rates.length === 0 ? <ThemedText>{t("orderQuotationEmpty")}</ThemedText> : null}
          {rates.length > 0 ? <Field disabled={busy || quoting} required><FieldLabel>{t("orderDeliveryRate")}</FieldLabel>
            <OptionSelector testID="delivery-rate" value={selectedRate?.id ?? null} options={rates.map(rate => ({ value: rate.id,
              label: rateLabel(rate, rates, rate.price !== null && freeFor(rate) ? t("orderDiscounts.freeOption", { amount: formatPrice(rate.price) }) : rate.price === null ? t("zonesUnpriced") : rate.deliveryPayment === "at_destination" ? `${formatPrice(rate.price)} · ${t("optionPaidAtDestination")}` : rate.price.amount === 0 ? t("zonesFree") : formatPrice(rate.price)) }))}
              onValueChange={id => { const rate = rates.find(rate => rate.id === id); setValue("rateId", rate?.id ?? ""); setValue("price", rate?.price ?? null);
                setValue("agencyId", rate && "agencies" in rate && rate.agencies.length === 1 ? rate.agencies[0].id : ""); }} />
          </Field> : null}
          {method === "agency" && selectedRate && "agencies" in selectedRate ? <Field disabled={busy || quoting} required><FieldLabel>{t("orderDeliveryAgency")}</FieldLabel>
            <OptionSelector testID="delivery-agency" value={selectedRate.agencies.some(agency => agency.id === agencyId) ? agencyId : null}
              options={selectedRate.agencies.map(agencyOption)} onValueChange={id => setValue("agencyId", id ?? "")} />
          </Field> : null}
          {districtCode && !quoting ? <Button variant="ghost" disabled={busy} onPress={() => setQuoteAttempt(value => value + 1)}>{t("orderQuotationRetry")}</Button> : null}
        </View> : null}
        </View>
        <FieldGroup style={[styles.recipient, { borderTopColor: theme.border }]}>
          <ThemedText type="subtitle" accessibilityRole="header">{t("orderDeliveryRecipientTitle")}</ThemedText>
          <Controller control={control} name="name" render={({ field, fieldState }) => (
          <Field required disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("deliveryRecipientName")}</FieldLabel><Input ref={field.ref} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} accessibilityLabel={t("deliveryRecipientName")} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
          <Controller control={control} name="phone" render={({ field, fieldState }) => (
          <Field required disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("deliveryRecipientPhone")}</FieldLabel><Input ref={field.ref} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} keyboardType="phone-pad" accessibilityLabel={t("deliveryRecipientPhone")} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
          <Controller control={control} name="documentType" render={({ field, fieldState }) => (
          <Field required={method === "agency"} disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("deliveryDocumentType")}</FieldLabel><OptionSelector testID="delivery-document-type" value={method === "agency" && field.value === "absent" ? null : field.value} onValueChange={value => field.onChange(value ?? "absent")}
            options={[...(method === "agency" ? [] : [{ value: "absent", label: t("deliveryNoDocument") }]), ...(["national_id", "passport", "foreign_id"] as const).map(value => ({ value, label: documentTypeLabel(value, language) }))]} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} />
          {documentType !== "absent" ? <Controller control={control} name="document" render={({ field, fieldState }) => (
          <Field required disabled={busy} invalid={fieldState.invalid}><FieldLabel>{t("deliveryDocument")}</FieldLabel><Input ref={field.ref} value={field.value} onChangeText={field.onChange} onBlur={field.onBlur} accessibilityLabel={t("deliveryDocument")} />{fieldState.error ? <FieldError>{t(fieldState.error.message ?? "invalidOrderDelivery")}</FieldError> : null}</Field>
        )} /> : null}</FieldGroup>
        <ThemedText type="small" themeColor="textSecondary">{t("orderRatedDeliveryHint")}</ThemedText>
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
      <Button onPress={() => void handleSubmit(request => save(request))()} loading={busy} disabled={busy || !enabled || !selectionReady || quoting}>{t("saveOrderDelivery")}</Button>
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
  recipient: { borderTopWidth: 1, paddingTop: 16 },
  footer: { gap: 8, padding: 16, borderTopWidth: 1, maxWidth: 640, width: "100%", alignSelf: "center" },
  amounts: { gap: 4 },
});
