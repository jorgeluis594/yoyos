import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useRef, useState } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Input } from "@core/app/components/ui/input";
import { Button } from "@core/app/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Field, FieldDescription, FieldLabel, controlClass } from "@core/app/components/ui/field";
import { LocationFields } from "@core/app/components/district-selector";
import { chooseUpperLevel, enterLocationMethod, type LocationNotice, type LocationStep } from "@core/app/components/checkout-location";
import { formatCurrency } from "@core/app/format-currency";
import { deliveryAmountText, isDeliveryGiven } from "@core/app/delivery-amount";
import { FreeDeliveryPrice } from "@core/app/components/free-delivery-price";
import { useClientReady } from "@core/app/use-client-ready";
import { CheckoutAgencyDestination } from "@core/app/components/checkout-agency-destination";
import { agencyChoices, chosenAgency } from "@core/src/features/delivery-settings/domain/agency-choices";
import { DispatchDayField, formatDispatchDay } from "@core/app/components/dispatch-day-field";
import type { DispatchDate } from "@shared/dispatch-date";
import { titleCase, type Area, type Locations } from "@shared/locations";
import { usePlaces } from "@core/app/components/places";
import { subtract, type Money } from "@shared/money";
import type { Result } from "@shared/result";
import { checkoutDeliveryChangeSchema, type CheckoutDeliveryOptions, type ConfirmCheckoutDeliveryRequest, type PublicCheckoutResponse } from "@shared/contracts/order-checkout";
import type { BuyerQuotationResponse } from "@shared/contracts/quotations";
import { rateLabel } from "@core/app/rate-label";
import { requestBuyerDeliveryQuotation, type QuotationRequestError } from "@core/src/features/delivery-settings/infrastructure/quotation-api";

const draftSchema = z.object({ mode: z.enum(["", "keep", "home", "agency", "store"]), location: z.custom<Area | null>(), districtSource: z.enum(["picked", "automatic"]), optionId: z.string(), agencyId: z.string(), day: z.string(), dayChoice: z.string(),
  address: z.string(), instructions: z.string(), document: z.string(),
  documentType: z.enum(["national_id", "passport", "foreign_id"]) });
type Draft = z.infer<typeof draftSchema>;
type DeliveryPayment = "prepaid" | "at_destination";
/** The delivery the buyer is choosing: its price, the order total core computed for it and who pays the courier. The total is never summed in the browser. */
type ExtraFee = BuyerQuotationResponse["rates"][number]["extraFee"];
/** The extra fee of the delivery being chosen travels with its price: the summary shows it in its own row, the total already includes it. */
export type CheckoutDeliveryDraft = Readonly<{ delivery: ConfirmCheckoutDeliveryRequest["delivery"]; price: Money | null; orderTotal: Money; deliveryPayment: DeliveryPayment | null; extraFee: ExtraFee;
  /** What core charges for the delivery when it says so: 0 with a price above 0 is a free delivery. */
  deliveryCharge?: Money;
  /** What the order saves with this delivery, as core says it. */
  savings?: Money;
  /** The delivery dispatches on fixed days and none is chosen: it cannot be confirmed yet. */
  dayMissing?: boolean }>;

type Dispatch = NonNullable<PublicCheckoutResponse["dispatch"]>;
export const dispatchText = (dispatch: Dispatch, language: string) => ({
  day: formatDispatchDay(dispatch.day as DispatchDate, language), arrival: formatDispatchDay(dispatch.arrival as DispatchDate, language) });

/** «Despacho: jue 31 dic · llega aprox. sáb 2 ene», for the delivery the buyer keeps. Core sends it only when there is an arrival date. */
function DispatchSummary({ dispatch }: Readonly<{ dispatch: PublicCheckoutResponse["dispatch"] }>) {
  const { t, i18n } = useTranslation();
  return dispatch ? <p>{t("checkoutDelivery.dispatch")}: {t("checkoutDelivery.dispatchSummary", dispatchText(dispatch, i18n.language))}</p> : null;
}

/** The first method on the page, and the form's location and notice for it; the saved delivery, else the customer's last one, is the starting point. */
function initialLocation(locations: Locations | null, options: CheckoutDeliveryOptions, saved: PublicCheckoutResponse["delivery"], last: PublicCheckoutResponse["lastDelivery"]) {
  const lastMode = last && options[last.method].offered ? last.method : null;
  const mode: Draft["mode"] = saved ? "keep" : lastMode ?? (options.home.offered ? "home" : options.agency.offered ? "agency" : options.store.enabled ? "store" : "");
  const savedCode = saved && "destination" in saved && "districtCode" in saved.destination ? saved.destination.districtCode : last?.districtCode ?? null;
  const district = savedCode ? locations?.getDistrict(savedCode) : null;
  const start: Area | null = district ? { kind: "district", code: district.code } : null;
  const places = mode === "home" && options.home.offered ? options.home.places : mode === "agency" && options.agency.offered ? options.agency.places : null;
  const step: LocationStep = places && locations ? enterLocationMethod(locations, places, start) : { location: start, notice: { kind: "none" } };
  return { mode, location: step.location, notice: step.notice };
}

export function CheckoutDeliveryFields({ orderId, checkout, options, recipient, onChange, recoveryVersion = 0, dayRefused = false, dayAsked = false, disabled = false }: Readonly<{
  orderId: string; checkout: PublicCheckoutResponse; options: CheckoutDeliveryOptions;
  /** Who receives the order: the buyer, or whoever «Otra persona recibe el pedido» names. */
  recipient: Readonly<{ name: string; phone: string }>;
  onChange: (draft: CheckoutDeliveryDraft | null) => void; recoveryVersion?: number | object; disabled?: boolean;
  /** The confirmation just refused the day: none is selected for the buyer until they choose. */
  dayRefused?: boolean;
  /** The buyer tried to confirm without a day. */
  dayAsked?: boolean;
}>) {
  const { t, i18n } = useTranslation();
  const ready = useClientReady();
  // The places of the store that owns the order; without them no method that asks for one is offered.
  const locations = usePlaces();
  const saved = checkout.delivery;
  const homeEnabled = options.home.offered;
  const agencyEnabled = options.agency.offered;
  const districtRef = useRef<HTMLDivElement>(null);
  // Computed once: the server render already shows the preselected levels, and `defaultValues` would otherwise be evaluated on every render.
  const [initial] = useState(() => initialLocation(locations, options, saved, checkout.lastDelivery));
  const last = saved ? undefined : checkout.lastDelivery;
  const lastDocument = last?.recipientDocument ?? null;
  const [notice, setNotice] = useState<LocationNotice>(initial.notice);
  const [inFlight, setInFlight] = useState(false);
  const form = useForm<Draft>({ resolver: zodResolver(draftSchema), defaultValues: {
    mode: initial.mode, location: initial.location, districtSource: "automatic",
    optionId: "", agencyId: last?.method === "agency" ? last.agencyId : "", day: "", dayChoice: "",
    address: saved?.method === "home" ? saved.destination.address : last?.method === "home" ? last.address : "", instructions: saved?.method === "home" ? saved.destination.instructions ?? "" : "",
    documentType: saved?.recipient.identity.kind === "document" ? saved.recipient.identity.documentType : lastDocument?.documentType ?? "national_id",
    document: saved?.recipient.identity.kind === "document" ? saved.recipient.identity.document : lastDocument?.document ?? "",
  } });
  const draft = useWatch({ control: form.control });
  const [revision, setRevision] = useState(0);
  const [received, setReceived] = useState<Readonly<{ districtCode: string; revision: number; recoveryVersion: number | object; result: Result<BuyerQuotationResponse, QuotationRequestError> }> | null>(null);
  const districtCode = draft.location?.kind === "district" ? draft.location.code : null;
  const districtSource = draft.districtSource ?? "automatic";
  const current = received && received.districtCode === districtCode && received.revision === revision && received.recoveryVersion === recoveryVersion ? received.result : null;
  const rates = useMemo(() => current?.success ? current.data.rates : [], [current]);
  const known = districtCode ? locations?.getDistrict(districtCode) : null;
  const place = known ? locations?.deliveryDistrict(known.code) : null;
  const buyerDistrict = place ? locations!.districtPlaceNames(place) : null;
  const homeRates = useMemo(() => rates.filter(item => item.method === "home"), [rates]);
  // The buyer chooses an option, not a quotation's rate: each quotation creates new rate ids, so the re-quotation after a recovery finds the choice again.
  const chosen = draft.mode === "home" && homeEnabled ? homeRates.filter(item => item.optionId === draft.optionId) : [];
  const rate = chosen.length === 1 ? chosen[0] : undefined;
  const choices = useMemo(() => draft.mode === "agency" && districtCode ? agencyChoices(rates) : { level: "none" as const }, [draft.mode, districtCode, rates]);
  const choice = draft.mode === "agency" && agencyEnabled ? chosenAgency(choices, draft.agencyId ?? "") : null;
  // The days are those of the option that gives the price. The first one is selected once per choice (a home option or an agency): a later
  // quotation of the same choice keeps the day or leaves none, and never picks another for the buyer.
  const offered = (draft.mode === "agency" ? choice?.dispatch : draft.mode === "home" ? rate?.dispatch : null) ?? null;
  const choiceId = rate?.optionId ?? choice?.agency.id ?? "";
  const settled = choiceId !== "" && draft.dayChoice === choiceId;
  const day = offered?.days.find(candidate => candidate === draft.day) ?? (settled ? null : offered?.days[0]) ?? null;
  useEffect(() => {
    if (!choiceId || settled) return;
    form.setValue("day", day ?? "");
    form.setValue("dayChoice", choiceId);
  }, [choiceId, settled, day, form]);
  const quoting = (draft.mode === "home" && homeEnabled) || (draft.mode === "agency" && agencyEnabled);
  // What the page last asked for, so a retry repeats its trigger and a recovery re-quotation (which the buyer did not start) is automatic.
  const lastRequest = useRef<Readonly<{ key: string; trigger: "picked" | "automatic"; recoveryVersion: number | object }> | null>(null);
  useEffect(() => {
    if (!ready || !quoting || !districtCode || !locations) { lastRequest.current = null; return; }
    const key = `${draft.mode}:${districtCode}`;
    const last = lastRequest.current;
    const trigger = last && last.recoveryVersion !== recoveryVersion ? "automatic" : last?.key === key ? last.trigger : districtSource;
    lastRequest.current = { key, trigger, recoveryVersion };
    const controller = new AbortController();
    // The loading text comes from this state, so it always lands in an update after the notice's (the design's «Announcements»).
    const request = async () => {
      setInFlight(true);
      const result = await requestBuyerDeliveryQuotation({ orderId, districtCode, trigger }, locations, controller.signal);
      if (controller.signal.aborted) return;
      setReceived({ districtCode, revision, recoveryVersion, result });
      setInFlight(false);
    };
    void request();
    return () => { controller.abort(); setInFlight(false); };
  }, [ready, quoting, draft.mode, districtCode, districtSource, orderId, revision, recoveryVersion, locations]);
  // A refused day is dropped, even when the store offers it again: the buyer chooses among the current ones.
  useEffect(() => { if (dayRefused) form.setValue("day", ""); }, [dayRefused, recoveryVersion, form]);
  const savedPayment = saved && saved.method !== "store" ? saved.pricing.deliveryPayment : null;
  const savedExtraFee = saved && saved.method !== "store" ? saved.pricing.extraFee : null;
  const prepared = useMemo<CheckoutDeliveryDraft | null>(() => {
    if (draft.mode === "keep") return saved ? { delivery: { kind: "keep" }, price: checkout.deliveryCost, orderTotal: checkout.total, deliveryPayment: savedPayment, extraFee: savedExtraFee,
      ...checkout.deliveryCharge ? { deliveryCharge: checkout.deliveryCharge } : {}, savings: checkout.savings?.withDelivery } : null;
    const identity = draft.mode === "agency" || draft.document?.trim()
      ? { kind: "document", documentType: draft.documentType, document: draft.document }
      : { kind: "absent" };
    const recipientData = { name: recipient.name, phone: recipient.phone, identity };
    // Store pickup charges only the products, after the order discount.
    const products = checkout.discountAmount ? subtract(checkout.discountAmount)(checkout.itemsTotal) : null;
    const pickupTotal = products ? products.success ? products.data : null : checkout.itemsTotal;
    const priced = draft.mode === "store" ? options.store.enabled && pickupTotal ? { price: { amount: 0, currency: checkout.total.currency }, orderTotal: pickupTotal, deliveryPayment: null, extraFee: null, deliveryCharge: undefined, savings: checkout.savings?.beforeDelivery } : null
      : draft.mode === "agency" ? choice : rate;
    const price: Money | null | undefined = priced?.price;
    const selection = draft.mode === "store" ? { method: "store", recipient: recipientData } : draft.mode === "home"
      ? { method: "home", rateId: rate?.id, recipient: recipientData, destination: { districtCode, address: draft.address, instructions: draft.instructions?.trim() || null } }
      : { method: "agency", rateId: choice?.rateId, recipient: recipientData, districtCode, agencyId: choice?.agency.id };
    const parsed = checkoutDeliveryChangeSchema.safeParse({ kind: "replace", selection, expectedPrice: price, ...day ? { dispatchDay: day } : {} });
    return priced && parsed.success ? { delivery: parsed.data, price: priced.price, orderTotal: priced.orderTotal, deliveryPayment: priced.deliveryPayment, extraFee: priced.extraFee,
      ...priced.deliveryCharge ? { deliveryCharge: priced.deliveryCharge } : {}, savings: priced.savings, ...offered && !day ? { dayMissing: true } : {} } : null;
  }, [draft.mode, recipient.name, recipient.phone, draft.documentType, draft.document, districtCode, draft.address, draft.instructions,
    rate, choice, offered, day, saved, savedPayment, savedExtraFee, checkout.deliveryCost, checkout.deliveryCharge, checkout.savings, checkout.total, checkout.itemsTotal, checkout.discountAmount, options.store.enabled]);
  useEffect(() => onChange(prepared), [prepared, onChange]);
  // A fee paid at destination is never «Gratis»: the cost is shown and named.
  const amount = (price: Money | null, deliveryPayment: DeliveryPayment | null = null) => price !== null && deliveryPayment === "at_destination"
    ? `${formatCurrency(price.amount, price.currency, i18n.language)} · ${t("paidAtDestination.label")}`
    : deliveryAmountText(price, deliveryPayment, t, i18n.language, "checkoutDelivery.free");
  // The price of a home rate, the same in the list and in the closed control.
  const ratePrice = (item: (typeof homeRates)[number]) => item.price && isDeliveryGiven(item.price, item.deliveryCharge, item.deliveryPayment)
    ? <FreeDeliveryPrice cost={item.price} /> : amount(item.price, item.deliveryPayment);
  const transit = (item: (typeof homeRates)[number]) => item.dispatch ? ` · ${t("checkoutDelivery.transit", { count: item.dispatch.transitDays })}` : "";
  const dayField = offered && <DispatchDayField id="delivery-day" days={offered.days as unknown as readonly DispatchDate[]} transitDays={offered.transitDays} value={day as DispatchDate | null}
    onChange={next => form.setValue("day", next ?? "")} disabled={disabled} error={dayAsked && !day ? t("checkoutDelivery.dayMissing") : undefined} />;
  const placesOf = (mode: Draft["mode"]) => mode === "home" && options.home.offered ? options.home.places : mode === "agency" && options.agency.offered ? options.agency.places : undefined;
  const places = placesOf(draft.mode ?? "");
  const applyStep = (step: Readonly<{ location: Area | null; notice: LocationNotice }>) => {
    form.setValue("location", step.location); form.setValue("districtSource", "automatic"); setNotice(step.notice);
  };
  // One handler writes mode, location and notice together, so the quotation never sees the new method with the old district.
  const changeMode = (mode: Draft["mode"]) => {
    const entered = placesOf(mode);
    if (entered && locations) applyStep(enterLocationMethod(locations, entered, form.getValues("location"))); else setNotice({ kind: "none" });
    form.setValue("mode", mode); form.setValue("optionId", ""); form.setValue("agencyId", ""); form.setValue("day", ""); form.setValue("dayChoice", ""); setReceived(null);
  };
  const changeLocation = (next: Area | null, level: "department" | "province" | "district") => {
    if (places && next && locations?.isNewUpperPlace(form.getValues("location"), next, level)) applyStep(chooseUpperLevel(locations, places, next));
    else { form.setValue("location", next); form.setValue("districtSource", level === "district" && next?.kind === "district" ? "picked" : "automatic"); setNotice({ kind: "none" }); }
    form.setValue("optionId", ""); form.setValue("agencyId", ""); form.setValue("dayChoice", "");
  };
  const noticeDistrict = notice.kind === "cleared" ? locations?.getDistrict(notice.place.code) : null;
  const noticeParams = { method: draft.mode === "agency" ? t("checkoutDelivery.method.agency") : t("checkoutDelivery.method.home"), district: noticeDistrict ? titleCase(noticeDistrict.name) : "" };
  const noticeText = !ready || notice.kind === "none" ? null : notice.kind === "preselected" ? t("checkoutDelivery.notice.preselected")
    : t(notice.filled === "none" ? "checkoutDelivery.notice.clearedNone" : notice.filled === "partial" ? "checkoutDelivery.notice.clearedPartial" : "checkoutDelivery.notice.clearedComplete", noticeParams);
  const locationTexts = { groupHint: t("checkoutDelivery.locationHint"), noResults: { department: t("checkoutDelivery.noResults.department"), province: t("checkoutDelivery.noResults.province"), district: t("checkoutDelivery.noResults.district") } };
  const changeDistrict = () => (districtRef.current?.querySelector<HTMLInputElement>('input[id$="-district"]:not(:disabled)') ?? districtRef.current?.querySelector<HTMLInputElement>('input[id$="-department"]'))?.focus();
  const input = (name: "address" | "instructions" | "document", label: string, required = false, describedBy?: string) => <Controller key={name} name={name} control={form.control} render={({ field }) =>
    <Field data-store-part="field"><FieldLabel htmlFor={`delivery-${name}`}>{label}</FieldLabel><Input {...field} name={undefined} id={`delivery-${name}`} required={required} type="text" aria-describedby={describedBy} /></Field>} />;
  return <fieldset disabled={disabled || !ready} className="flex min-w-0 flex-col gap-4">
    <legend data-store-part="section-title" className="mb-4 text-lg font-semibold">{t("checkoutDelivery.title")}</legend>
    {!saved && !homeEnabled && !agencyEnabled && !options.store.enabled ? <p role="status" className="rounded-[var(--radius-control)] bg-muted p-4 text-sm text-muted-foreground">{t("checkoutDelivery.noModes")}</p>
      : <Controller name="mode" control={form.control} render={({ field }) => <div role="radiogroup" aria-labelledby="delivery-mode-label" className="flex flex-col gap-2">
        <span id="delivery-mode-label" data-slot="label" className="text-sm font-medium">{t("checkoutDelivery.mode")}</span>
        <div data-store-part="option-group" className="flex flex-col divide-y overflow-hidden rounded-[var(--radius-control)] border border-input">
          {([saved && ["keep", t("checkoutDelivery.keep")], homeEnabled && ["home", t("checkoutDelivery.method.home")], agencyEnabled && ["agency", t("checkoutDelivery.method.agency")], options.store.enabled && ["store", t("checkoutDelivery.storeFree")]]
            .filter((option): option is [Draft["mode"], string] => Boolean(option))).map(([value, label]) =>
            <label key={value} data-store-part="option" className="flex min-h-12 cursor-pointer items-center gap-3 px-4 py-3 transition-colors has-[:checked]:bg-accent has-[:checked]:text-accent-foreground has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-ring">
              <input type="radio" data-slot="radio-group-item" name={field.name} value={value} checked={field.value === value} onBlur={field.onBlur} className="size-4 accent-[var(--accent-strong,var(--primary))]" onChange={() => changeMode(value)} /><span className="font-medium">{label}</span>
            </label>)}
        </div>
      </div>} />}
    {/* Always mounted and empty in the server HTML: a live region is announced reliably only when its text arrives after it. Margins cancel the fieldset gap while empty. */}
    <div role="status" aria-live="polite" className="-mb-4 min-w-0">
      {noticeText && <p className={`mb-4 text-sm text-muted-foreground ${notice.kind === "cleared" ? "rounded-[var(--radius-control)] bg-muted p-4" : ""}`}>{noticeText}</p>}
    </div>
    {draft.mode === "keep" && saved && <div className="space-y-1 rounded-[var(--radius-control)] bg-muted p-4 text-sm"><p className="font-medium">{t(`checkoutDelivery.method.${saved.method}`)} · {checkout.deliveryCost && isDeliveryGiven(checkout.deliveryCost, checkout.deliveryCharge, savedPayment) ? <FreeDeliveryPrice cost={checkout.deliveryCost} /> : amount(checkout.deliveryCost, savedPayment)}</p>
      <p>{saved.method === "home" ? `${saved.destination.address}, ${saved.destination.district}` : saved.method === "store" ? saved.pickupPoint.address : `${saved.courier.name} · ${saved.agency.name} · ${saved.agency.address}`}</p><DispatchSummary dispatch={checkout.dispatch} /><p>{t("checkoutDelivery.receives", { name: recipient.name, phone: recipient.phone })}</p><p className="text-muted-foreground">{t(checkout.deliveryCost === null ? "checkoutDelivery.keptUnpriced" : "checkoutDelivery.kept")}</p></div>}
    {draft.mode === "store" && options.store.enabled && <div className="space-y-1 rounded-[var(--radius-control)] bg-muted p-4 text-sm"><p className="font-medium">{options.store.pickupPoint.name} · {t("checkoutDelivery.free")}</p><p>{options.store.pickupPoint.address}</p>{options.store.pickupPoint.instructions && <p>{options.store.pickupPoint.instructions}</p>}</div>}
    {quoting && <div ref={districtRef}><LocationFields themed value={(draft.location ?? null) as Area | null} places={places} texts={locationTexts} disabled={disabled} onChange={changeLocation} /></div>}
    <div role="status" aria-live="polite" className="-mb-4 min-w-0">{inFlight && <p className="mb-4 text-sm text-muted-foreground">{t("checkoutDelivery.loading")}</p>}</div>
    {quoting && <>
      {current && !current.success && <div className="flex flex-col items-start gap-2"><p role="alert" className="text-sm text-[var(--error)]">{t("checkoutDelivery.ratesError")}</p><Button type="button" variant="outline" onClick={() => setRevision(value => value + 1)}>{t("checkoutDelivery.retry")}</Button></div>}
      {draft.mode === "home" && current?.success && homeRates.length === 0 && <p role="status" className="rounded-[var(--radius-control)] bg-muted p-4 text-sm text-muted-foreground">{t(options.store.enabled ? "checkoutDelivery.noRatesOrStore" : "checkoutDelivery.noRates")}</p>}
      {draft.mode === "home" && homeRates.length > 0 && <Controller name="optionId" control={form.control} render={({ field }) => <div data-store-part="field-group" className="flex flex-col gap-4"><Field data-store-part="field"><FieldLabel htmlFor="delivery-rate">{t("checkoutDelivery.rate")}</FieldLabel>
        <Select value={rate?.id ?? null} disabled={disabled} onValueChange={(value) => field.onChange(homeRates.find(item => item.id === value)?.optionId ?? "")}>
          {/* Without a chosen rate the value has no children, so the placeholder shows. */}
          <SelectTrigger id="delivery-rate" onBlur={field.onBlur}><SelectValue className="flex overflow-hidden" placeholder={t("checkoutDelivery.selectRate")}>{rate
            ? <><span className="truncate">{rateLabel(rate, homeRates)}</span><span className="shrink-0 whitespace-pre"> · {ratePrice(rate)}</span></> : undefined}</SelectValue></SelectTrigger>
          <SelectContent>{homeRates.map(item => <SelectItem key={item.id} value={item.id}><span>{rateLabel(item, homeRates)} · {ratePrice(item)}{transit(item)}</span></SelectItem>)}</SelectContent>
        </Select>{rate?.dispatch && <FieldDescription>{t("checkoutDelivery.transit", { count: rate.dispatch.transitDays })}</FieldDescription>}</Field></div>} />}
      {draft.mode === "agency" && current?.success && buyerDistrict && <CheckoutAgencyDestination key={districtCode} choices={choices} buyerDistrict={buyerDistrict} value={draft.agencyId ?? ""} homeOffered={homeEnabled} disabled={disabled}
        onChange={agencyId => form.setValue("agencyId", agencyId)} onChangeDistrict={changeDistrict} onSwitchToHome={() => changeMode("home")} />}
    </>}
    {draft.mode && draft.mode !== "keep" && <div data-store-part="field-group" className="flex flex-col gap-4">
      {rate && <>{input("address", t("checkoutDelivery.address"), true)}{input("instructions", t("checkoutDelivery.instructions"))}</>}
      {dayField}
      {draft.mode === "agency" && <><Controller name="documentType" control={form.control} render={({ field }) => <Field data-store-part="field"><FieldLabel htmlFor="delivery-document-type">{t("checkoutRecipient.documentType")}</FieldLabel><select id="delivery-document-type" data-slot="select" className={controlClass} value={field.value} onChange={field.onChange} onBlur={field.onBlur}><option value="national_id">{t("checkoutDelivery.documentTypes.national_id")}</option><option value="passport">{t("checkoutDelivery.documentTypes.passport")}</option><option value="foreign_id">{t("checkoutDelivery.documentTypes.foreign_id")}</option></select></Field>} />{input("document", t("checkoutRecipient.document"), true, "delivery-document-hint")}<p id="delivery-document-hint" className="-mt-2 text-sm text-muted-foreground">{t("checkoutRecipient.documentHint")}</p></>}
    </div>}
  </fieldset>;
}
