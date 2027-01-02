import type { DistrictCode } from "@shared/locations";
import { agenciesNamed } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import type { TakingMessage } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import type { QuotedRow } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

/** A delivery the buyer can mean: a home option, or an agency of an option. */
export type DeliveryRow = Pick<QuotedRow, "optionId" | "agencyId">;
export type PromisedRate = Pick<QuotedRow, "rateId" | "price" | "freeDelivery">;

const counts = (message: TakingMessage) => message.state === "sent" || message.state === "in_doubt";
const same = (one: DeliveryRow, other: DeliveryRow) => one.optionId === other.optionId && one.agencyId === other.agencyId;
/** The district a list or a single total was made for; undefined when the message says neither. */
const districtOfMessage = (content: TakingMessage["content"] | undefined) => content?.list?.districtCode ?? content?.quoted?.[0]?.districtCode;

/** The row the buyer touched, unless its list is known to be of another district. */
function touchedRow({ chosen }: TakenData, messages: readonly TakingMessage[], districtCode: DistrictCode): TakenData["chosen"] {
  const listed = districtOfMessage(messages.find((message) => message.id === chosen?.replyId)?.content);
  return listed === undefined || listed === districtCode ? chosen : null;
}

/**
 * The amount the buyer was told for a delivery, which is kept once they paid: after a touch the newest one said from the touched list on (none
 * when it said no amounts); without one, the one the order holds, else the last a message said. Only what Yoyos stored counts.
 */
export function promisedRate(data: TakenData, order: OrderAggregate | null, messages: readonly TakingMessage[], row: DeliveryRow,
  districtCode: DistrictCode): PromisedRate | null {
  const lastSaid = (said: readonly TakingMessage[]) => said.filter(counts)
    .map((message) => message.content.quoted?.find((quoted) => same(quoted, row) && quoted.districtCode === districtCode))
    .findLast((quoted) => quoted !== undefined) ?? null;
  const touched = touchedRow(data, messages, districtCode);
  if (touched && same(touched, row)) {
    const from = messages.findIndex((message) => message.id === touched.replyId);
    return from < 0 ? null : lastSaid(messages.slice(from));
  }
  const saved = order?.delivery;
  if (saved && saved.method !== "store" && saved.destination.districtCode === districtCode
    && same({ optionId: saved.pricing.optionId, agencyId: saved.method === "agency" ? saved.agency.id : null }, row)) {
    return { rateId: saved.pricing.rateId, price: order.deliveryCost, freeDelivery: order.discounts?.freeDelivery ?? null };
  }
  return lastSaid(messages);
}

/** A delivery the store offers now: a home option, or an agency with every option that offers it and what its name is searched in. */
export type OfferedDelivery = Readonly<{ agencyId: DeliveryAgencyId | null; optionIds: readonly DeliveryOptionId[]; name: string; address: string;
  location: Readonly<{ district: string; province: string }> }>;

/** The agencies the messages of a district named, in a list or in a single total. */
function toldAgencies(sent: readonly TakingMessage[], districtCode: DistrictCode) {
  const nowhere = { district: "", province: "" };
  const told = sent.filter(({ content }) => (districtOfMessage(content) ?? districtCode) === districtCode).flatMap(({ content }) => {
    const { list, destination, quoted } = content;
    if (list) return list.offers.flatMap(({ optionId, agencyId, name, address }) => agencyId ? [{ optionId, agencyId, name, address: address ?? "", location: nowhere }] : []);
    const row = quoted?.length === 1 ? quoted[0]! : null;
    return row?.agencyId && destination?.method === "agency"
      ? [{ optionId: row.optionId, agencyId: row.agencyId, name: destination.name, address: destination.address, location: nowhere }] : [];
  });
  return [...new Map(told.map((agency) => [agency.agencyId, agency])).values()];
}

/**
 * The delivery the buyer means, of the current district and way of delivery: "gone" when the store no longer offers it, so nothing else may take
 * its place; null when they mean none in particular or a new one.
 */
export function meantDelivery(data: TakenData, order: OrderAggregate | null, messages: readonly TakingMessage[], offered: readonly OfferedDelivery[],
  method: "home" | "agency", districtCode: DistrictCode): DeliveryRow | "gone" | null {
  const ofMethod = <Row extends DeliveryRow>(row: Row | null | undefined) => row && (row.agencyId !== null) === (method === "agency") ? row : null;
  const isOffered = (row: DeliveryRow) => offered.some(({ agencyId, optionIds }) => agencyId === row.agencyId && optionIds.includes(row.optionId));
  const stillOffered = (row: DeliveryRow | null) => row && !isOffered(row) ? "gone" : row;
  const sent = messages.filter(counts);
  const touched = ofMethod(touchedRow(data, messages, districtCode));
  if (method === "agency" && data.agencyWords) {
    const told = toldAgencies(sent, districtCode);
    const toldNamed = agenciesNamed(told, data.agencyWords);
    if (toldNamed.length === 1) return stillOffered(toldNamed[0]!);
    const offeredNamed = agenciesNamed(offered, data.agencyWords);
    if (offeredNamed.length === 1) return null;
    if (touched) return stillOffered(touched);
    // Words that name nobody may be of one that is no longer there.
    return toldNamed.length + offeredNamed.length === 0 && !told.every(isOffered) ? "gone" : null;
  }
  const saved = order?.delivery;
  const held = saved && saved.method !== "store" && saved.destination.districtCode === districtCode
    ? ofMethod({ optionId: saved.pricing.optionId, agencyId: saved.method === "agency" ? saved.agency.id : null }) : null;
  const only = sent.findLast((message) => !message.content.list && message.content.quoted?.length === 1)?.content.quoted?.[0];
  return stillOffered(touched ?? held ?? ofMethod(only?.districtCode === districtCode ? only : null));
}
