import { orderReviewResponseSchema, type OrderReviewResponse } from "@shared/contracts/order-review";
import type { LineSnapshot, OrderItemChange, UndoRefusal } from "@core/src/features/orders/domain/message-changes";
import type { DoubtReason } from "@core/src/features/orders/domain/reader/decision";
import type { OrderReviewProjection } from "@core/src/features/orders/domain/order-review";
import { suggestedQuestionText } from "@core/src/features/orders/presentation/suggested-question-texts";

/** Exactly the keys of the contract: a snapshot also keeps the line's discounts, which the review does not show. */
const lineJson = ({ itemId, variantId, productName, variantAttributes, sku, quantity, unitPrice, mentionedPrice, position }: LineSnapshot) =>
  ({ itemId, variantId, productName, variantAttributes, sku, quantity, unitPrice, mentionedPrice: mentionedPrice ?? null, position });

/** `discounts` says that the client reads them (`x-order-discounts`); without it only what an installed app parses is answered. */
/** `chatPendings` says that the client reads the message of each point (`x-chat-pendings`). */
export type ReviewJsonOptions = Readonly<{ discounts: boolean; chatPendings?: boolean }>;

/** For an installed app the removed discounts are told as what happened to the line that says so. */
function installedReason(change: OrderItemChange): DoubtReason {
  const { before, after } = change;
  if (before && !after) return { kind: "removed", product: before.productName };
  if (before && after && before.variantId !== after.variantId) {
    const [attribute, to] = Object.entries(after.variantAttributes).find(([name, value]) => before.variantAttributes[name] !== value) ?? ["", ""];
    return { kind: "variant_changed", attribute, from: before.variantAttributes[attribute] ?? "", to };
  }
  return { kind: "quantity_set", quantity: (after ?? before)!.quantity };
}

const decisionJson = (change: OrderItemChange, { discounts }: ReviewJsonOptions) =>
  !discounts && change.decision.kind === "doubtful" && change.decision.reason.kind === "discounts_removed"
    ? { kind: "doubtful" as const, reason: installedReason(change) } : change.decision;

export function changeJson(change: OrderItemChange, options: ReviewJsonOptions) {
  return { id: change.id, messageId: change.messageId, position: change.position, seq: change.seq, kind: change.kind, before: change.before ? lineJson(change.before) : null,
    after: change.after ? lineJson(change.after) : null, decision: decisionJson(change, options), verdict: change.verdict ? { kind: change.verdict.kind, at: change.verdict.at.toISOString() } : null,
    createdAt: change.createdAt.toISOString() };
}

/** An installed app knows no refusal about discounts: a later change is the one it says without asking to repeat. */
export const undoRefusalJson = (reason: UndoRefusal, { discounts }: ReviewJsonOptions): UndoRefusal =>
  !discounts && reason === "discounts_cover_products" ? "later_change" : reason;

/** The wire form of the review projection; the response is checked against the shared contract before it leaves. The web always reads discounts. */
export function toOrderReviewJson(projection: OrderReviewProjection, options: ReviewJsonOptions = { discounts: true }): OrderReviewResponse {
  const changes = (list: readonly OrderItemChange[]) => list.map((change) => changeJson(change, options));
  return orderReviewResponseSchema.parse({
    version: 1,
    status: projection.status,
    doubtful: projection.doubtful.map(({ change, quote }) => ({ change: changeJson(change, options), quote })),
    points: projection.points.map((point) => ({ pendingId: point.key.pendingId, since: point.key.since.toISOString(), kind: point.kind, product: point.product, quantity: point.quantity,
      missing: point.missing, doubt: point.doubt, acknowledged: point.acknowledged, question: suggestedQuestionText(point.question), ...options.chatPendings ? { messageId: point.messageId } : {},
      ...point.askedByYoyos ? { askedByYoyos: point.askedByYoyos } : {} })),
    products: projection.products,
    removedSinceLastReview: projection.removedSinceLastReview.map(lineJson),
    messageRows: projection.messageRows.map((row) => ({ messageId: row.messageId, at: row.at.toISOString(), changes: changes(row.changes),
      undo: row.undo.kind === "refused" ? { kind: "refused", reason: undoRefusalJson(row.undo.reason, options) } : row.undo, pendings: row.pendings })),
    moreRows: projection.moreRows,
    loaded: { changesThrough: projection.loaded.changesThrough, changeIds: projection.loaded.changeIds, points: projection.loaded.points.map((key) => ({ pendingId: key.pendingId, since: key.since.toISOString() })),
      itemsRevision: projection.loaded.itemsRevision },
  });
}
