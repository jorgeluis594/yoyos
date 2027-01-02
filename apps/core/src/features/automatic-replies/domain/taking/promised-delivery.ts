import { foldedPlaceName } from "@shared/place-name";
import type { DistrictCode } from "@shared/locations";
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

/**
 * The amount the buyer was told for a delivery, which is kept once they paid: the one of the list they touched (none when it said no amounts);
 * without a touch, the one the order holds, else the last a message said. Only what Yoyos stored counts, never the buyer's words.
 */
export function promisedRate(data: TakenData, order: OrderAggregate | null, messages: readonly TakingMessage[], row: DeliveryRow,
  districtCode: DistrictCode): PromisedRate | null {
  const of = (rows: readonly QuotedRow[] | undefined) => rows?.find((quoted) => same(quoted, row) && quoted.districtCode === districtCode) ?? null;
  const { chosen } = data;
  if (chosen && same(chosen, row)) return of(messages.find((message) => message.id === chosen.replyId)?.content.quoted);
  const saved = order?.delivery;
  if (saved && saved.method !== "store" && saved.destination.districtCode === districtCode
    && same({ optionId: saved.pricing.optionId, agencyId: saved.method === "agency" ? saved.agency.id : null }, row)) {
    return { rateId: saved.pricing.rateId, price: order.deliveryCost, freeDelivery: order.discounts?.freeDelivery ?? null };
  }
  return messages.filter(counts).map((message) => of(message.content.quoted)).findLast((quoted) => quoted !== null) ?? null;
}

/** A delivery the store offers now: a home option, or an agency with every option that offers it. */
export type OfferedDelivery = Readonly<{ agencyId: DeliveryAgencyId | null; optionIds: readonly DeliveryOptionId[]; name: string }>;

/**
 * The delivery the buyer means, of the current district and way of delivery: "gone" when the store no longer offers it, so nothing else may take
 * its place; null when they mean none in particular or a new one.
 */
export function meantDelivery(data: TakenData, order: OrderAggregate | null, messages: readonly TakingMessage[], offered: readonly OfferedDelivery[],
  method: "home" | "agency", districtCode: DistrictCode): DeliveryRow | "gone" | null {
  const ofMethod = (row: DeliveryRow) => (row.agencyId !== null) === (method === "agency");
  const stillOffered = (row: DeliveryRow | null) => {
    if (!row || !ofMethod(row)) return null;
    return offered.some(({ agencyId, optionIds }) => agencyId === row.agencyId && optionIds.includes(row.optionId)) ? row : "gone";
  };
  const { chosen, agencyWords } = data;
  if (chosen) return stillOffered(chosen);
  const sent = messages.filter(counts);
  if (method === "agency" && agencyWords) {
    const words = foldedPlaceName(agencyWords);
    const named = (name: string) => foldedPlaceName(name).includes(words);
    const told = sent.some((message) => message.content.list?.offers.some((offer) => offer.agencyId !== null && named(offer.name)));
    return told && !offered.some(({ name }) => named(name)) ? "gone" : null;
  }
  const saved = order?.delivery;
  const held = saved && saved.method !== "store" && saved.destination.districtCode === districtCode
    ? { optionId: saved.pricing.optionId, agencyId: saved.method === "agency" ? saved.agency.id : null } : null;
  if (held && ofMethod(held)) return stillOffered(held);
  const only = sent.findLast((message) => !message.content.list && message.content.quoted?.length === 1)?.content.quoted?.[0];
  return stillOffered(only?.districtCode === districtCode ? only : null);
}
