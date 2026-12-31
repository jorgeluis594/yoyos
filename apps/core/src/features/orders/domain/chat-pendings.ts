import { z } from "zod";
import { currencies, type Money } from "@shared/money";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { messageOpenIntervals, type MessageOpenInterval } from "@core/src/features/orders/domain/message-order";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import type { OrderId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import { doubtReasonSchema, type DoubtReason } from "@core/src/features/orders/domain/reader/decision";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** A chat keeps at most this many pendings; the schema rejects more. */
export const maxChatPendings = 10;
/** A doubtful pending keeps at most this many candidate products. */
export const maxPendingCandidates = 4;

export type { ChatPendingId };
export type AskId = string & { readonly __brand: "AskId" };
/** Set by «Preguntar» that saves. Its id makes the retry idempotent; its time decides which one a message replaces. */
export type PendingAsk = Readonly<{ id: AskId; pendingId: ChatPendingId; at: Date }>;
/** (c) A photo or text that asks for a product core does not recognize. */
export type UnrecognizedSubject = Readonly<{ kind: "unrecognized"; source: "photo" | "text"; asked: PendingAsk | null }>;
export type PendingSubject = RecognizedSubject | UnrecognizedSubject;
export type RecognizedSubject =
  /** (a) A product named without its full variant. */
  | Readonly<{ kind: "variant"; productId: ProductId }>
  /** (b) A doubtful product: one to `maxPendingCandidates` candidates. */
  | Readonly<{ kind: "product"; candidates: readonly [ProductId, ...ProductId[]] }>;
/** forQuantity: the units the buyer stated the price for; the unit-or-lot basis is judged with it, never with a later partial assignment. */
export type PendingPrice = Readonly<{ amount: Money; per: "unit" | "lot" | "not_explicit"; forQuantity: PositiveInteger }>;
export type ChatPending = Readonly<{
  id: ChatPendingId;
  subject: PendingSubject;
  /** Catalog attribute names and values already given; never the buyer's words. */
  known: Readonly<Record<string, string>>;
  quantity: PositiveInteger;
  price: PendingPrice | null;
  /** The order the pending belongs to and when it joined it; null before any open order. */
  order: Readonly<{ orderId: OrderId; attachedAt: Date }> | null;
  lastChangedAt: Date;
  sourceMessageId: ChatMessageId;
  /** The buyer's request this pending comes from: its own id at creation, copied to the parts a split creates. A lot price belongs to one request. */
  requestId: ChatPendingId;
  /** Why the pending is in doubt, or null. A doubt makes the pending a «Por resolver» point. */
  doubt: Readonly<{ reason: DoubtReason }> | null;
  /** Set at creation and whenever a doubt is set. */
  pointSince: Date;
  /** The point is acknowledged when `acknowledgedAt >= pointSince`. */
  acknowledgedAt: Date | null;
  /** Options the buyer asked a value of that is not sold, as the catalog names them (null: the product has no such option). While there is one, no other value adds the pending. */
  refusedOptions?: RefusedOptions;
}>;
export type RefusedOptions = readonly [string | null, ...(string | null)[]];
/**
 * A pending the `ChatPendings` JSON, the snapshots of `OrderMessage` and the photo memory can hold, and the only kind the reader sees.
 * An unrecognized one lives in its own table, so writing it to any of those does not compile.
 */
export type StoredChatPending = ChatPending & Readonly<{ subject: RecognizedSubject }>;
export type StoredChatPendings = Readonly<{ pendings: readonly StoredChatPending[]; readyRemembered: boolean }>;
export const isRecognized = (pending: ChatPending): pending is StoredChatPending => pending.subject.kind !== "unrecognized";
export const recognizedPendings = (pendings: readonly ChatPending[]): readonly StoredChatPending[] => pendings.filter(isRecognized);
/** What the last photo the chat processed left, while it still counts as the photo just sent. */
export type PhotoLeft =
  | Readonly<{ kind: "pending"; pendingId: ChatPendingId }>
  | Readonly<{ kind: "item"; orderId: OrderId; variantId: VariantId; quantity: PositiveInteger }>;
/** The last processed incoming message was a photo (or failed, which counts as a photo that left nothing). Null after a read text. */
export type LastIncomingPhoto = Readonly<{
  /** Null when the photo does not count as the photo just sent: no single shown product, right after another photo, or it left nothing. */
  left: PhotoLeft | null;
}>;
export type ChatPendings = Readonly<{ pendings: readonly ChatPending[]; readyRemembered: boolean }>;

/** What pendingLife reads: the chat's order target (locked or not, same shape) and, when an orderless pending exists, the chat orders that may have opened since the oldest orderless change. */
export type PendingLifeFacts = Readonly<{ target: ChatOrderTarget; openedSince: readonly OrderAggregate[]; closing: OrderClosing;
  /** The chat's orders that only their document closes. */
  documentClosedOrderIds: ReadonlySet<OrderId> }>;
export type PendingLife<Pending extends ChatPending = ChatPending> = Readonly<{
  alive: readonly Pending[];
  ended: readonly Readonly<{ id: ChatPendingId; reason: "order_closed" | "expired" }>[];
  /** Attached pendings of an order its document closes, neither alive nor ended: not shown, answered or read, and every save keeps them. */
  held: readonly Pending[];
}>;

const uuid = z.uuid();
const pendingId = uuid.transform((value) => value as ChatPendingId);
const productId = uuid.transform((value) => value as ProductId);
const positiveInteger = z.number().int().min(1).transform((value) => value as PositiveInteger);
const date = z.iso.datetime().transform((value) => new Date(value));
const money = z.strictObject({ amount: z.number().finite().positive(), currency: z.enum(currencies) });
const candidates = z.array(productId).min(1).max(maxPendingCandidates) as unknown as z.ZodType<readonly [ProductId, ...ProductId[]]>;
const refusedOptions = z.array(z.string().min(1).nullable()).min(1) as unknown as z.ZodType<RefusedOptions>;

const variantSubject = z.strictObject({ kind: z.literal("variant"), productId });
const productSubject = z.strictObject({ kind: z.literal("product"), candidates });
const pendingFields = {
  id: pendingId,
  known: z.record(z.string().min(1), z.string().min(1)),
  quantity: positiveInteger,
  price: z.strictObject({ amount: money, per: z.enum(["unit", "lot", "not_explicit"]), forQuantity: positiveInteger }).nullable(),
  order: z.strictObject({ orderId: uuid.transform((value) => value as OrderId), attachedAt: date }).nullable(),
  lastChangedAt: date,
  sourceMessageId: uuid.transform((value) => value as ChatMessageId),
  requestId: pendingId,
  doubt: z.strictObject({ reason: doubtReasonSchema }).nullable(),
  pointSince: date,
  acknowledgedAt: date.nullable(),
  refusedOptions: refusedOptions.optional(),
};
const pendingSchema = z.strictObject({ ...pendingFields, subject: z.discriminatedUnion("kind", [variantSubject, productSubject]) });
const ask = z.strictObject({ id: uuid.transform((value) => value as AskId), pendingId, at: date });
const anyPendingSchema = z.strictObject({ ...pendingFields, subject: z.discriminatedUnion("kind",
  [variantSubject, productSubject, z.strictObject({ kind: z.literal("unrecognized"), source: z.enum(["photo", "text"]), asked: ask.nullable() })]) });

/** The photo memory column of `ChatPendings`. */
export const lastIncomingPhotoSchema: z.ZodType<LastIncomingPhoto> = z.strictObject({
  left: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("pending"), pendingId }),
    z.strictObject({ kind: z.literal("item"), orderId: uuid.transform((value) => value as OrderId), variantId: uuid.transform((value) => value as VariantId), quantity: z.number().int().min(1).max(99).transform((value) => value as PositiveInteger) }),
  ]).nullable(),
});

/** A set of pendings as `OrderMessage.pendingsBefore/After` store it. */
export const pendingsSnapshotSchema: z.ZodType<readonly StoredChatPending[]> = z.array(pendingSchema).max(maxChatPendings);

/** The pendings a `PendingResolution` stores before and after, of the three subjects. */
export const resolutionPendingsSchema: z.ZodType<readonly ChatPending[]> = z.array(anyPendingSchema).max(maxChatPendings);

/** Validates the pendings JSON on write and on read (dates as ISO strings); a stored mismatch is `INVALID_STORED_DATA`. */
export const chatPendingsSchema: z.ZodType<StoredChatPendings> = z.strictObject({
  pendings: z.array(pendingSchema).max(maxChatPendings),
  readyRemembered: z.boolean(),
});

/**
 * Decides each pending on its own, from the chat's order target and the orders that opened since its last change.
 * An attached pending lives while its order stays the open target and no payment was created after it joined; when only a document closes its order it is held.
 * An orderless pending joins the first interval that opens strictly after its last change, within its `ttlMs`, and otherwise expires.
 */
export function pendingLife<Pending extends ChatPending>(pendings: Readonly<{ pendings: readonly Pending[]; readyRemembered?: boolean }>, facts: PendingLifeFacts, now: Date, ttlMs: number): PendingLife<Pending> {
  const intervals = openIntervalsByOrder(facts);
  const alive: Pending[] = [];
  const ended: Array<PendingLife["ended"][number]> = [];
  const held: Pending[] = [];
  for (const pending of pendings.pendings) {
    const order = pending.order ?? joinedOrder(pending, intervals, ttlMs);
    if (!order && now.getTime() >= pending.lastChangedAt.getTime() + ttlMs) ended.push({ id: pending.id, reason: "expired" });
    else if (!order) alive.push(pending);
    else if (attachedAlive(order, facts.target, intervals)) alive.push({ ...pending, order });
    else if (facts.documentClosedOrderIds.has(order.orderId)) held.push({ ...pending, order });
    else ended.push({ id: pending.id, reason: "order_closed" });
  }
  return { alive, ended, held };
}

type OrderIntervals = ReadonlyMap<OrderId, readonly MessageOpenInterval[]>;

function openIntervalsByOrder(facts: PendingLifeFacts): OrderIntervals {
  const orders = new Map<OrderId, OrderAggregate>(facts.openedSince.map((order) => [order.id, order]));
  if (facts.target.kind === "open") orders.set(facts.target.order.id, facts.target.order);
  return new Map([...orders].map(([orderId, order]) => [orderId, order.chatId ? messageOpenIntervals(order, order.chatId, facts.closing) : []]));
}

/** The order an orderless pending joined by derivation: the earliest interval to start after its last change, if within its lifetime. */
function joinedOrder(pending: ChatPending, intervals: OrderIntervals, ttlMs: number): ChatPending["order"] {
  let joined: ChatPending["order"] = null;
  for (const [orderId, spans] of intervals) {
    for (const span of spans) {
      if (span.from.getTime() <= pending.lastChangedAt.getTime()) continue;
      if (!joined || span.from.getTime() < joined.attachedAt.getTime()) joined = { orderId, attachedAt: span.from };
    }
  }
  return joined && joined.attachedAt.getTime() <= pending.lastChangedAt.getTime() + ttlMs ? joined : null;
}

function attachedAlive(order: NonNullable<ChatPending["order"]>, target: ChatOrderTarget, intervals: OrderIntervals): boolean {
  if (target.kind !== "open" || target.order.id !== order.orderId) return false;
  return (intervals.get(order.orderId) ?? []).some((span) => span.until === null && span.from.getTime() <= order.attachedAt.getTime());
}

/**
 * The set a save writes: the live pendings and the held ones, within `maxChatPendings`. Past it the least recently changed held ones end first;
 * the live ones already follow their own limit.
 */
export function keepHeld<Pending extends ChatPending>(live: readonly Pending[], held: readonly Pending[]): Readonly<{ pendings: readonly Pending[]; ended: readonly ChatPendingId[] }> {
  const byAge = [...held].sort((a, b) => a.lastChangedAt.getTime() - b.lastChangedAt.getTime());
  const over = Math.max(0, Math.min(byAge.length, live.length + held.length - maxChatPendings));
  const ended = new Set(byAge.slice(0, over).map(({ id }) => id));
  return { pendings: [...live, ...held.filter(({ id }) => !ended.has(id))], ended: [...ended] };
}

/** The orders whose pendings only a document can be holding: what `documentClosedOrderIds` is read for. Only the `dispatch` rule holds any. */
export function ordersThatMayHold(pendings: readonly ChatPending[], target: ChatOrderTarget, openedSince: readonly OrderAggregate[], closing: OrderClosing): readonly OrderId[] {
  if (closing !== "dispatch") return [];
  const open = target.kind === "open" ? target.order.id : null;
  const attached = pendings.flatMap(({ order }) => (order ? [order.orderId] : []));
  const derived = pendings.some(({ order }) => !order) ? openedSince.map(({ id }) => id) : [];
  return [...new Set([...attached, ...derived])].filter((id) => id !== open);
}
