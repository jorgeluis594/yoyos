import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ChatMessageOutcome, ChatMessageOutcomes, OfferedOption, PaymentOrder } from "@core/src/features/orders/domain/chat-message-outcome";
import type { SuggestedQuestion } from "@core/src/features/orders/domain/suggested-question";
import type { NoticeDecision, ReplyNotice } from "@core/src/features/orders/domain/notice-decision";

/**
 * Every kind a seller notice has, including the ones whose data fields arrive with the staged reader (`not_applied`, `product_not_available`,
 * `variant_for_several_pendings`, `ready_with_pendings`, `payment_request`, `order_changed_after_link`). Evals name the expected notice with these kinds.
 */
export const sellerNoticeKinds = [
  "not_identified", "not_clear", "variant_missing", "variant_not_available", "asked_variant_not_found", "quantity_above_limit", "unclear_item", "unnamed_add", "variant_only",
  "image_with_request", "no_open_order", "failed", "order_closed", "several_problems", "only_item_kept", "ready", "new_order",
  "not_applied", "product_not_available", "variant_for_several_pendings", "ready_with_pendings", "payment_request", "order_changed_after_link",
  // Only of a message with a turn of the automatic replies.
  "reply_not_sent", "lower_price", "payment_reported", "needs_answer", "short_stock", "without_stock",
  // Only while Yoyos takes the order of a chat.
  "capture_to_review", "capture_without_order", "photo_unknown", "order_after_capture",
  // Only of a buyer's words about having their order.
  "delivery_unclear", "delivery_short_stock",
  // Only of the seller's voucher photo.
  "voucher_unclear", "shipment_unpaid", "shipment_short_stock",
] as const;
export type SellerNoticeKind = (typeof sellerNoticeKinds)[number];

type NewOrderNote = Readonly<{ newOrderId: OrderId | null }>;
/**
 * What an urgent notice may carry besides its own data: the sentence that the order changed after the link was taken (on a confirmed or
 * paid order, `alsoChangedOrderId` takes its place) and the suggested question of the first problem. Absent unless the message called for them.
 */
export type NoticeSuffixes = Readonly<{ changedAfterLink?: true; question?: SuggestedQuestion }>;
type ProblemNotice =
  | Readonly<{ kind: "not_identified"; source: "photo" | "text" }>
  | Readonly<{ kind: "not_clear" | "asked_variant_not_found"; productIds: readonly ProductId[] }>
  | Readonly<{ kind: "variant_missing" | "quantity_above_limit"; productId: ProductId }>
  | Readonly<{ kind: "variant_not_available"; productId: ProductId; offered?: OfferedOption }>
  | Readonly<{ kind: "unclear_item"; orderId: OrderId | null; namedItem: boolean; namedProductId: ProductId | null }>
  | Readonly<{ kind: "unnamed_add" | "variant_only" | "image_with_request" | "no_open_order" | "failed" }>
  | Readonly<{ kind: "order_closed"; orderId: OrderId }>
  | Readonly<{ kind: "not_applied"; orderId: OrderId | null }>
  | Readonly<{ kind: "product_not_available"; productId: ProductId | null; reason: "not_sold" | "hidden" }>
  /** `productIds` and `unnamed` are the pendings left, named like the ones of a «listo» with pendings. */
  | Readonly<{ kind: "payment_request"; order: PaymentOrder; productIds: readonly ProductId[]; unnamed: number }>
  /** `unnamed` counts the pendings the product list cannot name (doubtful product); a deleted product is counted by the texts. */
  | Readonly<{ kind: "variant_for_several_pendings"; productIds: readonly ProductId[]; unnamed: number }>
  /** `productIds` are up to three distinct identified products; the other `problemCount - productIds.length` problems are counted. */
  | Readonly<{ kind: "several_problems"; problemCount: number; productIds: readonly ProductId[] }>;

/** The one notice of a message. Ids only: product names and order numbers come with the texts. `alsoWrote`: something else applied too. */
export type SellerNotice = NoticeOfKind & Readonly<{ alsoWrote?: true; alsoChangedOrderId?: OrderId }>;
type NoticeOfKind =
  | ReplyNotice
  | (ProblemNotice & NewOrderNote & NoticeSuffixes)
  | Readonly<{ kind: "order_changed_after_link"; orderId: OrderId; afterCommitment?: true }>
  | Readonly<{ kind: "only_item_kept" | "ready"; orderId: OrderId }>
  | Readonly<{ kind: "ready_with_pendings"; orderId: OrderId | null; productIds: readonly ProductId[]; unnamed: number }> & NoticeSuffixes
  | Readonly<{ kind: "new_order"; orderId: OrderId; previousOrderId: OrderId }>
  | TakingNotice
  | (Readonly<{ kind: "delivery_unclear" }> & NoticeSuffixes)
  | (Readonly<{ kind: "delivery_short_stock"; orderId: OrderId; productId: ProductId | null }> & NoticeSuffixes)
  | (Readonly<{ kind: "voucher_unclear"; orderId: OrderId; courier: string }> & NoticeSuffixes)
  | (Readonly<{ kind: "shipment_unpaid"; orderId: OrderId }> & NoticeSuffixes)
  | (Readonly<{ kind: "shipment_short_stock"; orderId: OrderId; productId: ProductId | null }> & NoticeSuffixes);

/** A capture that left a product out or came before the delivery is one notice; `capture_without_order` with an order is of a cancelled one. */
type TakingNotice =
  | Readonly<{ kind: "capture_to_review"; orderId: OrderId; productIds: readonly ProductId[]; withoutDelivery: boolean }>
  | Readonly<{ kind: "capture_without_order"; orderId: OrderId | null }>
  | Readonly<{ kind: "photo_unknown" }>
  | Readonly<{ kind: "order_after_capture"; orderId: OrderId }>;

/** Who gets a notice: the session that registered the message, or everyone who attends chats when the provider brought it. */
export type NoticeRecipients = Readonly<{ kind: "session"; sessionId: string }> | Readonly<{ kind: "attending" }>;

/** A claimed notice: who gets it, the chat that groups it and the notice the outcomes call for. */
export type ClaimedNotice = Readonly<{ messageId: ChatMessageId; chatId: string; recipients: NoticeRecipients; notice: SellerNotice }>;

// The tuple and the union must list the same kinds: a kind added to one and not the other fails to compile.
type SameKinds = [SellerNotice["kind"]] extends [SellerNoticeKind] ? ([SellerNoticeKind] extends [SellerNotice["kind"]] ? true : never) : never;
export const sellerNoticeKindsMatch: SameKinds = true;

export type SellerNoticeTarget = Readonly<{ kind: "message" }> | Readonly<{ kind: "order"; orderId: OrderId }>;

const maxNamedProducts = 3;

function problemOf(outcome: ChatMessageOutcome): ProblemNotice | null {
  switch (outcome.kind) {
    case "not_identified": return outcome.silent ? null : { kind: "not_identified", source: outcome.source };
    case "not_clear": return outcome.silent ? null : { kind: "not_clear", productIds: outcome.productIds };
    case "variant_missing": case "quantity_above_limit": return { kind: outcome.kind, productId: outcome.productId };
    case "variant_not_available": return { kind: outcome.kind, productId: outcome.productId, ...(outcome.offered ? { offered: outcome.offered } : {}) };
    case "asked_variant_not_found": return { kind: outcome.kind, productIds: outcome.productIds };
    case "unclear_item": return { kind: "unclear_item", orderId: outcome.orderId, namedItem: outcome.namedItem, namedProductId: outcome.namedProductId };
    case "unnamed_add": case "variant_only": case "image_with_request": case "no_open_order": return { kind: outcome.kind };
    case "order_closed": return { kind: "order_closed", orderId: outcome.orderId };
    case "failed": return { kind: "failed" };
    case "reader_doubt": case "request_not_allowed": case "invalid_action": return { kind: "not_applied", orderId: outcome.orderId };
    case "payment_requested": return { kind: "payment_request", order: outcome.order, productIds: [...new Set(outcome.productIds)], unnamed: outcome.unnamed };
    case "product_not_available": return { kind: "product_not_available", productId: outcome.productId, reason: outcome.reason };
    case "variant_for_several_pendings": return { kind: "variant_for_several_pendings", productIds: [...new Set(outcome.productIds)], unnamed: outcome.unnamed };
    default: return null;
  }
}

function orderOutcome<K extends "ready" | "only_item_kept">(outcomes: ChatMessageOutcomes, kind: K) {
  return outcomes.find((outcome): outcome is Readonly<{ kind: K; orderId: OrderId }> => outcome.kind === kind);
}

function namedProductOf(problem: ProblemNotice): ProductId | null {
  if (problem.kind === "variant_missing" || problem.kind === "variant_not_available" || problem.kind === "quantity_above_limit") return problem.productId;
  if (problem.kind === "product_not_available") return problem.productId;
  return problem.kind === "unclear_item" ? problem.namedProductId : null;
}

function firstQuestion(outcomes: ChatMessageOutcomes): SuggestedQuestion | null {
  for (const outcome of outcomes) if (outcome.kind === "questions") return outcome.questions[0] ?? null;
  return null;
}

const isToldDoubt = (outcome: ChatMessageOutcome): outcome is Extract<ChatMessageOutcome, { kind: "delivery_doubt" }> => outcome.kind === "delivery_doubt" && outcome.told;

/** A doubt the seller has not heard of, about the buyer's words or about their voucher. */
const isToldShipmentDoubt = (outcome: ChatMessageOutcome): outcome is Extract<ChatMessageOutcome, { kind: "shipment_doubt" }> => outcome.kind === "shipment_doubt" && outcome.told;

function shipmentNotice({ orderId, reason, courier, productId }: Extract<ChatMessageOutcome, { kind: "shipment_doubt" }>): SellerNotice {
  if (reason === "unpaid") return { kind: "shipment_unpaid", orderId };
  return reason === "short_stock" ? { kind: "shipment_short_stock", orderId, productId: productId ?? null } : { kind: "voucher_unclear", orderId, courier };
}

const changeOf = (outcomes: ChatMessageOutcomes) =>
  outcomes.find((outcome): outcome is Extract<ChatMessageOutcome, { kind: "changed_after_link" }> => outcome.kind === "changed_after_link");

/** The notice of the problems or the pendings, with the question of the first problem and the changed-after-link sentence when the message has them. */
function withSuffixes<N extends SellerNotice>(notice: N, outcomes: ChatMessageOutcomes): N {
  const question = firstQuestion(outcomes);
  const changed = changeOf(outcomes);
  const change = !changed ? {} : changed.afterCommitment ? { alsoChangedOrderId: changed.orderId } : { changedAfterLink: true as const };
  return { ...notice, ...change, ...(question ? { question } : {}) };
}

/** A capture, a photo nobody knows and the order that follows a capture are about money: they go before anything else the message asked. */
function takingNoticeOf(outcomes: ChatMessageOutcomes): TakingNotice | null {
  for (const outcome of outcomes) {
    if (outcome.kind === "payment_captured") return outcome.leftOut.length > 0 || outcome.withoutDelivery
      ? { kind: "capture_to_review", orderId: outcome.orderId, productIds: outcome.leftOut, withoutDelivery: outcome.withoutDelivery } : null;
    if (outcome.kind === "capture_without_order") return { kind: outcome.kind, orderId: outcome.orderId };
    if (outcome.kind === "photo_unknown") return { kind: outcome.kind };
    if (outcome.kind === "order_after_capture") return { kind: outcome.kind, orderId: outcome.orderId };
  }
  return null;
}

/**
 * Chooses the single notice of a message, or null when the seller needs none. Precedence: problems (including «listo» with pendings and a
 * payment request) → a delivery in doubt → the order changed after the link → only item kept → ready → new order. `no_intent`, `not_sales`, `pending_*` and silent misses never notify.
 */
export function chooseSellerNotice(outcomes: ChatMessageOutcomes): SellerNotice | null {
  const taking = takingNoticeOf(outcomes);
  if (taking) return taking;
  // A message that repeats the same refusal (an instruction and the action it asks for) is one problem.
  const repeated = (outcome: ChatMessageOutcome, index: number) => outcome.kind === "request_not_allowed"
    && outcomes.findIndex((other) => other.kind === "request_not_allowed" && other.orderId === outcome.orderId) !== index;
  const problems = outcomes.filter((outcome, index) => !repeated(outcome, index)).flatMap((outcome) => problemOf(outcome) ?? []);
  const created = outcomes.find((outcome): outcome is Extract<ChatMessageOutcome, { kind: "new_order_after_closed" }> => outcome.kind === "new_order_after_closed");
  if (problems.length > 1) {
    const productIds = [...new Set(problems.flatMap((problem) => namedProductOf(problem) ?? []))].slice(0, maxNamedProducts);
    return withSuffixes({ kind: "several_problems", problemCount: problems.length, productIds, newOrderId: created?.orderId ?? null }, outcomes);
  }
  if (problems.length === 1) return withSuffixes({ ...problems[0]!, newOrderId: created?.orderId ?? null }, outcomes);
  const pendingReady = outcomes.find((outcome): outcome is Extract<ChatMessageOutcome, { kind: "ready_with_pendings" }> => outcome.kind === "ready_with_pendings");
  if (pendingReady) return withSuffixes({ kind: "ready_with_pendings", orderId: pendingReady.orderId, productIds: [...new Set(pendingReady.productIds)], unnamed: pendingReady.unnamed }, outcomes);
  const delivery = outcomes.find(isToldDoubt);
  if (delivery) return withSuffixes(delivery.reason === "short_stock"
    ? { kind: "delivery_short_stock", orderId: delivery.orderId, productId: delivery.productId ?? null } : { kind: "delivery_unclear" }, outcomes);
  const shipment = outcomes.find(isToldShipmentDoubt);
  if (shipment) return withSuffixes(shipmentNotice(shipment), outcomes);
  const changed = changeOf(outcomes);
  if (changed) return { kind: "order_changed_after_link", orderId: changed.orderId, ...(changed.afterCommitment ? { afterCommitment: true as const } : {}) };
  const kept = orderOutcome(outcomes, "only_item_kept");
  if (kept) return { kind: "only_item_kept", orderId: kept.orderId };
  const ready = orderOutcome(outcomes, "ready");
  if (ready) return { kind: "ready", orderId: ready.orderId };
  return created ? { kind: "new_order", orderId: created.orderId, previousOrderId: created.previousOrderId } : null;
}

/** Today's rules over the outcomes at these positions; null when they call for no notice. */
export function noticeOfPositions(outcomes: ChatMessageOutcomes, positions: readonly number[]): SellerNotice | null {
  const [first, ...rest] = positions.flatMap((position) => outcomes[position] ?? []);
  return first ? chooseSellerNotice([first, ...rest]) : null;
}

/** The notice a message deserves: today's rules without a decision, otherwise what was decided when its reply ended. */
export function noticeOfDecision(outcomes: ChatMessageOutcomes, decision: NoticeDecision | null): SellerNotice | null {
  if (!decision) return chooseSellerNotice(outcomes);
  if (decision.kind !== "outcomes" && decision.kind !== "reply") return null;
  const notice = decision.kind === "reply" ? decision.notice : noticeOfPositions(outcomes, decision.positions);
  const alsoWrote = decision.kind === "reply" ? decision.alsoWrote : decision.others.length > 0;
  if (!notice) return null;
  const { alsoChangedOrderId } = decision;
  return { ...notice, ...(alsoWrote ? { alsoWrote: true as const } : {}), ...(alsoChangedOrderId ? { alsoChangedOrderId } : {}) };
}

/** A notice closes the link cycle when it is «Pedido #N cambió» or a notice that carries one of the sentences telling the change. */
export const closesLinkCycle = (notice: SellerNotice | null): boolean =>
  notice !== null && (notice.kind === "order_changed_after_link" || notice.alsoChangedOrderId !== undefined || ("changedAfterLink" in notice && notice.changedAfterLink === true));

const orderNoticeKinds: ReadonlySet<ChatMessageOutcome["kind"]> = new Set(["changed_after_link", "only_item_kept", "ready", "new_order_after_closed", "payment_captured", "order_after_capture"]);

/** The order an order notice of these outcomes opens, whatever else they hold; null when they can give none. */
export function orderNoticeTarget(outcomes: ChatMessageOutcomes): SellerNoticeTarget | null {
  const [first, ...rest] = outcomes.filter((outcome) => orderNoticeKinds.has(outcome.kind) || (isToldDoubt(outcome) && outcome.reason === "short_stock") || isToldShipmentDoubt(outcome));
  const notice = first ? chooseSellerNotice([first, ...rest]) : null;
  return notice ? sellerNoticeTarget(notice) : null;
}

/** Order notices open the order; every other notice opens the chat on the message. */
export function sellerNoticeTarget(notice: SellerNotice): SellerNoticeTarget {
  return notice.kind === "order_changed_after_link" || notice.kind === "only_item_kept" || notice.kind === "ready" || notice.kind === "new_order" || notice.kind === "delivery_short_stock"
    || notice.kind === "voucher_unclear" || notice.kind === "shipment_unpaid" || notice.kind === "shipment_short_stock"
    || notice.kind === "capture_to_review" || notice.kind === "order_after_capture" ? { kind: "order", orderId: notice.orderId } : { kind: "message" };
}

/** A notice is due while the outcomes call for one and nobody claimed it yet. */
export const isNoticeDue = (outcomes: ChatMessageOutcomes, noticeSentAt: Date | null): boolean => noticeSentAt === null && chooseSellerNotice(outcomes) !== null;

/** The ids a notice carries, so its numbers and names are read in one query each. */
export function noticeReferences(notice: SellerNotice): Readonly<{ orderIds: readonly OrderId[]; productIds: readonly ProductId[] }> {
  const orderIds: OrderId[] = [];
  const productIds: ProductId[] = [];
  if ("orderId" in notice && notice.orderId) orderIds.push(notice.orderId);
  if (notice.kind === "payment_request" && notice.order.kind !== "none") orderIds.push(notice.order.orderId);
  if ("previousOrderId" in notice) orderIds.push(notice.previousOrderId);
  if (notice.alsoChangedOrderId) orderIds.push(notice.alsoChangedOrderId);
  if ("newOrderId" in notice && notice.newOrderId) orderIds.push(notice.newOrderId);
  if ("productId" in notice && notice.productId) productIds.push(notice.productId);
  if ("productIds" in notice) productIds.push(...notice.productIds);
  return { orderIds: [...new Set(orderIds)], productIds: [...new Set(productIds)] };
}
