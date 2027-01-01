import { mentionedPriceOf } from "@core/src/features/orders/domain/mentioned-price";
import type { BranchId } from "@core/src/features/branches/domain/branch";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildPendingOrder, orderStateMachine, type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import { recognizedPendings, type ChatPending, type ChatPendingId, type ChatPendings, type PendingPrice, type StoredChatPending, type RefusedOptions } from "@core/src/features/orders/domain/chat-pendings";
import { advancePending, attachOrderless, changePendingQuantity, declinePending, describePendings, draftPending, draftUnrecognized, refuseOptions, type AdvanceRequest, type PendingDraft, type PendingStep, type TransitionEnv } from "@core/src/features/orders/domain/pending-transitions";
import { acceptsOnlyAdditions, type ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ChatMessageOutcome, ChatMessageOutcomes, PaymentOrder, ProductIdentification } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderItemChanges, VariantNotFound } from "@core/src/features/orders/domain/order-edit";
import { resolveLineUnitPrice, type VariantPricing } from "@shared/volume-prices";
import type { Money } from "@shared/money";
import type { Promotion } from "@shared/discounts";
import { priceMessageLine } from "@core/src/features/orders/domain/message-discounts";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { regularUnitPriceOf, type BuildOrderError, type CompanyId, ContactId, MentionedPrice, OrderId, OrderItem, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

export type { ChatOrderTarget };

export type ItemTarget =
  | Readonly<{ kind: "variant"; variantId: VariantId }>
  | Readonly<{ kind: "unnamed" }>
  | Readonly<{ kind: "unclear"; namedItem: boolean; namedProductId: ProductId | null }>;

export type ChatOrderCatalogItem = Pick<OrderItem, "variantId" | "productName" | "variantAttributes" | "sku" | "unitPrice">;

/** The variant a change moves to. A failed resolution keeps the product to name in the report. */
export type ChangeVariantResolution =
  | Readonly<{ kind: "resolved"; item: ChatOrderCatalogItem }>
  | Readonly<{ kind: "missing" | "not_available"; productId: ProductId }>;

export type ReportOutcome =
  | Readonly<{ kind: "no_intent" | "not_sales" | "variant_only" | "unnamed_add" | "image_with_request" | "photo_unknown" }>
  | Extract<ChatMessageOutcome, { kind: "not_identified" | "not_clear" | "unclear_item" | "reader_doubt" | "request_not_allowed" | "invalid_action" | "product_not_available" | "variant_for_several_pendings" | "payment_requested" }>
  | Readonly<{ kind: "variant_missing"; productId: ProductId; identification: ProductIdentification | null }>
  | Extract<ChatMessageOutcome, { kind: "variant_not_available" }>;

/** The only input of the transitions: model output never reaches the domain. */
export type ResolvedChatAction =
  | Readonly<{ kind: "add"; item: ChatOrderCatalogItem; quantity: PositiveInteger; mentionedPrice: MentionedPrice | null; identification: ProductIdentification }>
  | Readonly<{ kind: "remove"; target: ItemTarget; amount: "all" | "one" }>
  | Readonly<{ kind: "set_quantity"; target: ItemTarget; quantity: number }>
  | Readonly<{ kind: "change_variant"; target: ItemTarget; to: ChangeVariantResolution; mentionedPrice: MentionedPrice | null }>
  | Readonly<{ kind: "set_mentioned_price"; target: ItemTarget; price: MentionedPrice | null }>
  /** A change to an item the reading could not find: with the chat's order closed or missing the report says so, otherwise the item is unclear.
   * `refused`: a change an order that only takes additions does not make, which an open order reports as closed. */
  | Readonly<{ kind: "change_unfound_item"; target: ItemTarget; refused?: true }>
  | Readonly<{ kind: "increase_quantity"; target: ItemTarget; quantity: PositiveInteger }>
  /** Lowers an item: above 0 a lowered quantity, exactly 0 a removal, below 0 nothing changes. */
  | Readonly<{ kind: "lower_quantity"; target: ItemTarget; quantity: PositiveInteger }>
  /** A quantity change on a pending; `otherwise` applies when the pending is gone by the time it runs. */
  | Readonly<{ kind: "change_pending_quantity"; pendingId: ChatPendingId; mode: "increase" | "set" | "decrease"; quantity: number; price?: PendingPrice | null; otherwise: ResolvedChatAction }>
  /** Sets the item the photo just sent left, only while the open order still is `orderId` and the item still has `expectedQuantity`. */
  | Readonly<{ kind: "set_photo_item_quantity"; orderId: OrderId; variantId: VariantId; expectedQuantity: PositiveInteger; quantity: number; otherwise: ResolvedChatAction }>
  /** A product with no open pending before the message becomes one. */
  | Readonly<{ kind: "draft_pending"; draft: PendingDraft }>
  /** A later message naming a pending's product. `otherwise` is the action when the pending is gone by the time it applies (ended under the lock, or completed by an earlier action). */
  | Readonly<{ kind: "advance_pending"; request: AdvanceRequest; otherwise: ResolvedChatAction }>
  | Readonly<{ kind: "decline_pending"; pendingId: ChatPendingId }>
  /** A later text asks a value the photo's product does not sell: nothing changes, its pending marks the option (null: it has no such option) and `outcome` tells the seller. */
  | Readonly<{ kind: "refuse_value"; pendingId: ChatPendingId | null; options: RefusedOptions; outcome: ReportOutcome }>
  /** A seller chose the product of a pending: the pending leaves whole and the chosen quantity goes to the order. */
  | Readonly<{ kind: "resolve_pending"; pendingId: ChatPendingId; item: ChatOrderCatalogItem; productId: ProductId; quantity: PositiveInteger }>
  /** The caption of this product's photo was doubted: the order domain tells the seller what the photo did. */
  | Readonly<{ kind: "caption_doubt"; productId: ProductId; identification: ProductIdentification | null }>
  | Readonly<{ kind: "ready" }>
  /** `quantity`: the units a `not_identified` request stated, kept on the unrecognized pending it leaves; absent means 1. */
  | Readonly<{ kind: "report"; outcome: ReportOutcome; quantity?: number }>;

/** Every `ResolvedChatAction` kind; the compiler rejects a list that misses or invents one. */
export const resolvedActionKinds = ["add", "remove", "set_quantity", "change_variant", "set_mentioned_price", "change_unfound_item", "increase_quantity", "lower_quantity",
  "change_pending_quantity", "set_photo_item_quantity", "draft_pending", "advance_pending", "decline_pending", "refuse_value", "resolve_pending", "caption_doubt", "ready", "report"] as const satisfies readonly ResolvedChatAction["kind"][];
type MissingActionKinds = Exclude<ResolvedChatAction["kind"], (typeof resolvedActionKinds)[number]>;
const everyActionKindListed: [MissingActionKinds] extends [never] ? true : never = true;
void everyActionKindListed;

export type ChatOrderBuyerCopy = Readonly<{ kind: "copy"; name: string; phone: string }> | Readonly<{ kind: "none" }>;

/** Name and phone go both or neither in an order's buyer data. */
export function chatOrderBuyerCopy(customer: Readonly<{ name: string | null; phone: string | null }>): ChatOrderBuyerCopy {
  const name = customer.name?.trim();
  const phone = customer.phone?.trim();
  return name && phone ? { kind: "copy", name, phone } : { kind: "none" };
}

/** Everything a new chat order needs besides its items. The use case allocates `number` only when `needsNewChatOrder` says so. */
export type NewChatOrderSeed = Readonly<{ number: OrderNumber; companyId: CompanyId; branchId: BranchId;
  /** Null when the provider brought the message: nobody typed it. */
  sellerId: UserId | null; chatId: ChatId; contactId: ContactId;
  /** The contact customer's name and phone the new order starts with. */
  buyer: ChatOrderBuyerCopy;
  /** The message being applied: the source of the pendings it creates. */
  messageId: ChatMessageId }>;

export type ChatOrderLimits = Readonly<{ maxItemQuantity: PositiveInteger }>;
export type ChatOrderIds = Readonly<{ newOrderId: () => OrderId; newItemId: () => OrderItemId; newPendingId: () => ChatPendingId }>;
export type AppliedChatActions = Readonly<{ target: ChatOrderTarget; createdOrder: OrderAggregate | null; changes: OrderItemChanges; pendings: ChatPendings; outcomes: ChatMessageOutcomes;
  /** The first unrecognized pending the message left; no outcome names it. */
  unrecognizedId: ChatPendingId | null;
  /** The asked unrecognized pending whose place the message took, out of `pendings` and joined to the open order. */
  answered: ChatPending | null }>;

/** What an incoming message decides about unrecognized products besides its actions. */
export type UnrecognizedRules = Readonly<{
  /** A photo leaves at most one, whatever its caption asks. */
  photoMessage: boolean;
  /** The asked unrecognized pending this message may replace: the seller wrote to the buyer after asking. */
  replaceable: ChatPending | null;
}>;
const noUnrecognizedRules: UnrecognizedRules = { photoMessage: false, replaceable: null };

type State = {
  /** The target as it was before this message, which item actions resolve against even after an add created a new order. */
  readonly original: ChatOrderTarget;
  /** The order open before the message only takes additions: removals, lower quantities, variant changes and prices of its lines are refused. */
  readonly additionsOnly: boolean;
  target: ChatOrderTarget;
  createdOrder: OrderAggregate | null;
  productIds: Map<VariantId, ProductId>;
  outcomes: ChatMessageOutcome[];
  pendings: ChatPendings;
  /** The pendings before the message. */
  readonly pendingsBefore: number;
  readyRequested: boolean;
  /** An add or a new pending drops the «listo» the chat remembered. */
  newRequest: boolean;
  /** A pending was completed or declined by the buyer (not ended by the system). */
  pendingResolved: boolean;
  captionDoubts: Array<Extract<ResolvedChatAction, { kind: "caption_doubt" }>>;
  readonly unrecognized: UnrecognizedRules;
  unrecognizedId: ChatPendingId | null;
  answered: ChatPending | null;
  /** Current pricing of the variants the message changes to. */
  readonly pricing: ReadonlyMap<VariantId, VariantPricing>;
};
type Step = Result<null, OrderDomainError>;
const done: Step = ok(null);

/** True when applying the actions creates an order: an add that fits the limit, or a pending completion, while no order is open. */
export function needsNewChatOrder(target: ChatOrderTarget, pendings: ChatPendings, actions: readonly ResolvedChatAction[], limits: ChatOrderLimits): boolean {
  if (target.kind === "open") return false;
  const zero = "00000000-0000-4000-8000-000000000000";
  let counter = 0;
  const unique = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
  const dryRun = applyChatActions(target, pendings, actions, { newOrderId: () => zero as OrderId, newItemId: () => unique() as OrderItemId, newPendingId: () => unique() as ChatPendingId }, new Date(0), limits,
    { number: 1001 as OrderNumber, companyId: zero as CompanyId, branchId: zero as BranchId, sellerId: "dry-run" as UserId, chatId: zero as ChatId, contactId: zero as ContactId, buyer: { kind: "none" }, messageId: zero as ChatMessageId });
  return dryRun.success && dryRun.data.createdOrder !== null;
}

/** The variants a message can change a line to: a variant change takes its price at the resulting quantity, so their pricing is read before applying. */
export function changeTargetsOf(actions: readonly ResolvedChatAction[]): readonly VariantId[] {
  const targets = actions.flatMap(function targetsOf(action: ResolvedChatAction): readonly VariantId[] {
    const own = action.kind === "change_variant" && action.to.kind === "resolved" ? [action.to.item.variantId] : [];
    return "otherwise" in action ? [...own, ...targetsOf(action.otherwise)] : own;
  });
  return [...new Set(targets)];
}

export function applyChatActions(target: ChatOrderTarget, pendings: ChatPendings, actions: readonly ResolvedChatAction[], ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed,
  pricing: ReadonlyMap<VariantId, VariantPricing> = new Map(), unrecognized: UnrecognizedRules = noUnrecognizedRules,
  /** The pendings a tax document holds: the message cannot touch them, but they are still waited for. */
  held: readonly ChatPending[] = []): Result<AppliedChatActions, OrderDomainError> {
  if (actions.length === 0) return err({ code: "INVALID_ORDER", message: "A message needs at least one action" });
  const state: State = { original: target, additionsOnly: target.kind === "open" && acceptsOnlyAdditions(target.order), target, createdOrder: null, productIds: new Map(target.kind === "open" ? target.productIds : []), outcomes: [], pendings,
    pendingsBefore: recognizedPendings(pendings.pendings).length, readyRequested: false, newRequest: false, pendingResolved: false, captionDoubts: [], pricing,
    unrecognized, unrecognizedId: null, answered: null };
  for (const action of actions) {
    const step = applyAction(state, action, ids, now, limits, seed);
    if (!step.success) return step;
  }
  finishPendings(state, now, recognizedPendings(held).length > 0);
  const [first, ...rest] = state.outcomes;
  if (!first) return err({ code: "INVALID_ORDER", message: "A message needs at least one outcome" });
  const next: ChatOrderTarget = state.target.kind === "open" ? { ...state.target, productIds: state.productIds } : state.target;
  return ok({ target: next, createdOrder: state.createdOrder, changes: diffItems(target, state), pendings: state.pendings, outcomes: [first, ...rest],
    unrecognizedId: state.unrecognizedId, answered: state.answered });
}

function applyAction(state: State, action: ResolvedChatAction, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  switch (action.kind) {
    case "add": state.newRequest = true; return addNewProduct(state, action, ids, now, limits, seed);
    case "report": return report(state, action, ids, now, limits, seed);
    case "ready": state.readyRequested = true; return done;
    case "increase_quantity": return withOrderItem(state, action.target, (order, item, named) => changeQuantity(state, order, item, item.quantity + action.quantity, named, "quantity_changed", limits));
    case "lower_quantity": return refuseOnAdditions(state) ?? withOrderItem(state, action.target, (order, item, named) => {
      const left = item.quantity - action.quantity;
      if (left < 0) { state.outcomes.push({ kind: "invalid_action", orderId: order.id, reason: "quantity_below_zero" }); return done; }
      return left === 0 ? removeFromOrder(state, order, item, named) : changeQuantity(state, order, item, left, named, "quantity_lowered", limits);
    });
    case "change_pending_quantity": return applyPendingQuantityChange(state, action, ids, now, limits, seed);
    case "set_photo_item_quantity": return setPhotoItem(state, action, ids, now, limits, seed);
    case "draft_pending": return draft(state, action.draft, ids, now, limits, seed);
    case "advance_pending": return advance(state, action, ids, now, limits, seed);
    case "decline_pending": return decline(state, action.pendingId);
    case "refuse_value": return refuseValue(state, action, ids, now, limits, seed);
    case "resolve_pending": return resolveBySeller(state, action, ids, now, limits, seed);
    case "caption_doubt": state.captionDoubts.push(action); return done;
    case "remove": return refuseOnAdditions(state) ?? withOrderItem(state, action.target, (order, item, named) => action.amount === "one" && item.quantity > 1
      ? changeQuantity(state, order, item, item.quantity - 1, named, "quantity_lowered", limits) : removeFromOrder(state, order, item, named));
    case "set_quantity": return withOrderItem(state, action.target, (order, item, named) => action.quantity < item.quantity && state.additionsOnly ? refuseOnAdditions(state)!
      : action.quantity === 0 ? removeFromOrder(state, order, item, named)
      : Number.isSafeInteger(action.quantity) && action.quantity > 0 ? changeQuantity(state, order, item, action.quantity, named, "quantity_changed", limits)
        : err({ code: "INVALID_ORDER", message: "Quantity must be a whole number" }));
    case "change_variant": return changeVariant(state, action, ids, limits);
    case "change_unfound_item": return (action.refused ? refuseOnAdditions(state) : null) ?? withOrderItem(state, action.target, (order, item, named) => {
      state.outcomes.push({ kind: "unclear_item", orderId: order.id, namedItem: named, namedProductId: state.productIds.get(item.variantId) ?? null });
      return done;
    });
    case "set_mentioned_price": return (action.price ? refuseOnAdditions(state) : null) ?? withOrderItem(state, action.target, (order, item) => {
      if (!action.price) { state.outcomes.push({ kind: "no_intent" }); return done; }
      const next = orderStateMachine.setItemMentionedPrice(order, item.id, action.price);
      if (!next.success) return next;
      setOrder(state, next.data);
      state.outcomes.push({ kind: "mentioned_price_set", variantId: item.variantId });
      return done;
    });
  }
}

/** Records the order as closed for a change it no longer takes; null when the change applies. */
function refuseOnAdditions(state: State): Step | null {
  if (!state.additionsOnly || state.original.kind !== "open") return null;
  state.outcomes.push({ kind: "order_closed", orderId: state.original.order.id });
  return done;
}

/** A report that points at the chat order (unclear item, doubt, a request not allowed, an invalid action) carries the order it was read against, when the chat has an open one. */
function report(state: State, action: Extract<ResolvedChatAction, { kind: "report" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const { outcome } = action;
  if (outcome.kind === "not_identified" && !outcome.silent) leaveUnrecognized(state, outcome.source, action.quantity ?? null, ids, now, limits, seed);
  const open = state.original.kind === "open" ? state.original.order.id : null;
  const carriesOrder = outcome.kind === "unclear_item" || outcome.kind === "reader_doubt" || outcome.kind === "request_not_allowed" || outcome.kind === "invalid_action";
  state.outcomes.push(carriesOrder && outcome.orderId === null ? { ...outcome, orderId: open } : outcome);
  return done;
}

/** A product added by a request of its own, not by completing a pending: it takes the place of the asked one. */
function addNewProduct(state: State, action: Extract<ResolvedChatAction, { kind: "add" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const added = state.outcomes.filter((outcome) => outcome.kind === "added").length;
  const step = addItem(state, action, ids, now, limits, seed);
  if (step.success && state.outcomes.filter((outcome) => outcome.kind === "added").length > added) replaceAsked(state);
  return step;
}

/** The asked pending a new one of this message takes the place of, and the set without it; null when there is none to replace. */
function withoutAsked(state: State): Readonly<{ asked: ChatPending; set: ChatPendings }> | null {
  const replaceable = state.unrecognized.replaceable;
  if (!replaceable || state.answered) return null;
  const asked = state.pendings.pendings.find((pending) => pending.id === replaceable.id);
  return asked ? { asked, set: { ...state.pendings, pendings: state.pendings.pendings.filter((pending) => pending.id !== asked.id) } } : null;
}

/** The asked pending leaves the set at once, so it no longer counts for the limit of what the message creates. */
function replaceAsked(state: State): void {
  const replaced = withoutAsked(state);
  if (!replaced) return;
  state.answered = replaced.asked;
  state.pendings = replaced.set;
}

function leaveUnrecognized(state: State, source: "photo" | "text", quantity: number | null, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): void {
  const { photoMessage } = state.unrecognized;
  if (photoMessage && state.unrecognizedId) return;
  replaceAsked(state);
  const step = draftUnrecognized(state.pendings, { source: photoMessage ? "photo" : source, quantity }, transitionEnv(state, ids, now, limits, seed));
  state.unrecognizedId ??= step.pendingId;
  takeStep(state, step);
}

function setOrder(state: State, order: OrderAggregate): void {
  if (state.target.kind !== "open") return;
  state.target = { ...state.target, order };
  if (state.createdOrder) state.createdOrder = order;
}

function addItem(state: State, action: Extract<ResolvedChatAction, { kind: "add" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const { item, quantity, mentionedPrice, identification } = action;
  const existing = state.target.kind === "open" ? state.target.order.items.find((line) => line.variantId === item.variantId) : undefined;
  if (quantity + (existing?.quantity ?? 0) > limits.maxItemQuantity) {
    state.outcomes.push({ kind: "quantity_above_limit", productId: identification.productId, identification });
    return done;
  }
  state.productIds.set(item.variantId, identification.productId);
  const added: ChatMessageOutcome = { kind: "added", variantId: item.variantId, quantity, identification };
  if (state.target.kind === "open") {
    const next = orderStateMachine.appendItems(state.target.order, [{ ...item, quantity, mentionedPrice }], ids.newItemId);
    if (!next.success) return next;
    setOrder(state, next.data);
    state.outcomes.push(added);
    return done;
  }
  const previous = state.target.kind === "closed" ? state.target : null;
  const order = buildPendingOrder({ number: seed.number, id: ids.newOrderId(), companyId: seed.companyId, branchId: seed.branchId, sellerId: seed.sellerId,
    customer: { kind: "contact", contactId: seed.contactId, name: seed.buyer.kind === "copy" ? seed.buyer.name : null, phone: seed.buyer.kind === "copy" ? seed.buyer.phone : null }, createdAt: now,
    items: [{ id: ids.newItemId(), ...item, quantity, mentionedPrice }] });
  if (!order.success) return order;
  const created: OrderAggregate = { ...order.data, chatId: seed.chatId };
  state.createdOrder = created;
  state.target = { kind: "open", order: created, productIds: state.productIds };
  if (previous) state.outcomes.push({ kind: "new_order_after_closed", orderId: created.id, previousOrderId: previous.orderId });
  state.outcomes.push(added);
  return done;
}

function transitionEnv(state: State, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): TransitionEnv {
  const quantityOf = (variantId: VariantId) => (state.target.kind === "open" ? state.target.order.items.find((item) => item.variantId === variantId)?.quantity ?? 0 : 0);
  return { now, maxItemQuantity: limits.maxItemQuantity, newPendingId: ids.newPendingId, sourceMessageId: seed.messageId, existingQuantity: quantityOf };
}

function takeStep(state: State, step: PendingStep): void {
  state.pendings = step.set;
  state.outcomes.push(...step.outcomes);
}

function draft(state: State, pendingDraft: PendingDraft, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const replaced = withoutAsked(state);
  // Drafted without the asked one, so it does not count for the limit; it stays when nothing is created.
  const step = draftPending(replaced?.set ?? state.pendings, pendingDraft, transitionEnv(state, ids, now, limits, seed));
  if (!step.outcomes.some((outcome) => outcome.kind === "pending_created")) {
    state.outcomes.push(...step.outcomes);
    return done;
  }
  state.newRequest = true;
  if (replaced) state.answered = replaced.asked;
  takeStep(state, step);
  return done;
}

function refuseValue(state: State, action: Extract<ResolvedChatAction, { kind: "refuse_value" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  if (action.pendingId) state.pendings = refuseOptions(state.pendings, action.pendingId, action.options, now);
  return report(state, { kind: "report", outcome: action.outcome }, ids, now, limits, seed);
}

function decline(state: State, pendingId: ChatPendingId): Step {
  const step = declinePending(state.pendings, pendingId);
  if (step.outcomes.length === 0) state.outcomes.push({ kind: "no_intent" });
  else state.pendingResolved = true;
  takeStep(state, step);
  return done;
}

/** Advances the pending, or applies `otherwise` when it is gone. The covered units that complete become items of the chat order. */
function advance(state: State, action: Extract<ResolvedChatAction, { kind: "advance_pending" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  if (!state.pendings.pendings.some((pending) => pending.id === action.request.pendingId)) return applyAction(state, action.otherwise, ids, now, limits, seed);
  const step = advancePending(state.pendings, action.request, transitionEnv(state, ids, now, limits, seed));
  takeStep(state, step);
  if (step.outcomes.some((outcome) => outcome.kind === "pending_completed")) state.pendingResolved = true;
  for (const added of step.adds) {
    const result = addItem(state, { kind: "add", ...added }, ids, now, limits, seed);
    if (!result.success) return result;
  }
  return done;
}

/** The seller's quantity replaces the pending's. The price the buyer said goes with it, and a lot price leaves the other pendings of its request. */
function resolveBySeller(state: State, action: Extract<ResolvedChatAction, { kind: "resolve_pending" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const pending = state.pendings.pendings.find((candidate) => candidate.id === action.pendingId);
  if (!pending) return err({ code: "INVALID_ORDER", message: "The pending to resolve is not in the chat" });
  const { item, quantity, productId } = action;
  const { price } = pending;
  const mentionedPrice = price ? mentionedPriceOf({ amount: String(price.amount.amount), currency: "not_named", per: price.per }, price.forQuantity, item.unitPrice) : null;
  const lotReading = mentionedPrice !== null && mentionedPrice.units > 1;
  const identification: ProductIdentification = { method: "text", productId, confidence: null };
  const step = addItem(state, { kind: "add", item, quantity, mentionedPrice, identification }, ids, now, limits, seed);
  if (!step.success || state.outcomes.some((outcome) => outcome.kind === "quantity_above_limit")) return step;
  const others = state.pendings.pendings.filter((candidate) => candidate.id !== pending.id);
  state.pendings = { ...state.pendings, pendings: others.map((candidate) => (lotReading && candidate.requestId === pending.requestId ? { ...candidate, price: null } : candidate)) };
  state.pendingResolved = true;
  return done;
}

/** Applies the quantity change when its pending is alive, else `otherwise`. Reaching 0 is the buyer declining it. */
function applyPendingQuantityChange(state: State, action: Extract<ResolvedChatAction, { kind: "change_pending_quantity" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  if (!state.pendings.pendings.some((pending) => pending.id === action.pendingId)) return applyAction(state, action.otherwise, ids, now, limits, seed);
  const step = changePendingQuantity(state.pendings, action, transitionEnv(state, ids, now, limits, seed));
  const open = state.original.kind === "open" ? state.original.order.id : null;
  state.pendings = step.set;
  state.outcomes.push(...step.outcomes.map((outcome): ChatMessageOutcome => (outcome.kind === "invalid_action" && outcome.orderId === null ? { ...outcome, orderId: open } : outcome)));
  if (step.outcomes.some((outcome) => outcome.kind === "pending_ended" && outcome.reason === "declined")) state.pendingResolved = true;
  return done;
}

/** The remembered item is set only while it is still what the photo left; otherwise the answer is the fallback. */
function setPhotoItem(state: State, action: Extract<ResolvedChatAction, { kind: "set_photo_item_quantity" }>, ids: ChatOrderIds, now: Date, limits: ChatOrderLimits, seed: NewChatOrderSeed): Step {
  const order = state.target.kind === "open" ? state.target.order : null;
  const item = order?.id === action.orderId ? order.items.find((line) => line.variantId === action.variantId) : undefined;
  if (!item || item.quantity !== action.expectedQuantity) return applyAction(state, action.otherwise, ids, now, limits, seed);
  return applyAction(state, { kind: "set_quantity", target: { kind: "variant", variantId: action.variantId }, quantity: action.quantity }, ids, now, limits, seed);
}

const openOrderId = (state: State): OrderId | null => (state.target.kind === "open" ? state.target.order.id : null);

/** After every action: pendings join the open order, the seller learns what a doubted photo caption did, and the remembered «listo» is evaluated. */
function finishPendings(state: State, now: Date, hasHeld: boolean): void {
  if (state.target.kind === "open") {
    state.pendings = attachOrderless(state.pendings, state.target.order.id, now);
    if (state.answered && !state.answered.order) state.answered = { ...state.answered, order: { orderId: state.target.order.id, attachedAt: now } };
  }
  for (const doubt of state.captionDoubts) noticeForDoubtedCaption(state, doubt);
  // An unrecognized product holds back neither «listo» nor the payment answer.
  const left = recognizedPendings(state.pendings.pendings);
  fillPaymentRequests(state, left);
  let remembered = state.pendings.readyRemembered && !state.newRequest;
  if (state.readyRequested) {
    if (left.length > 0) { state.outcomes.push({ kind: "ready_with_pendings", orderId: openOrderId(state), ...describePendings(left) }); remembered = true; }
    else { state.outcomes.push(state.target.kind === "open" ? { kind: "ready", orderId: state.target.order.id } : { kind: "no_intent" }); remembered = false; }
  } else if (remembered && state.pendingsBefore > 0 && left.length === 0 && state.pendingResolved) {
    if (state.target.kind === "open") state.outcomes.push({ kind: "ready", orderId: state.target.order.id });
    remembered = false;
  }
  state.pendings = { ...state.pendings, readyRemembered: (left.length > 0 || hasHeld) && remembered };
}

/** A payment request goes to the order open after the message, else to the closed one it found, and carries what the chat still waits for. */
function fillPaymentRequests(state: State, left: readonly StoredChatPending[]): void {
  const order: PaymentOrder = state.target.kind === "open" ? { kind: "open", orderId: state.target.order.id }
    : state.original.kind === "closed" ? { kind: "closed", orderId: state.original.orderId } : { kind: "none" };
  state.outcomes = state.outcomes.map((outcome): ChatMessageOutcome => (outcome.kind === "payment_requested" ? { ...outcome, order, ...describePendings(left) } : outcome));
}

/** A doubted caption's photo is still the request, but the seller is never left without a notice for it. */
function noticeForDoubtedCaption(state: State, doubt: Extract<ResolvedChatAction, { kind: "caption_doubt" }>): void {
  const { productId } = doubt;
  const hasNotice = state.outcomes.some((outcome) => ("productId" in outcome && outcome.productId === productId)
    || ((outcome.kind === "not_clear" || outcome.kind === "asked_variant_not_found") && outcome.productIds.includes(productId)));
  if (hasNotice) return;
  const pendingStays = recognizedPendings(state.pendings.pendings).some((pending) => pending.subject.kind === "variant" && pending.subject.productId === productId);
  if (pendingStays) state.outcomes.push({ kind: "variant_missing", productId, identification: doubt.identification });
  else if (state.outcomes.some((outcome) => outcome.kind === "added" && outcome.identification.productId === productId)) {
    state.outcomes.push({ kind: "caption_not_applied", productId, orderId: openOrderId(state) });
  }
}

/** Finds the order and item an item action applies to, or records why nothing can change. */
function withOrderItem(state: State, target: ItemTarget, change: (order: OrderAggregate, item: OrderItem, namedItem: boolean) => Step): Step {
  const base = state.createdOrder ? state.original : state.target;
  if (base.kind === "closed") { state.outcomes.push({ kind: "order_closed", orderId: base.orderId }); return done; }
  if (base.kind !== "open") { state.outcomes.push({ kind: "no_open_order" }); return done; }
  const order = base.order;
  const found = resolveItem(order, target);
  if (found.kind === "unclear") { state.outcomes.push({ kind: "unclear_item", orderId: order.id, namedItem: found.namedItem, namedProductId: found.namedProductId }); return done; }
  return change(order, found.item, found.namedItem);
}

type FoundItem = Readonly<{ kind: "found"; item: OrderItem; namedItem: boolean }> | Readonly<{ kind: "unclear"; namedItem: boolean; namedProductId: ProductId | null }>;

function resolveItem(order: OrderAggregate, target: ItemTarget): FoundItem {
  if (target.kind === "unclear") return target;
  if (target.kind === "unnamed") return order.items.length === 1 ? { kind: "found", item: order.items[0], namedItem: false } : { kind: "unclear", namedItem: false, namedProductId: null };
  const item = order.items.find((line) => line.variantId === target.variantId);
  return item ? { kind: "found", item, namedItem: true } : { kind: "unclear", namedItem: true, namedProductId: null };
}

function removeFromOrder(state: State, order: OrderAggregate, item: OrderItem, namedItem: boolean): Step {
  if (order.items.length === 1) { state.outcomes.push({ kind: "only_item_kept", orderId: order.id }); return done; }
  const next = orderStateMachine.removeItem(order, item.id);
  if (!next.success) return next;
  setOrder(state, next.data);
  state.outcomes.push({ kind: "removed", variantId: item.variantId, namedItem });
  return done;
}

function changeQuantity(state: State, order: OrderAggregate, item: OrderItem, quantity: number, namedItem: boolean, kind: "quantity_lowered" | "quantity_changed", limits: ChatOrderLimits): Step {
  if (quantity > limits.maxItemQuantity) return reportAboveLimit(state, order, item, namedItem);
  const next = orderStateMachine.setItemQuantity(order, item.id, quantity);
  if (!next.success) return next;
  setOrder(state, next.data);
  state.outcomes.push(kind === "quantity_lowered" ? { kind, variantId: item.variantId, namedItem } : { kind, variantId: item.variantId, quantity: quantity as PositiveInteger, namedItem });
  return done;
}

/** An item whose product the target does not know cannot be named, so it degrades to an unclear item instead of failing the message. */
function reportAboveLimit(state: State, order: OrderAggregate, item: OrderItem, namedItem: boolean): Step {
  const productId = state.productIds.get(item.variantId);
  state.outcomes.push(productId ? { kind: "quantity_above_limit", productId, identification: null } : { kind: "unclear_item", orderId: order.id, namedItem, namedProductId: null });
  return done;
}

function changeVariant(state: State, action: Extract<ResolvedChatAction, { kind: "change_variant" }>, ids: ChatOrderIds, limits: ChatOrderLimits): Step {
  const refused = refuseOnAdditions(state);
  if (refused) return refused;
  return withOrderItem(state, action.target, (order, item, namedItem) => {
    if (action.to.kind !== "resolved") { state.outcomes.push({ kind: action.to.kind === "missing" ? "variant_missing" : "variant_not_available", productId: action.to.productId, identification: null }); return done; }
    const to = action.to.item;
    if (to.variantId === item.variantId) {
      if (!action.mentionedPrice) { state.outcomes.push({ kind: "no_intent" }); return done; }
      const priced = orderStateMachine.setItemMentionedPrice(order, item.id, action.mentionedPrice);
      if (!priced.success) return priced;
      setOrder(state, priced.data);
      state.outcomes.push({ kind: "mentioned_price_set", variantId: item.variantId });
      return done;
    }
    const merged = order.items.find((line) => line.variantId === to.variantId);
    if (merged && merged.quantity + item.quantity > limits.maxItemQuantity) return reportAboveLimit(state, order, item, namedItem);
    const productId = state.productIds.get(item.variantId);
    const current = state.pricing.get(to.variantId);
    const unitPrice = current ? resolveLineUnitPrice({ kind: "new", pricing: current }, item.quantity + (merged?.quantity ?? 0)) : to.unitPrice;
    const promotions = productId ? productPromotions(state, order, productId, [merged, item]) : undefined;
    const next = orderStateMachine.replaceItemVariant(order, item.id, { ...to, unitPrice, ...promotions ? { promotions } : {} }, action.mentionedPrice, ids.newItemId);
    if (!next.success) return next;
    setOrder(state, next.data);
    if (productId) state.productIds.set(to.variantId, productId);
    state.outcomes.push({ kind: "variant_changed", fromVariantId: item.variantId, toVariantId: to.variantId, namedItem });
    return done;
  });
}

/** The promotions stored on the lines of a product, those of the lines involved in the change first. */
function productPromotions(state: State, order: OrderAggregate, productId: ProductId, involved: readonly (OrderItem | undefined)[]): readonly Promotion[] {
  const original = state.original.kind === "open" ? state.original.order.items : [];
  const lines = [...involved, ...[...order.items, ...original].filter((line) => state.productIds.get(line.variantId) === productId)];
  return lines.flatMap((line) => line?.discounts?.promotion ?? []);
}

function diffItems(original: ChatOrderTarget, state: State): OrderItemChanges {
  const empty: OrderItemChanges = { added: [], updated: [], removedItemIds: [] };
  if (original.kind !== "open" || state.target.kind !== "open" || state.target.order.id !== original.order.id) return empty;
  const before = new Map(original.order.items.map((item) => [item.id, item]));
  const after = state.target.order.items;
  const same = (left: OrderItem, right: OrderItem) => left.quantity === right.quantity && JSON.stringify(left.mentionedPrice ?? null) === JSON.stringify(right.mentionedPrice ?? null);
  return {
    added: after.filter((item) => !before.has(item.id)),
    updated: after.filter((item) => { const previous = before.get(item.id); return previous !== undefined && !same(previous, item); }),
    removedItemIds: [...before.keys()].filter((itemId) => !after.some((item) => item.id === itemId)),
  };
}

/** The order the applied actions leave: the one they created, or the chat's open one. */
const appliedOrder = (applied: AppliedChatActions): OrderAggregate | null => applied.createdOrder ?? (applied.target.kind === "open" ? applied.target.order : null);

/**
 * The variants whose lines this message created or whose quantity it changed, by whatever path: the added lines, the updated lines whose quantity differs from the locked order's,
 * and every line of a created order. A line that only changed its mentioned price keeps its price and is not listed.
 */
export function linesToPrice(before: ChatOrderTarget, applied: AppliedChatActions): readonly VariantId[] {
  const order = appliedOrder(applied);
  if (!order) return [];
  if (applied.createdOrder) return order.items.map((item) => item.variantId);
  const stored = new Map(before.kind === "open" ? before.order.items.map((item) => [item.id, item]) : []);
  const touched = new Set<OrderItemId>([...applied.changes.added.map(({ id }) => id),
    ...applied.changes.updated.filter((item) => stored.get(item.id)?.quantity !== item.quantity).map(({ id }) => id)]);
  return [...new Set(order.items.filter((item) => touched.has(item.id)).map((item) => item.variantId))];
}

export type PricedChatActions = Readonly<{ applied: AppliedChatActions; repricedLines: number }>;

const storedItems = (before: ChatOrderTarget) => new Map(before.kind === "open" ? before.order.items.map((item) => [item.id, item]) : []);

/** The products whose active promotions the new lines take: those the order did not have before the message. */
export function productsToPromote(before: ChatOrderTarget, applied: AppliedChatActions): readonly ProductId[] {
  const order = appliedOrder(applied);
  if (!order || applied.target.kind !== "open") return [];
  const stored = storedItems(before);
  const { productIds } = applied.target;
  const had = new Set(before.kind === "open" ? before.order.items.map((item) => before.productIds.get(item.variantId)) : []);
  const added = order.items.filter((item) => !stored.has(item.id) && !item.discounts?.promotion).flatMap((item) => productIds.get(item.variantId) ?? []);
  return [...new Set(added.filter((productId) => !had.has(productId)))];
}

/** The promotions a line is priced with: its own, or for a line the message adds, those stored for its product or else the `active` ones. */
function promotionsOfLine(item: OrderItem, before: ChatOrderTarget, applied: AppliedChatActions, active: ReadonlyMap<ProductId, readonly Promotion[]>): readonly Promotion[] {
  if (item.discounts?.promotion) return [item.discounts.promotion];
  if (storedItems(before).has(item.id) || applied.target.kind !== "open") return [];
  const productId = applied.target.productIds.get(item.variantId);
  if (!productId) return [];
  const had = before.kind === "open" ? before.order.items.filter((line) => before.productIds.get(line.variantId) === productId) : [];
  return had.length > 0 ? had.flatMap((line) => line.discounts?.promotion ?? []) : active.get(productId) ?? [];
}

/**
 * Gives every listed line its regular price from one pricing read (`resolveLineUnitPrice`), prices its discounts over it and rebuilds the items and totals. A new line
 * needs its pricing: without it the variant vanished between the reading and the lock. An updated line without an entry keeps its stored price. A line with discounts that
 * absorbed another variant takes the current price of the summed quantity. `promotions` are the active ones of `productsToPromote`. `repricedLines` counts the priced
 * lines of a variant with tiers whose regular price differs from its sale price, as in `orderEdit.applyItems`.
 */
export function priceAppliedLines(before: ChatOrderTarget, applied: AppliedChatActions, pricing: ReadonlyMap<VariantId, VariantPricing>,
  newItemId: () => OrderItemId, promotions: ReadonlyMap<ProductId, readonly Promotion[]> = new Map()): Result<PricedChatActions, BuildOrderError | VariantNotFound> {
  const order = appliedOrder(applied);
  const listed = new Set(linesToPrice(before, applied));
  if (!order || listed.size === 0) return ok({ applied, repricedLines: 0 });
  const stored = storedItems(before);
  const absorbing = new Set(applied.outcomes.flatMap((outcome) => (outcome.kind === "variant_changed" ? [outcome.toVariantId] : [])));
  let repricedLines = 0;
  const items: OrderItem[] = [];
  for (const item of order.items) {
    if (!listed.has(item.variantId)) { items.push(item); continue; }
    const current = pricing.get(item.variantId) ?? null;
    const previous = stored.get(item.id);
    let regular: Money;
    if (previous && current && item.discounts && absorbing.has(item.variantId)) regular = resolveLineUnitPrice({ kind: "new", pricing: current }, item.quantity);
    else if (previous) regular = resolveLineUnitPrice({ kind: "kept", unitPrice: regularUnitPriceOf(previous), quantity: previous.quantity, pricing: current }, item.quantity);
    else if (current) regular = resolveLineUnitPrice({ kind: "new", pricing: current }, item.quantity);
    else return err({ code: "VARIANT_NOT_FOUND", message: "The variant is no longer available", variantId: item.variantId });
    if (current && current.volumePrices.length > 0 && regular.amount !== current.salePrice.amount) repricedLines += 1;
    items.push(priceMessageLine(item, regular, promotionsOfLine(item, before, applied, promotions), item.discounts?.manual ?? null));
  }
  const rebuilt = orderStateMachine.appendItems({ ...order, items: items as unknown as OrderAggregate["items"] }, [], newItemId);
  if (!rebuilt.success) return rebuilt;
  return ok({ repricedLines, applied: withOrder(applied, rebuilt.data) });
}

/** The applied actions with the order as it was rebuilt, in the target, the created order and the changed lines. */
export function withOrder(applied: AppliedChatActions, order: OrderAggregate): AppliedChatActions {
  const byId = new Map(order.items.map((item) => [item.id, item]));
  const rebuiltOf = (list: readonly OrderItem[]) => list.map((item) => byId.get(item.id) ?? item);
  const target: ChatOrderTarget = applied.target.kind === "open" ? { ...applied.target, order } : applied.target;
  return { ...applied, target, createdOrder: applied.createdOrder ? order : null,
    changes: { ...applied.changes, added: rebuiltOf(applied.changes.added), updated: rebuiltOf(applied.changes.updated) } };
}
