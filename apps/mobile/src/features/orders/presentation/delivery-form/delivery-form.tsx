import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useTranslation } from "react-i18next";
import { titleCase } from "@shared/locations";
import type { Money } from "@shared/money";
import { savedPhoneForForm } from "@shared/phone";
import { ThemedText } from "@mobile/components/themed-text";
import { Button } from "@mobile/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@mobile/components/ui/field";
import { Input } from "@mobile/components/ui/input";
import { DistrictSelector } from "@mobile/components/district-selector";
import { countryContext, usePlaces } from "@mobile/components/places";
import { deliverySettings, type DeliveryQuotation } from "@mobile/features/delivery-settings";
import { AgencyList } from "@mobile/features/orders/presentation/delivery-form/agency-list";
import { DeliveryOptionList, type DeliveryOptionItem } from "@mobile/features/orders/presentation/delivery-form/delivery-option-list";
import { DispatchDayField } from "@mobile/features/orders/presentation/delivery-form/dispatch-day-field";
import { DeliveryFields, type DeliveryCustomer } from "@mobile/features/orders/presentation/delivery-fields";
import { useCan } from "@mobile/features/users/ui-composition";
import { rateLabel, type Language } from "@mobile/features/orders/presentation/order-labels";
import { withAutoSelection, withChoice, withDistrict, type DeliveryErrors, type DeliveryFormContext, type DeliveryModel, type DeliveryRow, type OrderDeliveryFormValues } from "@mobile/features/orders/presentation/order-delivery-form";

type Rate = DeliveryQuotation["rates"][number];

/** One quotation per district, reused while the option, agency, day or recipient change. */
export function useDeliveryQuotation({ enabled, requestKey, districtCode, savedOptionId }: {
  enabled: boolean; requestKey: string; districtCode: string; savedOptionId?: string;
}) {
  const [result, setResult] = useState<{ key: string; quotation: DeliveryQuotation | null } | null>(null);
  const locations = usePlaces();
  useEffect(() => {
    if (!enabled || !locations) return;
    let active = true;
    void deliverySettings.createQuotation(locations, districtCode, savedOptionId).then(response => {
      if (active) setResult({ key: requestKey, quotation: response.success ? response.data : null });
    });
    return () => { active = false; };
  }, [enabled, locations, districtCode, requestKey, savedOptionId]);
  const current = enabled && result?.key === requestKey ? result : null;
  return { quotation: current?.quotation ?? null, quoting: enabled && !!locations && !current, quoteError: !!current && !current.quotation };
}

type Props = Readonly<{
  values: OrderDeliveryFormValues;
  /** `automatic` marks a change the form made itself, for an option selected by itself. */
  onChange: (values: OrderDeliveryFormValues, automatic?: boolean) => void;
  model: DeliveryModel;
  context: DeliveryFormContext;
  errors: DeliveryErrors;
  busy: boolean;
  quoting: boolean;
  quoteError: boolean;
  onRetry: () => void;
  language: Language;
  locale: string;
  customer: DeliveryCustomer | null;
  internationalPhone: boolean;
  /** A sale handed over or shipped on saving has no day. */
  showDay: boolean;
  /** A free delivery covers this option, with the products and discounts on screen. */
  freeFor: (rate: Rate) => boolean;
  /** «Entrega actual» as the order charges it. */
  savedFree: boolean;
}>;

/** The delivery of an order in its steps: district, option, agency or address, day and who receives. */
export function DeliveryForm({ values, onChange, model, context, errors, busy, quoting, quoteError, onRetry, language, locale, customer, internationalPhone, showDay, freeFor, savedFree }: Props) {
  const { t } = useTranslation();
  const canConfigure = useCan("settings.manage");
  const [editingDistrict, setEditingDistrict] = useState(false);
  const { settings, saved, quotation } = context;
  const locations = usePlaces();
  const district = locations?.getDistrict(values.districtCode) ?? null;
  const province = district ? locations?.getProvince(district.provinceCode) : null;
  const department = district ? locations?.getDepartment(district.departmentCode) : null;
  // A province without a third level shows only itself and its department.
  const districtLabel = district ? [district.standsForProvince ? null : district.name, province?.name, department?.name].filter(Boolean).join(" · ") : "";
  const money = (value: Money) => new Intl.NumberFormat(locale, { style: "currency", currency: value.currency }).format(value.amount);
  // The amount alone goes on the right of the row; how it is paid goes under the name.
  const priceText = (price: Money | null, free: boolean) => price === null ? "" : free ? t("orderDiscounts.free") : price.amount === 0 ? t("zonesFree") : money(price);
  const payment = (price: Money | null, atDestination: boolean, free: boolean) => price === null ? [t("zonesUnpriced")]
    : free ? [t("orderDiscounts.freeBefore", { amount: money(price) })] : atDestination ? [t("optionPaidAtDestination")] : [];
  const priced = (price: Money | null, atDestination: boolean, free: boolean, details: readonly string[]) =>
    ({ price: priceText(price, free), details: [...payment(price, atDestination, free), ...details] });
  const transit = (days: number | undefined) => days === undefined ? [] : [days === 0 ? t("deliveryForm.arrivesSameDay") : t("deliveryForm.arrivesIn", { count: days })];
  const fee = (extra: Rate["extraFee"]) => extra ? [t(extra.payment === "at_destination" ? "orderDeliveryExtraFeeAtDestination" : "orderDeliveryExtraFee", { name: extra.name, amount: money(extra.amount) })] : [];
  const rates = model.rows.flatMap(row => row.kind === "rate" ? [row.rate] : []);
  const item = (row: DeliveryRow): DeliveryOptionItem => {
    if (row.kind === "store") return { key: row.key, title: t("pickupStoreTitle"), price: t("zonesFree"), details: [] };
    if (row.kind === "rate") return { key: row.key, title: rateLabel(row.rate, rates), ...priced(row.rate.price, row.rate.deliveryPayment === "at_destination", row.rate.price !== null && freeFor(row.rate),
      [...transit(row.rate.dispatch?.transitDays), ...fee(row.rate.extraFee)]) };
    const delivery = saved!.delivery;
    const gone = model.notOffered ? [t("deliveryForm.noLongerOffered")] : [];
    if (delivery.method === "store") return { key: row.key, title: t("pickupStoreTitle"), price: t("zonesFree"), details: gone };
    // With another agency it is a new delivery: the row shows what is charged today.
    const today = model.choice === "saved" && !model.kept ? model.rate : null;
    // The saved delivery keeps the price agreed in the order; its name is the current one when it is still quoted.
    const current = quotation?.rates.find(rate => rate.optionId === delivery.pricing.optionId);
    const title = current?.name ?? (delivery.method === "agency" ? `${delivery.courier.name} · ${delivery.agency.name}` : t("homeDeliveryTitle"));
    if (today) return { key: row.key, title, ...priced(today.price, today.deliveryPayment === "at_destination", today.price !== null && freeFor(today),
      [...transit(today.dispatch?.transitDays), ...fee(today.extraFee)]) };
    return { key: row.key, title, ...priced(saved!.cost, delivery.pricing.deliveryPayment === "at_destination", savedFree,
      [...gone, ...transit(context.baseTransit ?? undefined), ...fee(delivery.pricing.extraFee)]) };
  };
  const choose = (key: string) => {
    const row = model.rows.find(entry => entry.key === key);
    if (!row) return;
    const method = row.kind === "saved" ? saved!.delivery.method : row.kind === "store" ? "store" : row.rate.method;
    const next = withChoice({ ...values, choice: model.choice || values.choice }, key, method, context);
    onChange({ ...next, ...(internationalPhone && method !== "store" ? { phone: savedPhoneForForm(next.phone) } : {}) });
  };
  // An option selected by itself gets what a tapped one does: its day, and the phone with its country.
  const selectedByItself = !!model.choice && model.choice !== values.choice;
  const offeredDays = model.offeredDays.join();
  useEffect(() => {
    if (!selectedByItself) return;
    const next = withAutoSelection(values, model, context);
    const phone = internationalPhone && model.method !== "store" ? savedPhoneForForm(next.phone) : next.phone;
    if (next !== values || phone !== values.phone) onChange({ ...next, phone }, true);
    // Only the selection and its days trigger it: what the seller types afterwards stays.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedByItself, model.choice, offeredDays]);
  const changeDistrict = (code: string) => { setEditingDistrict(!code); onChange(withDistrict(values, code, context)); };
  const point = settings.store.pickupPoint;
  const agencyMethod = model.method === "agency";
  const notice = agencyMethod && district && model.level && model.level !== "district"
    ? t(model.level === "province" ? "deliveryForm.agenciesOfProvince" : "deliveryForm.agenciesOfDepartment", { district: titleCase(district.name),
      area: model.level === "province" ? locations!.provinceLabel(district.provinceCode, province?.name ?? "") : titleCase(department?.name ?? "") }) : null;
  const error = (key: keyof DeliveryErrors) => errors[key] ? <FieldError>{t(errors[key])}</FieldError> : null;
  return <FieldGroup>
    {values.method && !settings[values.method].enabled && !model.kept ? <ThemedText>{t(canConfigure ? "orderDeliveryDisabled" : "orderDeliveryDisabledAskAdmin")}</ThemedText> : null}
    {locations ? <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">{t("orderDeliveryDistrict", countryContext(locations))}</ThemedText>
      {district && !editingDistrict ? <Field><Button variant="secondary" accessibilityLabel={`${t("orderDeliveryDistrict", countryContext(locations))}: ${districtLabel}`} disabled={busy}
        onPress={() => setEditingDistrict(true)}>{districtLabel}</Button></Field>
        : <DistrictSelector value={district?.code ?? null} disabled={busy} onChange={code => changeDistrict(code ?? "")} />}
      {errors.districtCode ? <ThemedText accessibilityRole="alert">{t(errors.districtCode)}</ThemedText> : null}
    </View> : null}
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">{t("deliveryForm.option")}</ThemedText>
      {quoting ? <ThemedText accessibilityLiveRegion="polite">{t("orderQuotationLoading")}</ThemedText> : null}
      {quoteError ? <><ThemedText accessibilityRole="alert">{t("orderQuotationError")}</ThemedText>
        <Button variant="secondary" disabled={busy} onPress={onRetry}>{t("orderQuotationRetry")}</Button></> : null}
      {model.rows.length || (errors.choice && !quoting) ? <Field invalid={!!errors.choice}>
        {model.rows.length ? <DeliveryOptionList label={t("deliveryForm.option")} options={model.rows.map(item)} value={model.choice} disabled={busy} onChange={choose} /> : null}
        {error("choice")}</Field> : null}
      {quotation && district && !quotation.rates.some(rate => settings[rate.method].enabled)
        ? <ThemedText>{t("orderQuotationEmpty", { district: titleCase(district.name) })}</ThemedText> : null}
    </View>
    {model.method === "store" ? <View style={styles.section}>
      <ThemedText>{point?.name}</ThemedText><ThemedText>{point?.address}</ThemedText>
      {point?.instructions ? <ThemedText themeColor="textSecondary">{point.instructions}</ThemedText> : null}
    </View> : null}
    {agencyMethod && model.agencies.length ? <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">{t("deliveryForm.agency")}</ThemedText>
      {notice ? <ThemedText type="small">{notice}</ThemedText> : null}
      <Field invalid={!!errors.agencyId}><AgencyList key={`${values.districtCode}/${model.choice}`} agencies={model.agencies} value={model.agencyId} disabled={busy}
        onChange={agencyId => onChange({ ...values, choice: model.choice, method: "agency", agencyId })} />{error("agencyId")}</Field>
    </View> : null}
    {model.method === "home" ? <FieldGroup>
      <Field required disabled={busy} invalid={!!errors.address}><FieldLabel>{t("orderDeliveryAddress")}</FieldLabel>
        <Input value={values.address} onChangeText={address => onChange({ ...values, address })} maxLength={500} multiline accessibilityLabel={t("orderDeliveryAddress")} />{error("address")}</Field>
      <Field disabled={busy}><FieldLabel>{t("orderDeliveryInstructions")}</FieldLabel>
        <Input value={values.instructions} onChangeText={instructions => onChange({ ...values, instructions })} maxLength={1000} multiline accessibilityLabel={t("orderDeliveryInstructions")} /></Field>
    </FieldGroup> : null}
    {showDay && model.showDay ? <DispatchDayField model={model} locale={locale} disabled={busy} onChange={day => onChange({ ...values, day, pickedDay: day })} /> : null}
    <DeliveryFields values={values} onChange={onChange} method={model.method} customer={customer} errors={errors} busy={busy} language={language} internationalPhone={internationalPhone} />
    <ThemedText type="small" themeColor="textSecondary">{t("orderRatedDeliveryHint")}</ThemedText>
  </FieldGroup>;
}
const styles = StyleSheet.create({ section: { gap: 8 } });
