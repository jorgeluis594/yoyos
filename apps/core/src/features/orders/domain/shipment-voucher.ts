import { addDays, salesCalendarDay } from "@shared/orders-date";
import type { DispatchDate } from "@shared/dispatch-date";
import type { OrderId } from "@core/src/features/orders/domain/order";

/** What the decision needs of the voucher a courier hands over for a package, whatever the courier. */
export type ShipmentVoucher = Readonly<{ courierCode: string; number: string; issuedOn: DispatchDate;
  /** Of who collects the package, as are the name and the agency it goes to. */
  document: string | null; name: string | null; agency: string | null }>;
/** `incomplete`: a voucher of the courier whose number or date cannot be read, or whose date is still to come. */
export type VoucherReading = Readonly<{ kind: "not_voucher" }> | Readonly<{ kind: "incomplete"; courierCode: string }>
  | Readonly<{ kind: "read"; voucher: ShipmentVoucher }>;
export type VoucherReader = (text: string) => VoucherReading;
/** The reader of one courier's vouchers, named by the courier's code in the catalog. */
export type CourierVoucherReader = Readonly<{ courierCode: string; read: VoucherReader }>;

const maxVoucherNumber = 40;

/** What the text of a photo says to the first reader that takes it for its courier's voucher, read on the day `today`. */
export function voucherOf(text: string, readers: readonly CourierVoucherReader[], today: DispatchDate): VoucherReading {
  for (const reader of readers) {
    const reading = reader.read(text);
    // A longer number than an order keeps, or a day that has not come, was not read well. A later date would also move the days in which an
    // order marked by hand counts, and ship another one.
    if (reading.kind === "read" && (reading.voucher.number.length > maxVoucherNumber || reading.voucher.issuedOn > today)) return { kind: "incomplete", courierCode: reader.courierCode };
    if (reading.kind !== "not_voucher") return reading;
  }
  return { kind: "not_voucher" };
}

export type VoucherOrder = Readonly<{
  id: OrderId; createdAt: Date; cancelled: boolean;
  /** Has a confirmed payment. */
  paid: boolean;
  /** `none` while no delivery is chosen; an agency of a courier, or anything else. */
  delivery: Readonly<{ kind: "none" }> | Readonly<{ kind: "other" }>
    | Readonly<{ kind: "agency"; courierCode: string; agencyId: string; document: string; name: string }>;
  /** When it was sent or, if it never was, delivered; null while neither. */
  markedAt: Date | null;
  /** A voucher already marked it. */
  hasVoucher: boolean;
  /** An order of the chat that waits to be sent to an agency of this courier: the one a doubt speaks of. */
  waiting: boolean;
}>;

export type VoucherFacts = Readonly<{
  /** The number already marked an order, whichever. */
  numberUsed: boolean;
  /** The agencies of the courier with the name the voucher gives; none when it gives no name or no agency has it. Several may share one. */
  agencyIds: readonly string[];
  /** How many days before the voucher's date an order marked by hand may have been sent with it. */
  sentBeforeDays: number;
}>;

/** Why nothing was marked; the seller is told each reason at most once per order. */
export const shipmentDoubtReasons = ["unreadable", "several", "no_match", "unpaid", "short_stock"] as const;
export type ShipmentDoubtReason = (typeof shipmentDoubtReasons)[number];
/** A reason as `Order.toldDoubts` keeps it: the prefix tells it apart from the doubts of other origins. */
export type ToldShipmentDoubt = `voucher_${ShipmentDoubtReason}`;

export type ShipmentDecision =
  | Readonly<{ kind: "nothing" }>
  | Readonly<{ kind: "ship"; orderId: OrderId }>
  | Readonly<{ kind: "doubt"; orderId: OrderId; reason: ShipmentDoubtReason }>;

const words = (name: string): readonly string[] => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A name as it is compared: without case, accents or punctuation. */
export const comparableName = (name: string): string => words(name).join(" ");
/** A document as it is compared: without spaces, punctuation or case. The search of orders by document compares it the same way. */
export const comparableDocument = (document: string) => document.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();

/** The words of the shorter name are all in the longer one, in any order: a voucher may print the full legal name. */
function namesAgree(one: string, other: string): boolean {
  const [shorter, longer] = [words(one), words(other)].sort((a, b) => a.length - b.length) as [readonly string[], readonly string[]];
  return shorter.length > 0 && shorter.every((word) => longer.includes(word));
}
const sameName = (one: string, other: string) => namesAgree(one, other) && Math.min(words(one).length, words(other).length) >= 2;
const sameDocument = (one: string, other: string) => comparableDocument(one) === comparableDocument(other);

/**
 * The orders the voucher could be from: not cancelled, for an agency of its courier or without delivery, created by the voucher's day, with
 * nothing of theirs contradicting its document or agency, and either not sent or marked by hand from some days before it.
 */
export function candidatesOf(voucher: ShipmentVoucher, orders: readonly VoucherOrder[], { agencyIds, sentBeforeDays }: Omit<VoucherFacts, "numberUsed">): readonly VoucherOrder[] {
  const since = addDays(voucher.issuedOn, -sentBeforeDays);
  return orders.filter((order) => {
    const { delivery } = order;
    if (order.cancelled || delivery.kind === "other" || salesCalendarDay(order.createdAt) > voucher.issuedOn) return false;
    if (delivery.kind === "agency" && (delivery.courierCode !== voucher.courierCode
      || (voucher.document !== null && !sameDocument(voucher.document, delivery.document))
      || (agencyIds.length > 0 && !agencyIds.includes(delivery.agencyId)))) return false;
    return order.markedAt === null || (!order.hasVoucher && salesCalendarDay(order.markedAt) >= since);
  });
}

/** The voucher has what ties it to this order and nothing that can be read contradicts it. */
function matches(voucher: ShipmentVoucher, { delivery }: VoucherOrder, agencyIds: readonly string[]): boolean {
  if (delivery.kind !== "agency") return false;
  if (voucher.name !== null && !namesAgree(voucher.name, delivery.name)) return false;
  // A document that differs already left the order out of the candidates. Without one, the agency ties the order only when one has that name.
  return voucher.document !== null || (voucher.name !== null && sameName(voucher.name, delivery.name) && agencyIds.length === 1 && agencyIds[0] === delivery.agencyId);
}

const latestWaiting = (orders: readonly VoucherOrder[]) => orders.filter((order) => order.waiting)
  .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id))[0];

/**
 * The first rule that applies. `orders` are the buyer's; a doubt names the latest one of the chat that waits, and without any there is
 * nothing left to say. Stock is checked by whoever ships.
 */
export function decideShipment(reading: Exclude<VoucherReading, { kind: "not_voucher" }>, orders: readonly VoucherOrder[], facts: VoucherFacts): ShipmentDecision {
  const waiting = latestWaiting(orders);
  const doubt = (reason: ShipmentDoubtReason): ShipmentDecision => (waiting ? { kind: "doubt", orderId: waiting.id, reason } : { kind: "nothing" });
  if (reading.kind === "incomplete") return doubt("unreadable");
  if (facts.numberUsed) return { kind: "nothing" };
  const [only, ...others] = candidatesOf(reading.voucher, orders, facts);
  if (!only) return doubt("no_match");
  if (others.length > 0) return doubt("several");
  if (only.markedAt !== null) return { kind: "nothing" };
  if (!matches(reading.voucher, only, facts.agencyIds)) return doubt("no_match");
  return only.paid ? { kind: "ship", orderId: only.id } : { kind: "doubt", orderId: only.id, reason: "unpaid" };
}
