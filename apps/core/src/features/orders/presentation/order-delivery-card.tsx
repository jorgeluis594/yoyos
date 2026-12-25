import type { ReactNode } from "react";
import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { deliveryAmountText } from "@core/app/delivery-amount";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldError, FieldLabel, FieldSet } from "@core/app/components/ui/field";
import { Input } from "@core/app/components/ui/input";
import { PhoneField } from "@core/app/components/phone-field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@core/app/components/ui/select";
import { Button } from "@core/app/components/ui/button";
import { TextLink } from "@core/app/components/ui/text-link";
import { PaidAtDestinationMark } from "@core/app/components/paid-at-destination";
import { DispatchDayField } from "@core/app/components/dispatch-day-field";
import type { DispatchDate } from "@shared/dispatch-date";
import { DeliveryPlaceFields } from "@core/src/features/orders/presentation/rated-delivery-form";
import {
  customerFields, estimate, isPaidAtDestination, keepsSavedDelivery, leaveDeliveryUndefined, screenLocks, type DeliveryDraft, type DeliveryFields, type DocumentType, type InvalidField, type OrderViewState,
} from "@core/src/features/orders/presentation/order-view-state";

const idPrefix = "order-delivery";
const documentTypes = ["national_id", "passport", "foreign_id"] as const;

type Props = Readonly<{
  state: OrderViewState; settings: DeliverySettingsResponse | null; invalid: readonly InvalidField[]; settingsHref: string | null;
  onChange: (delivery: DeliveryDraft) => void; onDeliverImmediatelyChange: (checked: boolean) => void;
  /** A saved order's edit: **Listo** and **Cancelar** under the fields. */
  actions?: ReactNode;
}>;

type Money = OrderAggregateResponse["deliveryCost"];

function InternalCost({ amount, currency, atDestination }: Readonly<{ amount: number | null; currency: NonNullable<Money>["currency"]; atDestination: boolean }>) {
  const { t, i18n } = useTranslation();
  const price = amount === null ? null : { amount, currency };
  return <p className="flex flex-wrap items-center gap-x-2 text-sm">{t("orderView.delivery.internalCost")}: {deliveryAmountText(price, atDestination ? "at_destination" : "prepaid", t, i18n.language, "deliveryZones.free")}{atDestination && amount !== null && <PaidAtDestinationMark />}</p>;
}

export function OrderDeliveryCard({ state, settings, invalid, settingsHref, onChange, onDeliverImmediatelyChange, actions }: Props) {
  const { t } = useTranslation();
  const { draft, base, loaded } = state;
  const { delivery } = draft;
  const customer = customerFields(draft.customer);
  const { fields, tab } = delivery;
  const lock = screenLocks(state).delivery;
  const frozen = lock !== null;
  const isNew = base === null;
  const savedHasDelivery = base !== null && base.delivery.saved.tab !== "none";
  const savedMethod = savedHasDelivery ? base.delivery.saved.tab : null;
  const marks = invalid.filter(mark => mark.section === "delivery");
  const totals = estimate(state);
  const products = totals.success ? { amount: (Math.round(totals.data.subtotal.amount * 100) - Math.round((totals.data.discount?.amount ?? 0) * 100)) / 100, currency: totals.data.subtotal.currency } : null;
  const freeDelivery = products ? { products, kept: loaded?.order.discounts?.freeDelivery?.terms ?? null } : undefined;
  const marked = new Set(marks.filter(mark => mark.reason === "delivery_incomplete").map(mark => mark.field));
  const coverMark = marks.some(mark => mark.reason === "deliver_needs_payment");
  const methods = (["home", "agency", "store"] as const).filter(method => method === savedMethod || (settings !== null && settings[method].enabled));
  const untouched = keepsSavedDelivery(state);
  const recordedByBuyer = loaded?.order.delivery?.recordedBy.kind === "buyer" && untouched;
  const started = tab !== "none" || fields.districtCode !== null;
  // With no method to choose from, an order that has only a day can still clear it.
  const savedDay = (loaded?.order.scheduledDispatchDate ?? null) as DispatchDate | null;
  const set = (patch: Partial<DeliveryFields>, sameAsCustomer = delivery.sameAsCustomer) => onChange({ ...delivery, sameAsCustomer, fields: { ...fields, ...patch } });
  // Home and agency write the recipient's phone like the customer's (country and number); a pickup keeps the free text it always had.
  const recipientInput = (name: "name" | "phone" | "document", label: string) => <Field data-invalid={marked.has(name)}>
    <FieldLabel htmlFor={`${idPrefix}-${name}`}>{label}</FieldLabel>
    {name === "phone" && tab !== "store"
      ? <PhoneField id={`${idPrefix}-phone`} value={fields.phone} invalid={marked.has("phone")} required onChange={phone => set({ phone }, false)} />
      : <Input id={`${idPrefix}-${name}`} value={fields[name]} type={name === "phone" ? "tel" : "text"} required aria-invalid={marked.has(name)}
      onChange={event => set({ [name]: event.target.value }, name === "document" ? delivery.sameAsCustomer : false)} />}
    {name === "document" && marked.has("document") && <FieldError>{t("orderDelivery.missingDocument")}</FieldError>}</Field>;
  const documentItems = [{ value: "absent", label: t("orderDelivery.noDocument") }, ...documentTypes.map(type => ({ value: type, label: t(`orders.documentType.${type}`) }))];
  // `null` is a delivery without a price (shown as «Se paga en destino»); `undefined` is nothing to show yet.
  const internalCost: number | null | undefined = tab === "store" ? 0 : fields.ratePrice !== undefined ? fields.ratePrice?.amount ?? null : untouched && loaded?.order.deliveryCost !== undefined ? loaded.order.deliveryCost?.amount ?? null : undefined;
  const incomplete = marked.size > 0 ? t(isNew || !savedHasDelivery ? "orderView.delivery.incompleteNew" : "orderView.delivery.incompleteSaved") : null;
  const lockedNote = lock === "shipped" ? t("orderView.delivery.lockedShipped") : lock === "delivered" ? t("orderView.delivery.lockedDelivered") : null;

  return <Card id="order-delivery"><CardHeader><CardTitle>{t("orderView.delivery.title")}</CardTitle></CardHeader>
    <CardContent className="flex flex-col gap-4">
      {lockedNote && <p role="status" className="text-sm text-muted-foreground">{lockedNote}</p>}
      {methods.length === 0 && !savedHasDelivery
        ? <div className="flex flex-col gap-2 text-sm"><p className="text-muted-foreground">{t(settings ? "orderDelivery.disabled" : "deliverySettings.loadError")}</p>
          {settingsHref === null ? <p className="text-muted-foreground">{t("sectionRefused.askAdministrator")}</p>
            : <TextLink asChild><Link to={settingsHref}>{t("orderDelivery.configure")}</Link></TextLink>}
          {savedDay !== null && <DispatchDayField id={`${idPrefix}-day`} days={[]} savedDay={savedDay} transitDays={null} value={delivery.day} allowNone disabled={frozen}
            onChange={day => onChange({ ...delivery, day, pickedDay: day })} />}</div>
        : <FieldSet disabled={frozen} className="flex min-w-0 flex-col gap-4">
          {savedHasDelivery && lock === null && <p className="text-sm text-muted-foreground">{t("orderView.delivery.cannotClear")}</p>}
          {recordedByBuyer && <p className="text-sm text-muted-foreground">{t("orderView.delivery.chosenByBuyer")}</p>}
          <DeliveryPlaceFields state={state} settings={settings} disabled={frozen} invalid={marked} idPrefix={idPrefix} freeDelivery={freeDelivery} onChange={onChange} />
          {!savedHasDelivery && started && <Button type="button" variant="ghost" className="self-start" onClick={() => onChange(leaveDeliveryUndefined(state))}>{t("orderDelivery.leaveUndefined")}</Button>}
          {tab === "none" ? !started && <p className="text-sm text-muted-foreground">{t("orderView.delivery.pendingHint")}</p> : <>
            <h3 className="text-sm font-medium">{t("orderView.delivery.recipient")}</h3>
            <Field orientation="horizontal" className="min-h-touch items-center">
              <Checkbox id={`${idPrefix}-same`} checked={delivery.sameAsCustomer}
                onCheckedChange={checked => checked === true ? onChange({ ...delivery, sameAsCustomer: true, fields: { ...fields, name: customer.name, phone: customer.phone } }) : onChange({ ...delivery, sameAsCustomer: false })} />
              <FieldLabel htmlFor={`${idPrefix}-same`}>{t("orderView.delivery.sameAsCustomer")}</FieldLabel></Field>
            {recipientInput("name", t("orderDelivery.recipientName"))}{recipientInput("phone", t("orderDelivery.recipientPhone"))}
            <Field data-invalid={marked.has("document")}><FieldLabel htmlFor={`${idPrefix}-documentType`}>{t(tab === "agency" ? "orderDelivery.identityRequired" : "orderDelivery.identity")}</FieldLabel>
              <Select items={documentItems} value={fields.documentType} onValueChange={value => set({ documentType: value as DocumentType, document: value === "absent" ? "" : fields.document })}>
                <SelectTrigger id={`${idPrefix}-documentType`} aria-invalid={marked.has("document") && fields.documentType === "absent"}><SelectValue /></SelectTrigger>
                <SelectContent>{documentItems.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent></Select>
              {marked.has("document") && fields.documentType === "absent" && <FieldError>{t("orderDelivery.missingDocument")}</FieldError>}</Field>
            {fields.documentType !== "absent" && recipientInput("document", t("orderDelivery.document"))}
            {internalCost !== undefined && <InternalCost amount={internalCost} currency={draft.currency} atDestination={fields.ratePrice !== undefined ? fields.rateAtDestination === true : untouched && isPaidAtDestination(loaded?.order.delivery ?? null)} />}
          </>}
          {incomplete && <FieldError id={`${idPrefix}-incomplete`} role="alert">{incomplete}</FieldError>}
        </FieldSet>}
      {isNew && <Field orientation="horizontal" className="min-h-touch items-center" data-invalid={coverMark}>
        <Checkbox id={`${idPrefix}-deliverImmediately`} checked={draft.deliverImmediately} aria-invalid={coverMark} onCheckedChange={checked => onDeliverImmediatelyChange(checked === true)} />
        <FieldLabel htmlFor={`${idPrefix}-deliverImmediately`}>{t("orderView.delivery.deliverOnSave")}</FieldLabel></Field>}
      {coverMark && <FieldError role="alert">{t("orderView.delivery.coverPayments")}</FieldError>}
      {actions}
    </CardContent></Card>;
}
