import type { DistrictCode } from "@shared/locations";
import { agenciesNamed } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import type { TakingMessage } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import type { DeliveryRow, QuotedRow } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";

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

/** A delivery the store offers now: a home option, or an agency, shown under `optionId` and offered by every one of `optionIds`. */
export type OfferedDelivery = Readonly<{ agencyId: DeliveryAgencyId | null; optionId: DeliveryOptionId; optionIds: readonly DeliveryOptionId[];
  name: string; address: string; location: Readonly<{ district: string; province: string }> }>;
type Place = OfferedDelivery["location"];

/** The rows the messages of a district told the buyer, oldest first: those of a list, or the one of a single total. */
function toldRows(sent: readonly TakingMessage[], districtCode: DistrictCode) {
  return sent.filter(({ content }) => (districtOfMessage(content) ?? districtCode) === districtCode).flatMap(({ content }) => {
    const { list, destination, quoted } = content;
    if (list) return list.offers.map(({ optionId, agencyId, name, address }) =>
      ({ optionId, agencyId, name, address: address ?? "", widened: list.widened !== null, single: false }));
    const row = quoted?.length === 1 ? quoted[0]! : null;
    if (!row) return [];
    const agency = destination?.method === "agency" ? destination : null;
    return [{ optionId: row.optionId, agencyId: row.agencyId, name: agency?.name ?? "", address: agency?.address ?? "", widened: false, single: true }];
  });
}

/** What the buyer's words are searched in: what is offered now, and what they were told that no longer is. */
function searchedAgencies(offered: readonly OfferedDelivery[], told: ReturnType<typeof toldRows>, place: Place) {
  const gone = told.filter(({ agencyId }) => !offered.some((agency) => agency.agencyId === agencyId))
    .map(({ agencyId, name, address, widened }) => ({ agencyId, name, address, location: widened ? { district: "", province: "" } : place }));
  return [...offered, ...new Map(gone.map((agency) => [agency.agencyId, agency])).values()];
}

/**
 * The delivery a buyer who paid, or whose chat the seller took back, means in the current district and way of delivery. "none" saves nothing: what
 * they chose is not clear, or no longer offered, and nothing takes its place. "not_chosen" saves nothing either, because they chose none yet.
 *
 * 1. Words that fit exactly one agency: that one.
 * 2. Words that fit several: the touched one if it is among them, else none.
 * 3. Words that fit none: the touched one, else it is not clear. No words: the touched one, else the one the order holds, else the only one a
 *    message told.
 * 4. The row that comes out counts only while it is offered.
 * 5. The only one offered is taken without being asked only when nothing was told and the order holds none.
 */
export function meantDelivery(data: TakenData, order: OrderAggregate | null, messages: readonly TakingMessage[], offered: readonly OfferedDelivery[],
  method: "home" | "agency", districtCode: DistrictCode, place: Place): DeliveryRow | "none" | "not_chosen" {
  const ofMethod = <Row extends DeliveryRow>(row: Row | null | undefined) => row && (row.agencyId !== null) === (method === "agency") ? row : null;
  const told = toldRows(messages.filter(counts), districtCode).filter((row) => ofMethod(row));
  const touched = ofMethod(touchedRow(data, messages, districtCode));
  const saved = order?.delivery;
  const held = saved && saved.method !== "store" && saved.destination.districtCode === districtCode
    ? ofMethod({ optionId: saved.pricing.optionId, agencyId: saved.method === "agency" ? saved.agency.id : null }) : null;
  const words = method === "agency" ? data.agencyWords : null;
  const named = words ? agenciesNamed(searchedAgencies(offered, told, place), words).map(({ agencyId }) => agencyId) : [];
  let row: DeliveryRow | null | undefined;
  if (named.length > 1) row = touched && named.includes(touched.agencyId) ? touched : null;
  else if (named.length === 1) {
    const isNamed = (candidate: DeliveryRow | null) => candidate?.agencyId === named[0];
    row = [touched, held].find(isNamed) ?? told.findLast(isNamed) ?? offered.find(isNamed);
  } else if (words) row = touched;
  else row = touched ?? held ?? told.findLast(({ single }) => single) ?? (told.length === 0 && offered.length === 1 ? offered[0] : null);
  if (!row) return words ? "none" : "not_chosen";
  if (!offered.some(({ agencyId, optionIds }) => agencyId === row.agencyId && optionIds.includes(row.optionId))) return "none";
  return { optionId: row.optionId, agencyId: row.agencyId };
}
