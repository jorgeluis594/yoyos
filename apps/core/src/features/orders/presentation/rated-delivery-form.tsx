import { useEffect, type KeyboardEvent, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { quotationResponseSchema } from "@shared/contracts/quotations";
import type { DispatchDate } from "@shared/dispatch-date";
import type { TransitDays } from "@shared/dispatch-days";
import { freeDeliveryFor, type FreeDeliveryTerms } from "@shared/discounts";
import type { Money } from "@shared/money";
import { getPeruDistrict, peruDeliveryDistrict, type PeruDistrictCode } from "@shared/peru-geography";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import { PeruDistrictSelect } from "@core/app/components/peru-district-select";
import { AgencyList, type ListedAgency } from "@core/app/components/agency-list";
import { DispatchDayField, formatDispatchDay } from "@core/app/components/dispatch-day-field";
import { PaidAtDestinationMark } from "@core/app/components/paid-at-destination";
import { titleCase } from "@core/app/components/zone-entries";
import { deliveryAmountText } from "@core/app/delivery-amount";
import { rateLabel } from "@core/app/rate-label";
import { useClientReady } from "@core/app/use-client-ready";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Field, FieldError, FieldLabel, FieldSet } from "@core/app/components/ui/field";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { RadioGroup, RadioGroupItem } from "@core/app/components/ui/radio-group";
import { discountHeaders } from "@core/src/features/orders/presentation/discounts-client";
import {
  applyQuotation, chooseAgency, chooseDistrict, chooseRate, chooseSaved, chooseStore, courierOf, dispatchNotice, draftTransitDays, isSavedOption, keepsSavedDelivery,
  type DeliveryDraft, type OrderViewState, type QuotedRate,
} from "@core/src/features/orders/presentation/order-view-state";

/** `POST /api/quotations` for the seller: the rates with their price and zone, and the active free deliveries, of the district asked and no other. */
const sellerQuotationSchema = (districtCode: string | null) => quotationResponseSchema.refine(({ destination, rates }) => destination.districtCode === districtCode
  && rates.every(rate => rate.price === null || rate.price.currency === "PEN") && new Set(rates.map(rate => rate.id)).size === rates.length);

/** «Se quitará el día de despacho…» or «El día de despacho cambia…», before saving. */
export function DispatchNoticeText({ state }: Readonly<{ state: OrderViewState }>) {
  const { t, i18n } = useTranslation();
  const notice = dispatchNotice(state);
  if (!notice) return null;
  const day = (value: DispatchDate) => formatDispatchDay(value, i18n.language);
  return <p role="status" className="text-sm font-medium">{notice.kind === "cleared" ? t("orderDelivery.dayCleared", { day: day(notice.day) })
    : t("orderDelivery.dayChanges", { from: day(notice.from), to: day(notice.to) })}</p>;
}

type OptionRow = Readonly<{
  value: string; name: string; badge?: string; detail?: ReactNode; price: Money | null; atDestination: boolean;
  extraFee: Readonly<{ name: string; amount: Money; payment: "prepaid" | "at_destination" }> | null; covered: boolean; transitDays: number | null;
  choose: () => void;
}>;

function OptionList({ idPrefix, rows, value, disabled, error }: Readonly<{ idPrefix: string; rows: readonly OptionRow[]; value: string; disabled: boolean; error?: string }>) {
  const { t, i18n } = useTranslation();
  const amount = (money: Money) => new Intl.NumberFormat(i18n.language === "pt" ? "pt-BR" : "es-PE", { style: "currency", currency: money.currency }).format(money.amount);
  return <Field data-invalid={error !== undefined}>
    <span id={`${idPrefix}-rate-label`} data-slot="label" className="text-sm font-medium">{t("orderDelivery.rate")}</span>
    <div id={`${idPrefix}-rateId`} tabIndex={-1} className="min-w-0 outline-none">
      <RadioGroup value={value} disabled={disabled} aria-labelledby={`${idPrefix}-rate-label`} aria-describedby={error ? `${idPrefix}-rateId-error` : undefined}
        onValueChange={next => rows.find(row => row.value === next)?.choose()} className="flex flex-col gap-0 divide-y rounded-[var(--radius-control)] border border-input">
        {rows.map(row => <label key={row.value} className="flex min-h-12 cursor-pointer items-start gap-3 px-4 py-3 has-[[data-state=checked]]:bg-accent has-[[data-state=checked]]:text-accent-foreground">
          <RadioGroupItem value={row.value} aria-invalid={error ? true : undefined} className="mt-1" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium break-words">{row.name}</span>
            {row.badge && <span className="text-sm text-muted-foreground">{row.badge}</span>}
            {row.detail && <span className="text-sm break-words">{row.detail}</span>}
            {row.transitDays !== null && <span className="text-sm text-muted-foreground">{row.transitDays === 0 ? t("orderDelivery.sameDay") : t("orderDelivery.transit", { count: row.transitDays })}</span>}
          </span>
          <span className="flex shrink-0 flex-col items-end text-right text-sm">
            <span className="font-medium">{row.covered && row.price ? <FreeDeliveryPrice cost={row.price} /> : deliveryAmountText(row.price, row.atDestination ? "at_destination" : "prepaid", t, i18n.language, "deliveryZones.free")}</span>
            {row.atDestination && row.price !== null && <PaidAtDestinationMark />}
            {row.extraFee && <span>{row.extraFee.name} {amount(row.extraFee.amount)}</span>}
            {row.extraFee?.payment === "at_destination" && <PaidAtDestinationMark />}
          </span>
        </label>)}
      </RadioGroup>
    </div>
    {error && <FieldError id={`${idPrefix}-rateId-error`}>{error}</FieldError>}
  </Field>;
}

const preventSubmit = (event: KeyboardEvent) => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault(); };

/**
 * The district, the one list of options, the agency or address and the dispatch day of an order's delivery, controlled by the order view.
 * It quotes once per district; changing the option, agency, day or recipient reuses that quotation.
 */
export function DeliveryPlaceFields({ state, settings, disabled, invalid, idPrefix, onChange, freeDelivery }: Readonly<{
  state: OrderViewState; settings: DeliverySettingsResponse | null; disabled: boolean; invalid: ReadonlySet<string>; idPrefix: string;
  onChange: (delivery: DeliveryDraft) => void;
  /** The products after discounts and the free delivery the saved order holds: an option they cover reads struck through and «Gratis». */
  freeDelivery?: Readonly<{ products: Money; kept: FreeDeliveryTerms | null }>;
}>) {
  const { t } = useTranslation();
  const ready = useClientReady();
  const { delivery } = state.draft;
  const { fields, tab } = delivery;
  const order = state.loaded?.order ?? null;
  const saved = state.base && state.base.delivery.saved.tab !== "none" ? state.base.delivery.saved : null;
  const agreed = saved ? order?.delivery ?? null : null;
  const savedOptionId = saved && saved.tab !== "store" ? saved.fields.optionId : undefined;
  const district = fields.districtCode === null ? null : getPeruDistrict(fields.districtCode);
  const quotes = district !== null && district !== undefined && !disabled;
  // A query although it posts: the last district wins. It is asked once per district, never again by itself, and a failed one waits for **Reintentar**.
  const { data, isError, refetch } = useQuery({
    queryKey: ["orders", "quotation", fields.districtCode, savedOptionId, state.quoteEpoch ?? 0, settings?.version],
    queryFn: ({ signal }) => requestJson("/api/quotations", sellerQuotationSchema(fields.districtCode),
      { ...jsonBody("POST", { destination: { country: "PE", districtCode: fields.districtCode }, savedOptionId }, discountHeaders), signal }),
    enabled: query => quotes && query.state.status !== "error",
    staleTime: Infinity,
  });
  const quotation = quotes ? data : undefined;
  const next = quotation ? applyQuotation(state, quotation) : null;
  const nextKey = next === null ? null : JSON.stringify(next);
  useEffect(() => { if (next) onChange(next); }, [nextKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const kept = keepsSavedDelivery(state);
  const atSavedDistrict = saved !== null && saved.tab !== "store" && saved.fields.districtCode === fields.districtCode;
  const rates = [...quotation?.rates ?? []].sort((a, b) => Number(a.method === "agency") - Number(b.method === "agency"));
  const savedRate = atSavedDistrict ? rates.find(rate => rate.method === saved.tab && isSavedOption(state, rate.optionId, courierOf(rate))) : undefined;
  const savedChosen = tab !== "store" && isSavedOption(state, fields.optionId, fields.courierId ?? null);
  const offers = quotation?.freeDeliveries;
  const covered = (price: Money | null, atDestination: boolean, zoneId: string | null) => freeDelivery !== undefined && price !== null && freeDeliveryFor({ offers: offers ?? [], kept: freeDelivery.kept,
    products: freeDelivery.products, zoneId, cost: price, payment: atDestination ? "at_destination" : "prepaid" }) !== null;
  // The saved option shows the price agreed in the order, unless another agency of it was chosen, which is priced today.
  const repriced = savedChosen && !kept;

  const pointText = (point: Readonly<{ name: string; address: string; instructions: string | null }>) => <>{point.name} · {point.address}{point.instructions && <> · {point.instructions}</>}</>;
  const agreedRow = (value: string, name: string, badge: string | undefined, transitDays: number | null, detail?: ReactNode): OptionRow => {
    const pricing = agreed && agreed.method !== "store" ? agreed.pricing : null;
    const price = pricing ? order!.deliveryCost : { amount: 0, currency: state.draft.currency };
    const terms = order?.discounts?.freeDelivery?.terms;
    return { value, name, badge, detail, price, atDestination: pricing?.deliveryPayment === "at_destination", extraFee: pricing?.extraFee ?? null,
      covered: pricing !== null && terms !== undefined && freeDelivery !== undefined && freeDelivery.products.amount >= terms.minimum.amount && (price?.amount ?? 0) > 0,
      transitDays, choose: () => onChange(chooseSaved(state, savedRate?.dispatch ?? quotation?.savedOption?.dispatch ?? null)) };
  };
  const rateRow = (rate: QuotedRate): OptionRow => {
    if (rate === savedRate && !repriced) return agreedRow(rate.optionId, rateLabel(rate, rates), undefined, order?.deliveryTransitDays ?? rate.dispatch?.transitDays ?? null);
    const atDestination = rate.deliveryPayment === "at_destination";
    return { value: rate.optionId, name: rateLabel(rate, rates), price: rate.price, atDestination, extraFee: rate.extraFee, covered: covered(rate.price, atDestination, rate.zoneId ?? null),
      transitDays: rate.dispatch?.transitDays ?? null, choose: () => onChange(chooseRate(state, rate, { freeDeliveries: offers })) };
  };
  const pickup = settings?.store.enabled ? settings.store.pickupPoint : null;
  // A saved delivery that is no longer offered comes first; while the options are unknown it is the saved one alone.
  // «Ya no se ofrece» is said once it is known: a quotation without it, or settings with the pickup off.
  const badge = (gone: boolean) => t(gone && !disabled ? "orderDelivery.notOffered" : "orderDelivery.current");
  // Its own value: today's option of the same id may be listed too, with another courier.
  const current: OptionRow[] = !agreed || !saved ? []
    : agreed.method === "store" ? pickup ? [] : [agreedRow("store", t("orderDelivery.pickup"), badge(settings !== null), null, pointText(agreed.pickupPoint))]
    : atSavedDistrict && !savedRate ? [agreedRow("saved", agreed.method === "agency" ? agreed.courier.name : t("orderDelivery.home"),
      badge(quotation !== undefined), order?.deliveryTransitDays ?? null)] : [];
  // A saved pickup keeps the point agreed, whatever the store's is now.
  const point = agreed?.method === "store" ? agreed.pickupPoint : pickup;
  const store: OptionRow[] = pickup && point ? [{ value: "store", name: t("orderDelivery.pickup"), detail: pointText(point),
    price: { amount: 0, currency: state.draft.currency }, atDestination: false, extraFee: null, covered: false, transitDays: null, choose: () => onChange(chooseStore(state)) }] : [];
  const rows = [...current, ...rates.map(rateRow), ...store];

  const chosenValue = tab === "store" ? "store" : savedChosen && !savedRate && current.length > 0 ? "saved" : fields.optionId;
  const rate = rates.find(item => item.optionId === fields.optionId && courierOf(item) === (fields.courierId ?? null));
  const quotedAgencies: readonly ListedAgency[] = rate?.method === "agency" ? rate.agencies : [];
  const savedAgency = agreed?.method === "agency" && tab === "agency" && savedChosen ? agreed.agency : null;
  const outside = savedAgency && !quotedAgencies.some(item => item.id === savedAgency.id) ? savedAgency : null;
  const agencies = tab !== "agency" ? [] : outside ? [outside, ...quotedAgencies] : quotedAgencies;
  const places = district ? peruDeliveryDistrict(district.code as PeruDistrictCode) : null;

  const offered = delivery.offered ?? null;
  const savedDay = (order?.scheduledDispatchDate ?? null) as DispatchDate | null;
  const hidden = state.base === null && state.draft.deliverImmediately;
  const days = (offered?.days ?? []) as unknown as readonly DispatchDate[];
  const text = (name: "address" | "instructions", label: string, required: boolean) => <Field data-invalid={invalid.has(name)}>
    <FieldLabel htmlFor={`${idPrefix}-${name}`}>{label}</FieldLabel>
    <Input id={`${idPrefix}-${name}`} value={fields[name]} required={required} aria-invalid={invalid.has(name)} onChange={event => onChange({ ...delivery, fields: { ...fields, [name]: event.target.value } })} />
    {name === "address" && invalid.has("address") && <FieldError>{t("orderDelivery.missingAddress")}</FieldError>}
  </Field>;

  return <FieldSet disabled={disabled || !ready} className="flex min-w-0 flex-col gap-4">
    <Field data-invalid={invalid.has("districtCode")}><div id={`${idPrefix}-districtCode`} tabIndex={-1} className="min-w-0 outline-none">
      <PeruDistrictSelect value={district?.code ?? null} disabled={disabled} invalid={invalid.has("districtCode")} onChange={code => onChange(chooseDistrict(state, code))} /></div></Field>
    {quotes && !quotation && !isError && <Alert><AlertDescription>{t("orderDelivery.quoting")}</AlertDescription></Alert>}
    {quotes && isError && <Alert variant="destructive"><AlertDescription>{t("orderDelivery.quoteError")}</AlertDescription>
      <Button type="button" variant="outline" onClick={() => void refetch()}>{t("orderDelivery.retryRates")}</Button></Alert>}
    {(rows.length > 0 || invalid.has("rateId")) && <OptionList idPrefix={idPrefix} rows={rows} value={chosenValue} disabled={disabled} error={invalid.has("rateId") ? t("orderDelivery.chooseRate") : undefined} />}
    {quotation && rates.length === 0 && <Alert><AlertDescription>{places ? t("orderDelivery.noRates", { district: titleCase(places.district) }) : t("orderDelivery.noRatesHere")}</AlertDescription></Alert>}
    {agencies.length > 0 && places && <div id={`${idPrefix}-agencyId`} tabIndex={-1} className="min-w-0 outline-none" onKeyDown={preventSubmit}>
      <AgencyList key={`${fields.districtCode}-${fields.optionId}-${fields.courierId}`} id={`${idPrefix}-agencies`} agencies={agencies} value={fields.agencyId} disabled={disabled}
        level={rate?.method === "agency" ? rate.level : undefined} buyerDistrict={{ district: titleCase(places.district), province: titleCase(places.province), department: titleCase(places.department) }}
        detail={savedAgency ? agency => agency.id === savedAgency.id ? t("orderDelivery.currentAgency") : null : undefined}
        error={invalid.has("agencyId") ? t("orderDelivery.chooseAgency") : undefined}
        onChange={agencyId => onChange(chooseAgency(state, agencyId, rate, { freeDeliveries: offers }))} /></div>}
    {tab === "home" && <>{text("address", t("orderDelivery.address"), true)}{text("instructions", t("orderDelivery.instructions"), false)}</>}
    {!hidden && (days.length > 0 || savedDay !== null) && <DispatchDayField id={`${idPrefix}-day`} days={days} savedDay={savedDay} transitDays={draftTransitDays(state) as TransitDays | null}
      value={delivery.day} allowNone disabled={disabled} onChange={day => onChange({ ...delivery, day, pickedDay: day })} />}
    <DispatchNoticeText state={state} />
  </FieldSet>;
}
