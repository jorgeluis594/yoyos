import type { OrderExtraFee } from "@core/src/features/orders/presentation/order-view-state";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { quotationResponseSchema } from "@shared/contracts/quotations";
import { orderDiscountsHeader } from "@shared/contracts/order-discounts";
import { jsonBody, requestJson } from "@core/app/lib/request";
import { freeDeliveryFor, type FreeDeliveryTerms } from "@shared/discounts";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import type { Money } from "@shared/money";
import { getPeruDistrict } from "@shared/peru-geography";
import { PeruDistrictSelect } from "@core/app/components/peru-district-select";
import { agencyLabel, rateLabel } from "@core/app/rate-label";
import { useClientReady } from "@core/app/use-client-ready";
import { formatCurrency } from "@core/app/format-currency";
import { deliveryAmountText } from "@core/app/delivery-amount";
import { Button } from "@core/app/components/ui/button";
import { Input } from "@core/app/components/ui/input";
import { Field, FieldLabel, FieldSet } from "@core/app/components/ui/field";
import { Alert, AlertDescription } from "@core/app/components/ui/alert";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";

/** `POST /api/quotations` for the seller: the rates with their price and zone, and the active free deliveries, of the district asked and no other. */
const sellerQuotationSchema = (districtCode: string | null) => quotationResponseSchema.refine(({ destination, rates }) => destination.districtCode === districtCode
  && rates.every(rate => rate.price === null || rate.price.currency === "PEN") && new Set(rates.map(rate => rate.id)).size === rates.length);

export type QuotedPlace = Readonly<{ districtCode: string | null; rateId: string; agencyId: string; ratePrice?: Money | null; rateAtDestination?: boolean; rateExtraFee?: OrderExtraFee | null;
  rateZoneId?: string; freeDeliveries?: readonly FreeDeliveryTerms[]; address: string; instructions: string }>;

/**
 * The place half of a delivery, controlled by the order view: district, quoted rate, agency and, for a home delivery, the address.
 * It quotes again whenever the district changes and reports the chosen rate's price with the rate, so the view can send it as the expected price.
 */
export function QuotedPlaceFields({ method, place, settings, disabled, invalid, idPrefix, onChange, quoting = true, requote = 0, freeDelivery }: Readonly<{
  method: "home" | "agency" | "store"; place: QuotedPlace; settings: DeliverySettingsResponse; disabled: boolean; invalid: ReadonlySet<string>; idPrefix: string;
  onChange: (place: QuotedPlace) => void;
  /** False while the place is the saved one: nothing is quoted and no rate is offered until the seller changes the district. */
  quoting?: boolean;
  /** Grows when a save was refused for a stale rate: the place quotes again even though the district did not change. */
  requote?: number;
  /** The products after discounts and the free delivery the saved order holds: an option they cover reads struck through and «Gratis». */
  freeDelivery?: Readonly<{ products: Money; kept: FreeDeliveryTerms | null }>;
}>) {
  const { t, i18n } = useTranslation();
  const ready = useClientReady();
  const quotes = quoting && method !== "store" && place.districtCode !== null && !disabled;
  // A query although it posts: the last district wins. It is asked once per place, never again by itself, and a failed one waits for **Reintentar**.
  const { data, isError, refetch } = useQuery({
    queryKey: ["orders", "quotation", method, place.districtCode, requote, settings.version],
    queryFn: ({ signal }) => requestJson("/api/quotations", sellerQuotationSchema(place.districtCode),
      { ...jsonBody("POST", { destination: { country: "PE", districtCode: place.districtCode } }, { [orderDiscountsHeader]: "1" }), signal }),
    enabled: query => quotes && query.state.status !== "error",
    staleTime: Infinity,
  });
  // A saved place is not quoted: what was asked for another one does not apply to it.
  const quotation = quoting ? data : undefined;
  const failed = quoting && isError;
  const rates = quotation?.rates.filter(rate => rate.method === method) ?? [];
  const agencies = rates.find(rate => rate.id === place.rateId)?.method === "agency" ? (rates.find(rate => rate.id === place.rateId) as Extract<typeof rates[number], { method: "agency" }>).agencies : [];
  // A new quotation carries new rate ids: a rate chosen from an older one is no longer valid, so it is cleared instead of sent stale.
  const staleRate = quotation !== undefined && place.rateId !== "" && !rates.some(item => item.id === place.rateId);
  useEffect(() => { if (staleRate) onChange({ ...place, rateId: "", agencyId: "", ratePrice: undefined }); }, [staleRate, place, onChange]);
  // The only rate offered for the method is the one to take: the seller is not asked to click a choice of one.
  const onlyRate = rates.length === 1 ? rates[0] : null;
  const offers = quotation?.freeDeliveries;
  useEffect(() => {
    if (!onlyRate || place.rateId !== "") return;
    onChange({ ...place, rateId: onlyRate.id, ratePrice: onlyRate.price, rateAtDestination: onlyRate.deliveryPayment === "at_destination", rateExtraFee: onlyRate.extraFee, rateZoneId: onlyRate.zoneId, freeDeliveries: offers,
      agencyId: onlyRate.method === "agency" && onlyRate.agencies.length === 1 ? onlyRate.agencies[0].id : "" });
  }, [onlyRate, place, onChange, offers]);
  const text = (name: "address" | "instructions", label: string, required: boolean) => <Field data-invalid={invalid.has(name)}>
    <FieldLabel htmlFor={`${idPrefix}-${name}`}>{label}</FieldLabel>
    <Input id={`${idPrefix}-${name}`} value={place[name]} required={required} aria-invalid={invalid.has(name)} onChange={event => onChange({ ...place, [name]: event.target.value })} /></Field>;
  const covered = (item: typeof rates[number]) => freeDelivery !== undefined && item.price !== null && freeDeliveryFor({ offers: offers ?? [], kept: freeDelivery.kept,
    products: freeDelivery.products, zoneId: item.zoneId ?? null, cost: item.price, payment: item.deliveryPayment }) !== null;
  const rateItems = rates.map(item => ({ value: item.id, label: `${rateLabel(item, rates)} · ${item.price !== null && item.deliveryPayment === "at_destination" ? `${formatCurrency(item.price.amount, item.price.currency, i18n.language)} · ${t("paidAtDestination.label")}` : deliveryAmountText(item.price, item.deliveryPayment, t, i18n.language, "deliveryZones.free")}` }));
  // A covered option strikes its price through; the others read as their plain label.
  const rateContent = (item: typeof rates[number], label: string) => covered(item) && item.price
    ? <span>{rateLabel(item, rates)} · <FreeDeliveryPrice cost={item.price} /></span> : label;
  const chosenRate = rates.find(item => item.id === place.rateId);
  const agencyItems = agencies.map(item => ({ value: item.id, label: agencyLabel(item) }));
  const pickup = settings.store.pickupPoint;
  if (method === "store") return pickup ? <p>{pickup.name} · {pickup.address}{pickup.instructions && <> · {pickup.instructions}</>}</p> : null;
  return <FieldSet disabled={disabled || !ready} className="flex min-w-0 flex-col gap-4">
    <Field data-invalid={invalid.has("districtCode")}><div id={`${idPrefix}-districtCode`} tabIndex={-1} className="min-w-0 outline-none">
      <PeruDistrictSelect value={place.districtCode ? getPeruDistrict(place.districtCode)?.code ?? null : null} disabled={disabled} invalid={invalid.has("districtCode")}
        onChange={code => onChange({ ...place, districtCode: code, rateId: "", agencyId: "", ratePrice: undefined })} /></div></Field>
    {quotes && !quotation && !failed && <Alert><AlertDescription>{t("orderDelivery.quoting")}</AlertDescription></Alert>}
    {failed && <Alert variant="destructive"><AlertDescription>{t("orderDelivery.quoteError")}</AlertDescription>
      <Button type="button" variant="outline" onClick={() => void refetch()}>{t("orderDelivery.retryRates")}</Button></Alert>}
    {quotation && rates.length === 0 && <Alert><AlertDescription>{t("orderDelivery.noRates")}</AlertDescription></Alert>}
    {rates.length > 0 && <Field data-invalid={invalid.has("rateId")}><FieldLabel htmlFor={`${idPrefix}-rateId`}>{t("orderDelivery.rate")}</FieldLabel>
      <Select items={rateItems} value={rates.some(item => item.id === place.rateId) ? place.rateId : null} onValueChange={value => {
        const chosen = rates.find(item => item.id === value);
        onChange({ ...place, rateId: String(value ?? ""), ratePrice: chosen ? chosen.price : undefined, rateAtDestination: chosen?.deliveryPayment === "at_destination", rateExtraFee: chosen?.extraFee ?? null, rateZoneId: chosen?.zoneId, freeDeliveries: offers, agencyId: chosen?.method === "agency" && chosen.agencies.length === 1 ? chosen.agencies[0].id : "" });
      }}><SelectTrigger id={`${idPrefix}-rateId`} aria-invalid={invalid.has("rateId")}><SelectValue placeholder={t("orderDelivery.chooseRate")}>{chosenRate && covered(chosenRate) ? rateContent(chosenRate, "") : undefined}</SelectValue></SelectTrigger>
        <SelectContent>{rates.map((item, index) => <SelectItem key={item.id} value={item.id}>{rateContent(item, rateItems[index]!.label)}</SelectItem>)}</SelectContent></Select></Field>}
    {rates.length === 0 && quoting && invalid.has("rateId") && <Field data-invalid><FieldLabel htmlFor={`${idPrefix}-rateId`}>{t("orderDelivery.rate")}</FieldLabel>
      <div id={`${idPrefix}-rateId`} tabIndex={-1} className="text-sm text-muted-foreground outline-none">{t("orderDelivery.chooseRate")}</div></Field>}
    {agencies.length > 0 && <Field data-invalid={invalid.has("agencyId")}><FieldLabel htmlFor={`${idPrefix}-agencyId`}>{t("orderDelivery.agency")}</FieldLabel>
      <Select items={agencyItems} value={agencies.some(item => item.id === place.agencyId) ? place.agencyId : null} onValueChange={value => onChange({ ...place, agencyId: String(value ?? "") })}>
        <SelectTrigger id={`${idPrefix}-agencyId`} aria-invalid={invalid.has("agencyId")}><SelectValue placeholder={t("orderDelivery.chooseAgency")} /></SelectTrigger>
        <SelectContent>{agencyItems.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select></Field>}
    {method === "home" && <>{text("address", t("orderDelivery.address"), true)}{text("instructions", t("orderDelivery.instructions"), false)}</>}
  </FieldSet>;
}
