import { arrivalDate, clearsDispatchDay, type OfferedDispatch, type TransitDays } from "@shared/dispatch-days";
import type { DispatchDate } from "@shared/dispatch-date";
import { deliveryAmendmentSchema, ratedDeliverySelectionSchema, type ChangeOrderDeliveryRequest, type OrderAggregateResponse, type SetRatedOrderDeliveryRequest } from "@shared/contracts/orders";
import type { DeliverySettingsResponse } from "@shared/contracts/delivery-settings";
import { getPeruDistrict } from "@shared/peru-geography";
import type { Money } from "@shared/money";
import type { AgencyLevel, DeliveryQuotation, QuotedAgency, QuotedRate } from "@mobile/features/delivery-settings/application/quotation";

type Delivery = NonNullable<OrderAggregateResponse["delivery"]>;
export type DeliveryMethod = Delivery["method"];
export type DocumentChoice = "absent" | "national_id" | "passport" | "foreign_id";

/** What the seller has on screen, incomplete fields included. */
export type OrderDeliveryFormValues = Readonly<{
  /** `"saved"` is the delivery the order has, `"store"` store pickup, otherwise the id of a quoted option; `""` none. */
  choice: string;
  /** The method of the last chosen option, kept so a method that gets turned off can be told apart from none. */
  method: DeliveryMethod | null;
  agencyId: string;
  /** The day in effect once fixed by the seller or a chosen option; `null` is «Sin día» and `undefined` leaves it to the form. */
  day: string | null | undefined;
  /** The day the seller picked, kept while options change. */
  pickedDay?: string | null;
  districtCode: string;
  address: string;
  instructions: string;
  name: string;
  phone: string;
  documentType: DocumentChoice;
  document: string;
  /** The option the day belongs to while `choice` is empty: selected by itself, or chosen before a refused save. */
  dayChoice?: string;
}>;

/** What the form starts from besides what is typed. */
export type DeliveryFormContext = Readonly<{
  /** The saved delivery, with what the order charges for it. Null in a new sale and in an order without delivery. */
  saved: Readonly<{ delivery: Delivery; cost: Money | null }> | null;
  /** The day the order already has, or the one noted in a new sale. */
  baseDay: string | null;
  /** The transit time the order agreed with its delivery. */
  baseTransit: TransitDays | null;
  settings: DeliverySettingsResponse;
  /** The quotation of the district, when it was answered. */
  quotation: DeliveryQuotation | null;
  /** The form an order without delivery opened with. Absent in a new sale and with a saved delivery. */
  opened?: OrderDeliveryFormValues;
}>;

export type DeliveryRow = Readonly<{ key: "saved" | "store" | string }> & (
  | Readonly<{ kind: "saved" }>
  | Readonly<{ kind: "store" }>
  | Readonly<{ kind: "rate"; rate: QuotedRate }>
);

export type FormAgency = Readonly<{ id: string; name: string; address: string; courier: string; district: string; province: string; current: boolean }>;

export type DeliveryModel = Readonly<{
  rows: readonly DeliveryRow[];
  /** The row in effect, `""` when none. */
  choice: string;
  /** The saved delivery stays: nothing is quoted again and the agreed price applies. */
  kept: boolean;
  /** The saved delivery is listed but no longer offered. */
  notOffered: boolean;
  /** The rate of a new delivery, null for store pickup, the kept delivery or none. */
  rate: QuotedRate | null;
  method: DeliveryMethod | null;
  agencies: readonly FormAgency[];
  agencyId: string;
  level: AgencyLevel | null;
  day: string | null;
  /** The days the chosen option ships. */
  offeredDays: readonly string[];
  /** The days that can be chosen, the saved one first when it is not offered. */
  dayOptions: readonly string[];
  showDay: boolean;
  arrival: DispatchDate | null;
  notice: Readonly<{ kind: "cleared"; day: string }> | Readonly<{ kind: "changed"; from: string; to: string }> | null;
}>;

const savedDistrict = (delivery: Delivery) => delivery.method === "store" ? null : delivery.destination.districtCode;

const quotedAgency = (agency: QuotedAgency): FormAgency => ({ id: agency.id, name: agency.name, address: agency.address, courier: agency.courier.name,
  district: agency.location.district, province: agency.location.province, current: false });

/** The rate that offers the saved option today: the same option, with the same courier for an agency one. */
function savedRateOf(delivery: Delivery, rates: readonly QuotedRate[]): QuotedRate | undefined {
  if (delivery.method === "store") return undefined;
  return rates.find(rate => rate.optionId === delivery.pricing.optionId && rate.method === delivery.method
    && (delivery.method !== "agency" || (rate.method === "agency" && rate.agencies.some(agency => agency.courier.id === delivery.courier.id))));
}

export function deliveryModel(values: OrderDeliveryFormValues, context: DeliveryFormContext): DeliveryModel {
  const { saved, settings, baseDay, baseTransit } = context;
  const quotation = context.quotation?.districtCode === values.districtCode ? context.quotation : null;
  const rates = (quotation?.rates ?? []).filter(rate => settings[rate.method].enabled);
  const delivery = saved?.delivery ?? null;
  const savedHere = !!delivery && (delivery.method === "store" || savedDistrict(delivery) === values.districtCode);
  const savedRate = delivery && savedHere ? savedRateOf(delivery, rates) : undefined;
  const offeredSaved = delivery?.method === "store" ? settings.store.enabled : !!savedRate;
  // Without an answer nothing tells the saved option is gone.
  const notOffered = savedHere && !offeredSaved && (delivery?.method === "store" || !!quotation);
  const savedRow: DeliveryRow = { key: "saved", kind: "saved" };
  const rows: DeliveryRow[] = [];
  if (savedHere && !offeredSaved) rows.push(savedRow);
  for (const method of ["home", "agency"] as const)
    for (const rate of rates) if (rate.method === method) rows.push(rate === savedRate ? savedRow : { key: rate.optionId, kind: "rate", rate });
  if (delivery?.method === "store" && offeredSaved) rows.push(savedRow);
  else if (settings.store.enabled) rows.push({ key: "store", kind: "store" });

  // One option leaves nothing to choose. Before its district is quoted, store pickup alone says nothing about the others.
  const complete = !!quotation || (!settings.home.enabled && !settings.agency.enabled);
  // An order that already has a day is not given store pickup by itself: «Sin día» must be able to clear the day alone.
  const dayAlone = !!context.opened && baseDay !== null && !values.districtCode;
  const choice = rows.some(row => row.key === values.choice) ? values.choice
    : !delivery && complete && rows.length === 1 && !(dayAlone && rows[0]!.kind === "store") ? rows[0]!.key : "";
  const row = rows.find(item => item.key === choice);
  const chosenSaved = row?.kind === "saved" && delivery ? delivery : null;

  const offeredAgencies = chosenSaved ? (savedRate?.method === "agency" ? savedRate.agencies : [])
    : row?.kind === "rate" && row.rate.method === "agency" ? row.rate.agencies : [];
  let agencies = offeredAgencies.map(quotedAgency);
  if (chosenSaved?.method === "agency" && !agencies.some(agency => agency.id === chosenSaved.agency.id)) {
    const { agency, courier } = chosenSaved;
    agencies = [{ id: agency.id, name: agency.name, address: agency.address, courier: courier.name, district: agency.location.district,
      province: agency.location.province, current: true }, ...agencies];
  }
  const agencyId = agencies.some(agency => agency.id === values.agencyId) ? values.agencyId
    : chosenSaved?.method === "agency" ? chosenSaved.agency.id : agencies.length === 1 ? agencies[0]!.id : "";
  const kept = !!chosenSaved && (chosenSaved.method !== "agency" || agencyId === chosenSaved.agency.id);
  const rate = chosenSaved ? (kept ? null : savedRate ?? null) : row?.kind === "rate" ? row.rate : null;
  const method = chosenSaved?.method ?? (row?.kind === "store" ? "store" : row?.kind === "rate" ? row.rate.method : null);
  const offeredRate = chosenSaved ? savedRate : rate;
  const level = offeredRate?.method === "agency" ? offeredRate.level ?? null : null;

  const offered: OfferedDispatch | null = chosenSaved && kept
    ? (quotation?.savedDispatch !== undefined ? quotation.savedDispatch : savedRate?.dispatch ?? null)
    : rate?.dispatch ?? null;
  const sameOption = !!chosenSaved || (!!delivery && row?.kind === "rate" && !!savedRateOf(delivery, [row.rate]));
  // Only another option may move the day; the same one with another agency or district keeps it.
  const another = !!choice && !kept && !sameOption;
  const clears = another && clearsDispatchDay({ scheduledDispatchDate: baseDay as DispatchDate | null, deliveryTransitDays: baseTransit }, offered);
  const offers = (day: string) => !!offered?.days.includes(day as DispatchDate);
  // A fixed day is the day, whatever the quotation says.
  const day = values.day !== undefined ? values.day
    : clears ? null
    : !another || !offered || (baseDay && offers(baseDay)) ? baseDay
    : offered.days[0];
  const ownDays = [clears ? null : baseDay, values.day === baseDay ? null : values.day ?? null];
  const dayOptions = [...ownDays.filter((item): item is string => !!item && !offers(item)), ...(offered?.days ?? [])];
  const transit = day === null ? null
    : kept ? baseTransit ?? (day !== baseDay && offers(day) ? offered!.transitDays : null)
    : offered?.transitDays ?? null;
  const notice = clears && day === null ? { kind: "cleared" as const, day: baseDay! }
    : another && day !== values.pickedDay && baseTransit === null && baseDay && day && day !== baseDay ? { kind: "changed" as const, from: baseDay, to: day }
    : null;

  return { rows, choice, kept, notOffered, rate, method, agencies, agencyId, level, day, dayOptions, offeredDays: offered?.days ?? [],
    showDay: offered !== null || baseDay !== null || day !== null, arrival: day && transit !== null ? arrivalDate(day as DispatchDate, transit) : null, notice };
}

/**
 * A chosen option. The same option keeps its day and going back to the saved delivery restores it. Another one takes
 * the first it ships among the day the seller picked, the saved one and the current one, otherwise its first day:
 * «Sin día» is not remembered.
 */
export function withChoice(values: OrderDeliveryFormValues, choice: string, method: DeliveryMethod | null, context: DeliveryFormContext): OrderDeliveryFormValues {
  const next: OrderDeliveryFormValues = { ...values, choice, method };
  if (choice === (values.choice || values.dayChoice)) return next;
  const delivery = context.saved?.delivery;
  if (choice === "saved") return { ...next, agencyId: delivery?.method === "agency" ? delivery.agency.id : "", day: undefined, pickedDay: undefined };
  const unset = { ...next, day: undefined };
  const offered = deliveryModel(unset, context).offeredDays;
  const wanted = [values.pickedDay, context.baseDay, deliveryModel(values, context).day];
  return { ...unset, day: wanted.find((day): day is string => !!day && offered.includes(day)) ?? offered[0] };
}

/** An option selected by itself fixes its day like a tapped one, but keeps «Sin día»; only one that replaces another counts as chosen. */
export function withAutoSelection(values: OrderDeliveryFormValues, model: DeliveryModel, context: DeliveryFormContext): OrderDeliveryFormValues {
  const next = values.day === null ? { ...values, choice: model.choice, method: model.method } : withChoice(values, model.choice, model.method, context);
  if (values.choice) return next;
  // The choice stays empty so this neither starts a delivery nor follows to a district with other options.
  return next.day === values.day && values.dayChoice === model.choice ? values : { ...values, day: next.day, dayChoice: model.choice };
}

/** A new district lists its options again: the chosen one stays by its option, and the saved delivery comes back in its own district. */
export function withDistrict(current: OrderDeliveryFormValues, districtCode: string, context: DeliveryFormContext): OrderDeliveryFormValues {
  // With no district and no option chosen, nothing ships a day the seller did not pick.
  const values = !districtCode && !current.choice ? { ...current, day: current.pickedDay, dayChoice: undefined } : current;
  const delivery = context.saved?.delivery;
  if (!delivery || delivery.method === "store") return { ...values, districtCode };
  const optionId = delivery.pricing.optionId;
  if (districtCode !== savedDistrict(delivery)) return { ...values, districtCode, choice: values.choice === "saved" ? optionId : values.choice };
  const back = values.choice === optionId;
  // Back through the district, a day the seller picked stays.
  return { ...values, districtCode, ...(back ? { choice: "saved", agencyId: delivery.method === "agency" ? delivery.agency.id : "", day: values.pickedDay } : {}) };
}

export const emptyDeliveryValues = (name: string, phone: string): OrderDeliveryFormValues => ({
  choice: "", method: null, agencyId: "", day: undefined, districtCode: "", address: "", instructions: "", name, phone, documentType: "absent", document: "" });

/** The form of a saved order: its delivery selected, or the buyer as who receives. */
export function deliveryValuesFromOrder(order: Pick<OrderAggregateResponse, "buyer" | "delivery">): OrderDeliveryFormValues {
  const delivery = order.delivery;
  if (!delivery) return emptyDeliveryValues(order.buyer?.name ?? "", order.buyer?.phone ?? "");
  const { name, phone, identity } = delivery.recipient;
  return { ...emptyDeliveryValues(name, phone),
    documentType: identity.kind === "document" ? identity.documentType : "absent",
    document: identity.kind === "document" ? identity.document : "",
    choice: "saved", method: delivery.method, agencyId: delivery.method === "agency" ? delivery.agency.id : "",
    address: delivery.method === "home" ? delivery.destination.address : "",
    instructions: delivery.method === "home" ? delivery.destination.instructions ?? "" : "",
    districtCode: savedDistrict(delivery) ?? "" };
}

/** Error text keys by the field they sit next to. */
export type DeliveryErrors = Partial<Record<"districtCode" | "choice" | "agencyId" | "address" | "name" | "phone" | "documentType" | "document", string>>;

const identityOf = (values: OrderDeliveryFormValues) => values.documentType === "absent" ? { kind: "absent" as const }
  : { kind: "document" as const, documentType: values.documentType, document: values.document.trim() };
const recipientOf = (values: OrderDeliveryFormValues) => ({ name: values.name.trim(), phone: values.phone.trim(), identity: identityOf(values) });

export function missingData(values: OrderDeliveryFormValues, model: DeliveryModel): DeliveryErrors {
  const errors: DeliveryErrors = {};
  const agency = model.method === "agency";
  if (!model.choice) errors[values.method && values.method !== "store" && !getPeruDistrict(values.districtCode) ? "districtCode" : "choice"] =
    values.method && values.method !== "store" && !getPeruDistrict(values.districtCode) ? "invalidHomeDestination" : "deliveryForm.chooseOption";
  if (agency && !model.agencyId) errors.agencyId = "deliveryForm.chooseAgency";
  if (model.method === "home" && !values.address.trim()) errors.address = "deliveryForm.writeAddress";
  const recipientError = agency ? "invalidRatedAgencyRecipient" : "invalidOrderDelivery";
  if (!values.name.trim()) errors.name = recipientError;
  if (!values.phone.trim()) errors.phone = recipientError;
  if (agency && values.documentType === "absent") errors.documentType = "deliveryForm.writeDocument";
  else if (values.documentType !== "absent" && !values.document.trim()) errors.document = agency ? "deliveryForm.writeDocument" : "invalidOrderDelivery";
  return errors;
}

/** Whether the seller started a delivery: a method, a district or typed data the form did not open with. */
export function startedDelivery(values: OrderDeliveryFormValues, opened: OrderDeliveryFormValues): boolean {
  const keys = ["choice", "method", "districtCode", "address", "instructions", "name", "phone", "documentType", "document"] as const;
  return keys.some(key => values[key] !== opened[key]);
}

/** The selection of a new delivery and its reviewed price; null while the choice is not a new, complete one. */
export function ratedAssignment(values: OrderDeliveryFormValues, model: DeliveryModel, currency: Money["currency"]): SetRatedOrderDeliveryRequest | null {
  if (!model.method || model.kept || Object.keys(missingData(values, model)).length) return null;
  const recipient = recipientOf(values);
  if (model.method === "store") {
    const delivery = ratedDeliverySelectionSchema.safeParse({ method: "store", recipient });
    return delivery.success ? { delivery: delivery.data, expectedPrice: { amount: 0, currency } } : null;
  }
  if (!model.rate) return null;
  const delivery = ratedDeliverySelectionSchema.safeParse(model.method === "home"
    ? { method: "home", recipient, rateId: model.rate.id, destination: { address: values.address.trim(), districtCode: values.districtCode, instructions: values.instructions.trim() || null } }
    : { method: "agency", recipient, rateId: model.rate.id, districtCode: values.districtCode, agencyId: model.agencyId });
  return delivery.success ? { delivery: delivery.data, expectedPrice: model.rate.price } : null;
}

/** Whether who receives, or the home address, differ from the saved delivery. */
function corrected(values: OrderDeliveryFormValues, delivery: Delivery): boolean {
  const before = deliveryValuesFromOrder({ buyer: null, delivery });
  const keys = ["name", "phone", "documentType", "document", "address", "instructions"] as const;
  return keys.some(key => values[key].trim() !== before[key].trim() && !(key === "document" && values.documentType === "absent"));
}

export type DeliveryRequestResult =
  | Readonly<{ kind: "invalid"; errors: DeliveryErrors }>
  | Readonly<{ kind: "unchanged" }>
  | Readonly<{ kind: "send"; request: ChangeOrderDeliveryRequest }>;

/** What saving an order sends: a new delivery, a correction that keeps price and agency, or only the day. */
export function deliveryRequest(values: OrderDeliveryFormValues, model: DeliveryModel, context: DeliveryFormContext, currency: Money["currency"]): DeliveryRequestResult {
  const dayChanged = model.day !== context.baseDay;
  const day = model.day as DispatchDate | null;
  // An order whose delivery is still undefined may move its day alone, while no delivery was started. With every method off there is no form.
  const formless = !context.settings.store.enabled && !context.settings.home.enabled && !context.settings.agency.enabled;
  if (!context.saved && (formless || (!model.choice && !(context.opened && startedDelivery(values, context.opened))))) {
    if (dayChanged) return { kind: "send", request: { scheduledDispatchDate: day } };
    if (formless) return { kind: "unchanged" };
  }
  if (model.kept && context.saved) {
    const delivery = context.saved.delivery;
    if (!corrected(values, delivery)) return dayChanged ? { kind: "send", request: { scheduledDispatchDate: day } } : { kind: "unchanged" };
    const errors = missingData(values, model);
    if (Object.keys(errors).length) return { kind: "invalid", errors };
    const recipient = recipientOf(values);
    const amendment = deliveryAmendmentSchema.safeParse(delivery.method === "home"
      ? { method: "home", recipient, address: values.address.trim(), instructions: values.instructions.trim() || null }
      : { method: delivery.method, recipient });
    if (!amendment.success) return { kind: "invalid", errors: { name: "invalidOrderDelivery" } };
    return { kind: "send", request: { amendment: amendment.data, ...(dayChanged ? { scheduledDispatchDate: day } : {}) } };
  }
  const assignment = ratedAssignment(values, model, currency);
  if (!assignment) return { kind: "invalid", errors: missingData(values, model) };
  return { kind: "send", request: { ...assignment, scheduledDispatchDate: day } };
}

/** «jue 31 dic»: a calendar day as the order shows it. */
export const shortDispatchDay = (day: string, locale: string) => new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
  .format(new Date(`${day}T00:00:00Z`)).replace(/[.,]/g, "");
