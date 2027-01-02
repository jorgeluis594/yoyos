import { useId, useState, type ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Check, Truck } from "lucide-react";
import type { OrderAggregateResponse } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { orderFulfillmentBlock } from "@shared/orders-fulfillment";
import { salesTimeZone as timeZone } from "@shared/orders-date";
import { titleCase } from "@shared/locations";
import { usePlaces } from "@core/app/components/places";
import { deliveryAreaText } from "@core/app/components/delivery-area";
import { Button } from "@core/app/components/ui/button";
import { cn } from "@core/app/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@core/app/components/ui/card";
import { Checkbox } from "@core/app/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@core/app/components/ui/field";
import { formatCurrency } from "@core/app/format-currency";
import { OrderDeliveryCard } from "@core/src/features/orders/presentation/order-delivery-card";
import { StateLabel } from "@core/src/features/orders/presentation/order-view-saved";
import { spacedPhone } from "@core/src/shared/presentation/spaced-phone";
import { fulfillmentReason } from "@core/src/features/orders/presentation/stock-due";
import { PaidAtDestinationMark } from "@core/app/components/paid-at-destination";
import { formatDispatchDay } from "@core/app/components/dispatch-day-field";
import { arrivalDate } from "@shared/dispatch-days";
import { DispatchNoticeText } from "@core/src/features/orders/presentation/rated-delivery-form";
import { draftTransitDays, invalidFields, isPaidAtDestination, keepsSavedDelivery, screenLocks, type DeliveryDraft, type InvalidField, type OrderViewState } from "@core/src/features/orders/presentation/order-view-state";

type Order = OrderAggregateResponse;
export type FulfillmentOperation = "ship" | "deliver";

/** The operation of the foot's main button, or null when the order cannot move on any more. */
export function primaryOperation(order: Order): FulfillmentOperation | null {
  if (order.cancelled || order.deliveryStatus === "delivered") return null;
  return order.deliveryStatus === "shipped" || order.delivery?.method === "store" ? "deliver" : "ship";
}

/** «30 oct, 16:40» in the sales time zone. */
function useFullDate() {
  const { i18n } = useTranslation();
  const locale = i18n.language === "pt" ? "pt-BR" : "es-PE";
  return (iso: string) => {
    const date = new Date(iso);
    const day = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone }).format(date).replace(".", "");
    const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(date);
    return `${day}, ${time}`;
  };
}

type Row = Readonly<{ label: string; labelDetail?: ReactNode; value: ReactNode; detail?: ReactNode }>;

/** The summary rows of the delivery as the page holds it: the saved one, or the seller's edit once closed with **Listo**. */
function useSummaryRows(state: OrderViewState, settings: DeliverySettingsResponse | null): readonly Row[] {
  const { t, i18n } = useTranslation();
  const locations = usePlaces();
  const order = state.loaded?.order ?? null;
  const { delivery } = state.draft;
  const { fields, tab, day } = delivery;
  // A sale delivered on saving keeps no day.
  const transit = draftTransitDays(state);
  const dayText = (value: typeof day & string) => formatDispatchDay(value, i18n.language);
  const dispatch: Row[] = day === null || (state.base === null && state.draft.deliverImmediately) ? [] : [{ label: t("orderSaved.delivery.dispatch"),
    value: transit === null ? dayText(day) : t("orderSaved.delivery.dispatchArrival", { day: dayText(day), arrival: dayText(arrivalDate(day, transit)) }) }];
  if (tab === "none") return dispatch;
  const saved = order?.delivery ?? null;
  const untouched = keepsSavedDelivery(state) && saved !== null && saved.method === tab;
  const district = fields.districtCode === null ? null : locations?.getDistrict(fields.districtCode);
  const area = district ? deliveryAreaText(district, locations!) : null;
  const money = (amount: number) => amount === 0 ? t("deliveryZones.free") : formatCurrency(amount, state.draft.currency, i18n.language);
  // `null` is a delivery without a price; `undefined` is nothing to show yet.
  const cost: number | null | undefined = fields.ratePrice !== undefined ? fields.ratePrice?.amount ?? null : untouched && order ? order.deliveryCost?.amount ?? null : undefined;
  const document = tab === "agency" && fields.documentType !== "absent" && fields.document ? `${t(`orders.documentType.${fields.documentType}`)} ${fields.document}` : null;
  const recipient = [fields.name, fields.phone && spacedPhone(fields.phone), document].filter(Boolean).join(" · ");
  const chosenByBuyer = untouched && saved?.recordedBy.kind === "buyer";
  const modality: Row = { label: t("orderSaved.delivery.modality"), value: t(`orderSaved.delivery.method.${tab}`),
    detail: chosenByBuyer ? t("orderView.delivery.chosenByBuyer") : undefined };
  const receives: Row = { label: t("orderSaved.delivery.receives"), value: recipient };
  const atDestination = fields.ratePrice !== undefined ? fields.rateAtDestination === true : untouched && isPaidAtDestination(saved);
  // The paid-at-destination mark sits under the label, so the amount keeps its place in the value column.
  const internalCost: Row[] = cost === undefined ? [] : cost === null ? [{ label: t("orderSaved.delivery.internalCost"), value: t("paidAtDestination.unpriced") }]
    : [{ label: t("orderSaved.delivery.internalCost"),
      labelDetail: atDestination ? <PaidAtDestinationMark layout="underLabel" /> : undefined,
      value: atDestination ? formatCurrency(cost, state.draft.currency, i18n.language) : money(cost) }];
  if (tab === "store") {
    const point = untouched && saved?.method === "store" ? saved.pickupPoint : settings?.store.pickupPoint ?? null;
    return [modality, ...(point ? [{ label: t("orderSaved.delivery.pickupPoint"), value: point.name, detail: point.address }] : []), ...dispatch, receives];
  }
  if (tab === "agency") {
    const agency = untouched && saved?.method === "agency" ? saved : null;
    const chosen = fields.agencyLabel?.agencyId === fields.agencyId ? fields.agencyLabel : undefined;
    const agencyRow: Row[] = agency ? [{ label: t("orderSaved.delivery.agency"), value: `${agency.courier.name} · ${agency.agency.name}`, detail: `${agency.agency.address}, ${agency.agency.location.district}` }]
      : chosen ? [{ label: t("orderSaved.delivery.agency"), value: chosen.name, detail: `${chosen.address}, ${titleCase(chosen.district)}` }]
      : area ? [{ label: t("orderSaved.delivery.agency"), value: area }] : [];
    return [modality, ...agencyRow, ...dispatch, receives, ...internalCost];
  }
  return [modality, { label: t("orderSaved.delivery.address"), value: fields.address, detail: area ?? undefined },
    ...(fields.instructions.trim() ? [{ label: t("orderSaved.delivery.instructions"), value: fields.instructions }] : []), ...dispatch, receives, ...internalCost];
}

/** The fulfillment foot: the next step and its one reason when blocked, or what already happened. */
function FulfillmentFoot({ order, unsaved, busy, onFulfill }: Readonly<{ order: Order; unsaved: boolean; busy: boolean; onFulfill: (operation: FulfillmentOperation) => void }>) {
  const { t, i18n } = useTranslation();
  const full = useFullDate();
  const noteId = useId();
  const foot = "flex flex-wrap items-center justify-end gap-3 border-t pt-3.5";
  if (order.cancelled) return <p className="border-t pt-3.5 text-sm">{order.cancelledAt ? t("orderStatus.cancelledOn", { date: full(order.cancelledAt) }) : t("orderStatus.cancelled")}
    {order.stockDeductedAt !== null && ` ${t("orderStatus.stockReturned")}`}</p>;
  if (order.deliveryStatus === "delivered") {
    const name = order.delivery?.recipient.name;
    if (!order.deliveredAt) return null;
    const byMessage = order.deliveredBy === "buyer_message";
    return <p className="border-t pt-3.5 text-sm">{name ? <Trans i18nKey={byMessage ? "orderSaved.delivery.deliveredToByMessage" : "orderStatus.deliveredTo"} values={{ name, date: full(order.deliveredAt) }} components={{ b: <span /> }} />
      : t(byMessage ? "orderSaved.delivery.deliveredByMessage" : "orderStatus.delivered", { date: full(order.deliveredAt) })}</p>;
  }
  const primary = primaryOperation(order);
  if (!primary) return null;
  const block = orderFulfillmentBlock(order, primary);
  const reason = block ? fulfillmentReason(block, primary, order, i18n.language) : null;
  const reasonText = unsaved ? t("orderView.status.saveFirst")
    : block?.code === "PAYMENT_REQUIRED" ? t(`orderSaved.delivery.needsPayment.${primary}`) : reason ? t(reason.key, { items: reason.items, warehouse: reason.warehouse }) : null;
  const blocked = reasonText !== null || busy;
  const shipped = order.deliveryStatus !== "shipped" || !order.shippedAt ? null : order.shippedByVoucher
    ? t("orderSaved.delivery.shippedByVoucher", { date: full(order.shippedAt), courier: order.shippedByVoucher.courier })
    : t("orderSaved.delivery.shippedOn", { date: full(order.shippedAt) });
  const note = reasonText ?? shipped;
  const run = (operation: FulfillmentOperation) => { if (!blocked) onFulfill(operation); };
  const disabledLook = "aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground aria-disabled:opacity-60 max-sm:flex-1";
  return <div className={foot}>
    {note && <p id={noteId} className="mr-auto text-sm text-muted-foreground max-sm:basis-full">{note}</p>}
    {primary === "ship" && reasonText === null && <Button type="button" variant="ghost" className={cn(disabledLook, "font-normal text-muted-foreground")} aria-disabled={busy || undefined} onClick={() => run("deliver")}>{t("orderStatus.deliverDirectly")}</Button>}
    <Button type="button" variant={blocked ? "outline" : "default"} className={disabledLook} aria-disabled={blocked || undefined} aria-describedby={reasonText ? noteId : undefined} onClick={() => run(primary)}>
      {primary === "ship" ? <Truck data-icon="inline-start" /> : <Check data-icon="inline-start" />}{t(`orderFulfillment.${primary}`)}</Button>
  </div>;
}

type Props = Readonly<{
  state: OrderViewState; settings: DeliverySettingsResponse | null;
  /** Marks of a refused page save: they open the fields. */
  invalid: readonly InvalidField[]; settingsHref: string | null;
  onChange: (delivery: DeliveryDraft) => void;
  /** «Nueva venta»: **Marcar como entregado al guardar** takes the place of the fulfillment foot. */
  onDeliverImmediatelyChange: (checked: boolean) => void;
  /** Unsaved edits: the fulfillment waits for the saved order. */
  unsaved: boolean;
  /** A save, payment or fulfillment action is in flight or in doubt. */
  busy: boolean;
  onFulfill: (operation: FulfillmentOperation) => void;
  /** Success or error of the last ship or deliver. */
  feedback?: ReactNode;
  /** Sold at the counter: handed over there, with no delivery to define. */
  inStore?: boolean;
}>;

/** **Marcar como entregado al guardar** of «Nueva venta», with its mark when the payments do not cover it. */
function DeliverOnSave({ checked, invalid, onChange }: Readonly<{ checked: boolean; invalid: boolean; onChange: (checked: boolean) => void }>) {
  const { t } = useTranslation();
  return <div className="flex flex-col gap-2 border-t pt-3.5">
    <Field orientation="horizontal" className="min-h-touch items-center" data-invalid={invalid}>
      <Checkbox id="order-delivery-deliverImmediately" checked={checked} aria-invalid={invalid} onCheckedChange={value => onChange(value === true)} />
      <FieldLabel htmlFor="order-delivery-deliverImmediately">{t("orderView.delivery.deliverOnSave")}</FieldLabel></Field>
    {invalid && <FieldError role="alert">{t("orderView.delivery.coverPayments")}</FieldError>}
  </div>;
}

/**
 * «Entrega» of a saved order and of «Nueva venta»: a summary with **Editar**, today's fields with **Listo** and **Cancelar**, and the fulfillment foot
 * (a new sale has **Marcar como entregado al guardar** instead).
 */
export function SavedDeliveryCard({ state, settings, invalid, settingsHref, onChange, onDeliverImmediatelyChange, unsaved, busy, onFulfill, feedback, inStore = false }: Props) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [checked, setChecked] = useState(false);
  /** A new sale has no saved delivery: **Cancelar** returns to the one the seller had when they pressed **Editar**. */
  const [before, setBefore] = useState<DeliveryDraft | null>(null);
  const rows = useSummaryRows(state, settings);
  const order = state.loaded?.order ?? null;
  const editable = screenLocks(state).delivery === null;
  const ownMarks = checked ? invalidFields(state).filter(mark => mark.section === "delivery") : [];
  const marks = [...invalid, ...ownMarks];
  const open = editable && (editing || invalid.some(mark => mark.reason !== "deliver_needs_payment"));
  const label = !order || order.cancelled ? null : { text: t(`orderSaved.labels.${order.deliveryStatus}`), tone: "neutral" as const };
  const coverMark = invalid.some(mark => mark.reason === "deliver_needs_payment");
  const done = () => {
    if (invalidFields(state).some(mark => mark.section === "delivery" && mark.reason !== "deliver_needs_payment")) { setChecked(true); return; }
    setChecked(false); setEditing(false);
  };
  const cancel = () => { const back = state.base?.delivery.saved ?? before; if (back) onChange(back); setChecked(false); setEditing(false); };
  const edit = () => { setBefore(state.draft.delivery); setEditing(true); };
  if (open) return <OrderDeliveryCard state={state} settings={settings} invalid={marks} settingsHref={settingsHref} onChange={onChange} onDeliverImmediatelyChange={onDeliverImmediatelyChange}
    actions={<div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={done}>{t("orderSaved.delivery.done")}</Button>
      <Button type="button" variant="ghost" onClick={cancel}>{t("orderSaved.delivery.cancel")}</Button>
    </div>} />;
  const pending = !order || (!order.cancelled && order.deliveryStatus !== "delivered");
  return <Card id="order-delivery" role="region" aria-labelledby="order-delivery-title" className="min-w-0">
    <CardHeader className="flex-row flex-wrap items-center gap-2">
      <CardTitle id="order-delivery-title" className="mr-auto">{t("orderView.delivery.title")}</CardTitle>
      {label && <StateLabel label={label} />}
      {editable && <Button type="button" variant="link" size="inline" className="ml-1" onClick={edit}>{t("orderSaved.delivery.edit")}</Button>}
    </CardHeader>
    <CardContent className="flex flex-col gap-4">
      {state.draft.delivery.tab === "none" && (inStore && !order?.cancelled ? <p className="border-t pt-3.5 text-sm text-muted-foreground">{t("orderSaved.delivery.inStore")}</p>
        : pending && <p className="border-t pt-3.5 text-sm text-muted-foreground">{t("orderSaved.delivery.undefined")}</p>)}
      {rows.length > 0 && <dl className="grid gap-3 border-t pt-3.5 text-sm">{rows.map(row => <div key={row.label} className="flex justify-between gap-4">
          <dt className="shrink-0 text-muted-foreground">{row.label}{row.labelDetail}</dt>
          <dd className="min-w-0 text-right break-words">{row.value}{row.detail && <span className="block text-muted-foreground">{row.detail}</span>}</dd>
        </div>)}</dl>}
      <DispatchNoticeText state={state} />
      {/* Where the goods are picked up, or will be; a cancelled order names no warehouse. */}
      {order?.place?.warehouse && !order.cancelled && <p className="border-t pt-3.5 text-sm">
        {t(order.stockDeducted ? "orderSaved.delivery.deductedFrom" : "orderSaved.delivery.leavesFrom", { warehouse: order.place.warehouse.name })}</p>}
      {order ? <FulfillmentFoot order={order} unsaved={unsaved} busy={busy} onFulfill={onFulfill} />
        : <DeliverOnSave checked={state.draft.deliverImmediately} invalid={coverMark} onChange={onDeliverImmediatelyChange} />}
      {feedback}
    </CardContent>
  </Card>;
}
