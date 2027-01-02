import { filterAgencies } from "@shared/agency-search";
import type { Money } from "@shared/money";
import { titleCase, type DistrictCode, type Locations } from "@shared/locations";
import { billingDocumentNumberValid } from "@shared/orders-billing";
import { foldedPlaceName } from "@shared/place-name";
import type { DeliveryRow } from "@core/src/features/automatic-replies/domain/taking/promised-delivery";
import type { TakenData, TakenMethod } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { QuotedRow, TakingDelivery, TakingDestination, TakingList, TakingOffer } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { DistrictResolution } from "@core/src/features/automatic-replies/domain/taking/delivery";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";
import type { DeliveryRateId } from "@core/src/features/delivery-settings/domain/quotation";
import type { PickupPoint } from "@core/src/features/delivery-settings/domain/delivery-settings";
import type { DeliveryExtraFee, DeliveryOptionId, DeliveryPayment } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { AgencyRecipient, OrderAggregate, RatedDeliverySelection, Recipient } from "@core/src/features/orders/domain/order-state-machine";
import type { TakingDatum } from "@core/src/features/orders/domain/team-notice";

export type DeliveryFacts = Readonly<{
  data: TakenData;
  order: OrderAggregate | null;
  /** The ways of receiving the store offers. */
  methods: readonly TakenMethod[];
  locations: Locations | null;
  /** What the district words of the data name; null when the data names no district. */
  district: DistrictResolution | null;
  /** The quote of the district for the order; null when none was needed or possible. */
  quote: ChatQuote | null;
  pickup: Readonly<{ pickupPoint: PickupPoint; total: Money }> | null;
  /** The delivery already decided for a buyer who paid or whose chat was taken back: it is the one chosen, and "none" chooses nothing. */
  meant?: DeliveryRow | "none";
}>;

export type DeliveryChoice = Readonly<{
  /** Data of the buyer and of the delivery still to be given. */
  missing: readonly TakingDatum[];
  method: TakenMethod | null;
  districtNotCovered: boolean;
  /** The one way of delivering the order and what it totals. */
  single: Readonly<{ delivery: TakingDelivery; total: Money; destination: TakingDestination }> | null;
  list: TakingList | null;
  /** The quoted rate of each amount of `single` or `list`; none for what the order already holds or for store pickup. */
  quoted: readonly QuotedRow[];
  /** What to save in the order; null when the delivery is not complete or the data brings nothing of it. */
  save: Readonly<{ selection: RatedDeliverySelection; expectedPrice: Money | null }> | null;
}>;

/** Whether the data says something about the delivery that the order does not hold yet. */
export const bringsDelivery = ({ method, place, address, agencyWords, chosen, document, recipient }: TakenData): boolean =>
  [method, place, address, agencyWords, chosen, document, recipient].some((value) => value !== null);

export function buyerOf(data: TakenData, order: OrderAggregate | null) {
  return {
    name: data.buyerName ?? order?.buyer?.name ?? null,
    phone: data.phone ?? order?.buyer?.phone ?? order?.buyerContact?.phone ?? null,
  };
}

/** The district of the delivery: the words of the data, else what the order already has. */
export function districtOf({ district, order }: Pick<DeliveryFacts, "district" | "order">): DistrictCode | null {
  if (district) return district.kind === "covered" ? district.code : null;
  const saved = order?.delivery;
  return saved && saved.method !== "store" ? saved.destination.districtCode as DistrictCode : null;
}

export function methodOf({ data, order, methods }: Pick<DeliveryFacts, "data" | "order" | "methods">): TakenMethod | null {
  // A way of receiving the store does not offer counts as not given.
  if (data.method && methods.includes(data.method)) return data.method;
  if (data.chosen) return data.chosen.agencyId ? "agency" : "home";
  return order?.delivery?.method ?? (methods.length === 1 ? methods[0]! : null);
}

const documentType = (document: string) =>
  (["national_id", "foreign_id"] as const).find((type) => billingDocumentNumberValid(type, document)) ?? "passport";

type Priced = Readonly<{ price: Money | null; deliveryPayment: DeliveryPayment; extraFee: DeliveryExtraFee | null; orderTotal: Money; deliveryCharge?: Money }>;

function deliveryOf(method: "home" | "agency", rate: Priced): TakingDelivery {
  const paidAtDestination = rate.deliveryPayment === "at_destination";
  return { method, cost: paidAtDestination ? rate.price : rate.deliveryCharge ?? rate.price, paidAtDestination,
    extraFee: rate.extraFee && { name: rate.extraFee.name, amount: rate.extraFee.amount, paidAtDestination: rate.extraFee.payment === "at_destination" } };
}

/** What is paid on receiving: what of the delivery and the extra fee has a price, and whether the delivery has none. */
export function atDestinationOf(delivery: TakingDelivery): TakingOffer["atDestination"] {
  const amounts = [delivery.paidAtDestination ? delivery.cost : null, delivery.extraFee?.paidAtDestination ? delivery.extraFee.amount : null]
    .filter((amount) => amount !== null);
  return { amount: amounts.length === 0 ? null : { amount: Math.round(amounts.reduce((sum, { amount }) => sum + amount, 0) * 100) / 100, currency: amounts[0]!.currency },
    unpricedDelivery: delivery.paidAtDestination && delivery.cost === null };
}

/** The delivery the order already has, with the order's own amounts. */
function savedChoice(order: OrderAggregate): DeliveryChoice["single"] {
  const saved = order.delivery!;
  const zero = { amount: 0, currency: order.total.currency };
  if (saved.method === "store") {
    return { delivery: { method: "store", cost: zero, paidAtDestination: false, extraFee: null }, total: order.total,
      destination: { method: "store", ...saved.pickupPoint } };
  }
  const { deliveryPayment, extraFee } = saved.pricing;
  const paidAtDestination = deliveryPayment === "at_destination";
  return {
    delivery: { method: saved.method, cost: paidAtDestination ? order.deliveryCost : order.deliveryCharge, paidAtDestination,
      extraFee: extraFee && { name: extraFee.name, amount: extraFee.amount, paidAtDestination: extraFee.payment === "at_destination" } },
    total: order.total,
    destination: saved.method === "home" ? { method: "home", address: saved.destination.address, district: titleCase(saved.destination.district) }
      : { method: "agency", name: saved.agency.name, address: saved.agency.address },
  };
}

type Recipients = Readonly<{ recipient: Recipient | null; document: string | null; missing: readonly TakingDatum[] }>;

/** Who receives: the buyer unless they named another person. */
function recipientOf({ data, order }: DeliveryFacts): Recipients {
  const saved = order?.delivery?.recipient ?? null;
  const buyer = buyerOf(data, order);
  const other = data.recipient;
  const name = other ? other.name : saved?.name ?? buyer.name;
  const phone = other ? other.phone : saved?.phone ?? buyer.phone;
  // The document saved is of the saved recipient: another person gives their own.
  const samePerson = !other || (other.name !== null && saved !== null && foldedPlaceName(other.name) === foldedPlaceName(saved.name));
  const document = data.document ?? (samePerson && saved?.identity.kind === "document" ? saved.identity.document : null);
  return {
    recipient: name && phone ? { name, phone, identity: { kind: "absent" } } : null, document,
    missing: other ? [...(other.name ? [] : ["recipient_name" as const]), ...(other.phone ? [] : ["recipient_phone" as const])] : [],
  };
}

/** The saved address of the order, only while the delivery goes to its district. */
function savedHome(order: OrderAggregate | null, districtCode: DistrictCode | null) {
  const delivery = order?.delivery?.method === "home" ? order.delivery : null;
  return delivery && delivery.destination.districtCode === districtCode ? delivery.destination : null;
}

const none: DeliveryChoice = { missing: [], method: null, districtNotCovered: false, single: null, list: null, quoted: [], save: null };

/** The home options of a quote: the chosen or only one, else the list of them. */
function homeChoice(facts: DeliveryFacts, quote: ChatQuote, districtCode: DistrictCode, who: Recipients): Partial<DeliveryChoice> {
  const { data, order } = facts;
  const saved = order?.delivery?.method === "home" ? order.delivery : null;
  const destination = savedHome(order, districtCode);
  const address = data.address ?? destination?.address ?? null;
  const { meant } = facts;
  const optionId = meant ? meant !== "none" && meant.optionId : data.chosen?.optionId ?? saved?.pricing.optionId;
  const rate = quote.home.find((candidate) => candidate.optionId === optionId) ?? (!meant && quote.home.length === 1 ? quote.home[0] : undefined);
  if (!rate) {
    const offers = quote.home.map((offered): TakingOffer => ({ optionId: offered.optionId as DeliveryOptionId, agencyId: null, name: offered.name, courier: null, address: null,
      total: offered.orderTotal, atDestination: atDestinationOf(deliveryOf("home", offered)) }));
    const quoted = quote.home.map(({ optionId: id, id: rateId, price }): QuotedRow =>
      ({ optionId: id as DeliveryOptionId, agencyId: null, districtCode, rateId: rateId as DeliveryRateId, price,
        freeDelivery: quote.freeDeliveryOfRate.get(rateId) ?? null }));
    return offers.length > 0 ? { list: { offers, widened: null, districtCode }, quoted, missing: ["delivery_option"] } : { districtNotCovered: true };
  }
  if (!address) return {};
  const district = titleCase(quote.locations.deliveryDistrict(districtCode)!.district);
  return {
    single: { delivery: deliveryOf("home", rate), total: rate.orderTotal, destination: { method: "home", address, district } },
    quoted: [{ optionId: rate.optionId as DeliveryOptionId, agencyId: null, districtCode, rateId: rate.id as DeliveryRateId, price: rate.price,
      freeDelivery: quote.freeDeliveryOfRate.get(rate.id) ?? null }],
    save: who.recipient && { selection: { method: "home", recipient: who.recipient, rateId: rate.id as DeliveryRateId,
      destination: { districtCode, address, instructions: destination?.instructions ?? null } }, expectedPrice: rate.price },
  };
}

type SearchedAgency = Readonly<{ name: string; address: string; location: Readonly<{ district: string; province: string }> }>;

/** The agencies the buyer's words name: the one with that name, else every one whose name, district, province or address has them. */
export function agenciesNamed<Agency extends SearchedAgency>(agencies: readonly Agency[], words: string): readonly Agency[] {
  const exact = agencies.filter(({ name }) => foldedPlaceName(name) === foldedPlaceName(words));
  return exact.length > 0 ? exact : filterAgencies(agencies, words);
}

/** The agencies of a quote: the chosen, named or only one, else the list of them. */
function agencyChoice(facts: DeliveryFacts, quote: ChatQuote, districtCode: DistrictCode, who: Recipients): Partial<DeliveryChoice> {
  const { data, order } = facts;
  const { agencies, locations } = quote;
  if (agencies.level === "none") return { districtNotCovered: true };
  const choose = () => {
    const { meant } = facts;
    if (meant) return meant === "none" ? undefined : agencies.choices.find(({ agency }) => agency.id === meant.agencyId);
    const saved = order?.delivery?.method === "agency" ? order.delivery : null;
    const agencyId = data.chosen?.agencyId ?? (data.agencyWords ? undefined : saved?.agency.id);
    const named = data.agencyWords ? agenciesNamed(agencies.choices.map((offered) => ({ name: offered.agency.name, address: offered.agency.address,
      location: offered.agency.location!, offered })), data.agencyWords) : [];
    // Words that name one win over an earlier touch.
    return (named.length === 1 ? named[0]!.offered : undefined) ?? agencies.choices.find(({ agency }) => agency.id === agencyId)
      ?? (agencies.choices.length === 1 ? agencies.choices[0] : undefined);
  };
  const choice = choose();
  const documentMissing = who.document ? [] : ["document" as const];
  const district = locations.deliveryDistrict(districtCode)!;
  const widened = agencies.level === "district" ? null
    : { district: titleCase(district.district), to: agencies.level, name: titleCase(agencies.level === "province" ? district.province : district.department) };
  if (!choice) {
    const offers = agencies.choices.map((offered): TakingOffer => ({ optionId: quote.optionOfRate.get(offered.rateId)!, agencyId: offered.agency.id as DeliveryAgencyId,
      name: offered.agency.name, courier: offered.agency.courier.name, address: offered.agency.address, total: offered.orderTotal,
      atDestination: atDestinationOf(deliveryOf("agency", offered)) }));
    const quoted = agencies.choices.map((offered): QuotedRow => ({ optionId: quote.optionOfRate.get(offered.rateId)!,
      agencyId: offered.agency.id as DeliveryAgencyId, districtCode, rateId: offered.rateId as DeliveryRateId, price: offered.price,
      freeDelivery: quote.freeDeliveryOfRate.get(offered.rateId) ?? null }));
    return { list: { offers, widened, districtCode }, quoted, missing: ["agency", ...documentMissing] };
  }
  const recipient: AgencyRecipient | null = who.recipient && who.document
    ? { ...who.recipient, identity: { kind: "document", documentType: documentType(who.document), document: who.document } } : null;
  return {
    missing: documentMissing,
    quoted: [{ optionId: quote.optionOfRate.get(choice.rateId)!, agencyId: choice.agency.id as DeliveryAgencyId, districtCode, rateId: choice.rateId as DeliveryRateId,
      price: choice.price, freeDelivery: quote.freeDeliveryOfRate.get(choice.rateId) ?? null }],
    single: { delivery: deliveryOf("agency", choice), total: choice.orderTotal, destination: { method: "agency", name: choice.agency.name, address: choice.agency.address } },
    save: recipient && { selection: { method: "agency", recipient, rateId: choice.rateId as DeliveryRateId, districtCode,
      agencyId: choice.agency.id as DeliveryAgencyId }, expectedPrice: choice.price },
  };
}

/** What of the delivery is still to be given, what it totals and what of it can be saved. */
export function deliveryChoice(facts: DeliveryFacts): DeliveryChoice {
  const { data, order, methods, district, quote, pickup } = facts;
  const buyer = buyerOf(data, order);
  const method = methodOf(facts);
  const isNew = bringsDelivery(data);
  const who = recipientOf(facts);
  const buyerMissing: TakingDatum[] = [...(buyer.name ? [] : ["name" as const]), ...(order && !buyer.phone ? ["phone" as const] : [])];
  const base: DeliveryChoice = { ...none, method };
  const districtCode = districtOf(facts);
  const savedWhole = order?.delivery && !isNew ? savedChoice(order) : null;
  const needsDistrict = method === "home" || method === "agency" || (method === null && methods.some((offered) => offered !== "store"));
  const districtMissing: TakingDatum[] = !needsDistrict || savedWhole || districtCode ? []
    : district?.kind === "several" ? ["province"] : district?.kind === "not_covered" ? [] : ["district"];
  const found: Partial<DeliveryChoice> = savedWhole ? { single: savedWhole }
    : method === "store" && pickup
      ? { single: { delivery: { method: "store", cost: { amount: 0, currency: pickup.total.currency }, paidAtDestination: false, extraFee: null },
          total: pickup.total, destination: { method: "store", ...pickup.pickupPoint } },
        save: who.recipient && { selection: { method: "store", recipient: who.recipient }, expectedPrice: { amount: 0, currency: pickup.total.currency } } }
      : quote && districtCode && method === "home" ? homeChoice(facts, quote, districtCode, who)
        : quote && districtCode && method === "agency" ? agencyChoice(facts, quote, districtCode, who) : {};
  const savedAgency = order?.delivery?.method === "agency" ? order.delivery.agency.id : null;
  const methodMissing: TakingDatum[] = method ? [] : ["method"];
  const addressMissing: TakingDatum[] = method === "home" && !savedWhole && !data.address && !savedHome(order, districtCode) ? ["address"] : [];
  // Without a quote the options are unknown: one is asked until the quote says there is a single one.
  const optionMissing: TakingDatum[] = method === "home" && !quote && !savedWhole && !data.chosen && order !== null && districtCode !== null
    && order.delivery?.method !== "home" ? ["delivery_option"] : [];
  // Without a quote the agency and the document are asked from what is known.
  const agencyMissing: TakingDatum[] = method === "agency" && !quote && !savedWhole
    ? [...(data.agencyWords || data.chosen || savedAgency ? [] : ["agency" as const]), ...(who.document ? [] : ["document" as const])] : [];
  return {
    ...base, ...found,
    districtNotCovered: district?.kind === "not_covered" || Boolean(found.districtNotCovered),
    missing: [...buyerMissing, ...methodMissing, ...districtMissing, ...addressMissing, ...optionMissing, ...agencyMissing, ...(found.missing ?? []), ...who.missing],
    save: isNew ? found.save ?? null : null,
  };
}
