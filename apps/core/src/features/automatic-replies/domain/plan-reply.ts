import type { Money } from "@shared/money";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { chooseNoticeDecision, type NoticeFacts } from "@core/src/features/automatic-replies/domain/choose-notice-decision";
import { missingOptions, openOptions } from "@core/src/features/automatic-replies/domain/option-values";
import type { LinkPurpose, ReplyContent, ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import type { ReplyOrdersState, ReplyPendingState } from "@core/src/features/orders/domain/reply-state";
import type { ChatMessageOutcome, ChatMessageOutcomes, ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { NoticeDecision } from "@core/src/features/orders/domain/notice-decision";
import type { ReplyReading, UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** An unfinished turn of the chat with the outcomes of its message. */
export type PlannedTurn = Readonly<{ messageId: ChatMessageId; outcomes: ChatMessageOutcomes; reading: ReplyReading; waitedForPause: boolean }>;
export type AskedQuestion = ReplyQuestion;
export type ReplyState = Omit<ReplyOrdersState, "outcomes"> & Readonly<{
  /** Oldest first. */
  turns: readonly PlannedTurn[];
  /** Questions of replies sent in this chat, oldest first. */
  asked: readonly AskedQuestion[];
  /** What sent replies already said does not exist. */
  denied: readonly UnavailableChoice[];
  /** Of the buyer's last message with a known language. */
  lastLanguage: BuyerLanguage | null;
}>;
/** `notices` holds the decision that applies if the reply leaves, or directly when there is none. */
export type ReplyPlan =
  | Readonly<{ kind: "reply"; content: ReplyContent; notices: ReadonlyMap<ChatMessageId, NoticeDecision> }>
  | Readonly<{ kind: "none"; notices: ReadonlyMap<ChatMessageId, NoticeDecision> }>;

export type OutcomeEffect = "reply" | "with_link" | "seller" | "stops" | "none";

const effects: Readonly<Record<ChatMessageOutcome["kind"], OutcomeEffect>> = {
  added: "reply", removed: "reply", quantity_lowered: "reply", quantity_changed: "reply", variant_changed: "reply", pending_created: "reply",
  pending_updated: "reply", pending_completed: "reply", pending_split: "reply", variant_missing: "reply", not_clear: "reply",
  variant_not_available: "reply", asked_variant_not_found: "reply", ready_with_pendings: "reply", pending_ended: "reply",
  ready: "with_link", payment_requested: "with_link", changed_after_link: "with_link",
  not_identified: "seller", quantity_above_limit: "seller", unclear_item: "seller", unnamed_add: "seller", variant_only: "seller",
  image_with_request: "seller", no_open_order: "seller", order_closed: "seller", only_item_kept: "seller", reader_doubt: "seller",
  invalid_action: "seller", product_not_available: "seller", variant_for_several_pendings: "seller", caption_not_applied: "seller",
  request_not_allowed: "stops", failed: "stops",
  no_intent: "none", not_sales: "none", mentioned_price_set: "none", questions: "none", new_order_after_closed: "none",
  // Of an order taking: its own messages say what there is to say.
  handed_over: "none", seller_returned: "none", not_handed_over: "none", payment_captured: "none", payment_repeated: "none",
  capture_without_order: "none", photo_unknown: "none", order_after_capture: "none",
  // A confirmation of a delivery is never answered.
  order_delivered: "none", delivery_doubt: "none", no_voucher: "none", voucher_not_read: "none", voucher_nothing: "none", order_shipped: "none", shipment_doubt: "none",
};

/** A pending the system ended says nothing to the buyer; only one the buyer declined does. */
export const effectOf = (outcome: ChatMessageOutcome): OutcomeEffect => outcome.kind === "pending_ended" && outcome.reason !== "declined" ? "none" : effects[outcome.kind];

const has = (turn: PlannedTurn, effect: OutcomeEffect) => turn.outcomes.some((outcome) => effectOf(outcome) === effect);
const factsOf = (turn: PlannedTurn) => typeof turn.reading.facts === "string" ? null : turn.reading.facts;
export const isStopped = (turn: PlannedTurn) => turn.reading.facts === "unavailable" || factsOf(turn)?.complaint === true || turn.reading.lowerPrice || has(turn, "stops");

/** The turns a reply can cover: what stops one is judged message by message, and jointly for the ones that waited for the same pause. */
export function coveredTurns(turns: readonly PlannedTurn[]): readonly PlannedTurn[] {
  // The messages that waited for one pause are answered together or not at all.
  const groupStopped = turns.some((turn) => turn.waitedForPause && isStopped(turn));
  return turns.filter((turn) => turn.waitedForPause ? !groupStopped : !isStopped(turn));
}

/** What one message asks of the seller by itself, whatever the reply does. */
function noticeFacts(turn: PlannedTurn, questionWaiting: boolean): Omit<NoticeFacts, "positions" | "stock" | "unanswered"> {
  const { reading, outcomes } = turn;
  const facts = factsOf(turn);
  const otherMatter = reading.intent === "other" || reading.intent === "unsure";
  return {
    outcomes,
    lowerPrice: reading.lowerPrice,
    paymentReported: (reading.payment === "yes" || reading.intent === "payment_report") && !outcomes.some((outcome) => outcome.kind === "payment_requested"),
    needsAnswer: reading.payment === "unsure" || reading.intent === "question" || (otherMatter && questionWaiting)
      || (facts !== null && (facts.alsoForSeller || facts.complaint || (facts.waitsForSeller && otherMatter))),
  };
}

const everyPosition = (turn: PlannedTurn) => turn.outcomes.map((_, position) => position);
/** A message whose facts are missing is one nobody will answer. */
const factsMissing = (turn: PlannedTurn) => turn.reading.facts === "unavailable";

const questionWaitingIn = (state: ReplyState) => state.asked.some((question) => state.pendings.some((pending) => pending.id === question.pendingId));

/** The notice of a message as if there were no reply: today's rules and what its own facts ask for. A pause decides with it at once. */
export function noticeWithoutReply(turn: PlannedTurn, state: ReplyState): NoticeDecision {
  return chooseNoticeDecision({ ...noticeFacts(turn, questionWaitingIn(state)), positions: everyPosition(turn), stock: null, unanswered: factsMissing(turn) });
}

/** The notice of a message while an order is taken: what the taking itself does not answer or ask for. */
export function noticeDuringTaking(turn: PlannedTurn): NoticeDecision {
  const positions = everyPosition(turn).filter((position) => !["reply", "with_link"].includes(effectOf(turn.outcomes[position]!)));
  return chooseNoticeDecision({ ...noticeFacts(turn, false), positions, stock: null, unanswered: factsMissing(turn) });
}

/** The pendings these outcomes created or changed, with the ones of the products they name. */
function touchedBy(turns: readonly PlannedTurn[], pendings: readonly ReplyPendingState[]): readonly ReplyPendingState[] {
  const ids = new Set<ChatPendingId>();
  const products = new Set<ProductId>();
  for (const outcome of turns.flatMap((turn) => turn.outcomes)) {
    if (outcome.kind === "pending_created" || outcome.kind === "pending_updated") ids.add(outcome.pendingId);
    if (outcome.kind === "pending_split") { ids.add(outcome.pendingId); ids.add(outcome.newPendingId); }
    for (const productId of productsOfProblem(outcome)) products.add(productId);
  }
  return pendings.filter((pending) => ids.has(pending.id) || (pending.subject.kind === "variant"
    ? products.has(pending.subject.productId) : pending.subject.candidates.some((productId) => products.has(productId))));
}

function productsOfProblem(outcome: ChatMessageOutcome): readonly ProductId[] {
  if (outcome.kind === "not_clear" || outcome.kind === "asked_variant_not_found") return outcome.productIds;
  return outcome.kind === "variant_missing" || outcome.kind === "variant_not_available" ? [outcome.productId] : [];
}

const comparableChoice = (choice: UnavailableChoice) => JSON.stringify(choice.kind === "combination"
  ? [choice.kind, choice.productId, choice.values.map(({ attribute, value }) => [attribute.toLowerCase(), value.toLowerCase()])]
  : [choice.kind, choice.kind === "value" ? choice.productId : null, choice.kind === "value" ? choice.attribute.toLowerCase() : null, choice.value.toLowerCase()]);

type Settled = Readonly<{
  /** Problems a later covered message solved, and what created or updated a pending the buyer then declined. */
  settled: ReadonlySet<ChatMessageOutcome>;
  /** Changes of an order line that failed: they leave no pending, so nothing the reply asks answers them. */
  lineChanges: ReadonlySet<ChatMessageOutcome>;
}>;

/**
 * The pending a problem is about: the one the outcome right before it left. A failed line change carries no identification and has none, even
 * after a pending that was only updated.
 */
function ownPendingOf(problem: ChatMessageOutcome, previous: ChatMessageOutcome | undefined): ChatPendingId | null {
  if (previous?.kind === "pending_created") return previous.pendingId;
  if (!("identification" in problem) || problem.identification === null) return null;
  if (previous?.kind === "pending_updated") return previous.pendingId;
  return previous?.kind === "pending_split" ? previous.newPendingId : null;
}

/** The products added by completing a pending. */
function completedProducts(outcomes: ChatMessageOutcomes): readonly ProductId[] {
  let completing = false;
  return outcomes.flatMap((outcome) => {
    if (outcome.kind === "added" && completing) { completing = false; return [outcome.identification.productId]; }
    if (outcome.kind !== "new_order_after_closed") completing = outcome.kind === "pending_completed";
    return [];
  });
}

const waitsFor = (pending: ReplyPendingState, productId: ProductId) => pending.subject.kind === "variant"
  ? pending.subject.productId === productId : pending.subject.candidates.includes(productId);

/** A problem is solved only when that same problem is: its own pending ended by the buyer or, without one, what it asked for happened. */
function settledBy(turns: readonly PlannedTurn[], state: ReplyState): Settled {
  const settled = new Set<ChatMessageOutcome>();
  const lineChanges = new Set<ChatMessageOutcome>();
  const productOf = (variantId: VariantId) => state.variants.get(variantId)?.productId;
  const waits = (productId: ProductId) => state.pendings.some((pending) => waitsFor(pending, productId));
  const inOrder = (productId: ProductId) => state.order?.lines.some((line) => line.productId === productId) === true;
  turns.forEach((turn, index) => {
    const later = turns.slice(index + 1);
    const laterOutcomes = later.flatMap((next) => next.outcomes);
    const declined = new Set(laterOutcomes.flatMap((outcome) => outcome.kind === "pending_ended" && outcome.reason === "declined" ? [outcome.pendingId] : []));
    const completed = new Set(laterOutcomes.flatMap((outcome) => outcome.kind === "pending_completed" ? [outcome.pendingId] : []));
    const answered = new Set(later.flatMap((next) => completedProducts(next.outcomes)));
    const changed = new Set(laterOutcomes.flatMap((outcome) => outcome.kind === "variant_changed" ? productOf(outcome.toVariantId) ?? [] : []));
    const removed = new Set(laterOutcomes.flatMap((outcome) => outcome.kind === "removed" ? productOf(outcome.variantId) ?? [] : []));
    turn.outcomes.forEach((outcome, position) => {
      if ((outcome.kind === "pending_created" || outcome.kind === "pending_updated") && declined.has(outcome.pendingId)) settled.add(outcome);
      const products = productsOfProblem(outcome);
      if (products.length === 0) return;
      const own = ownPendingOf(outcome, turn.outcomes[position - 1]);
      if (own !== null) {
        if (declined.has(own) || completed.has(own)) settled.add(outcome);
        return;
      }
      const lineChange = "identification" in outcome && outcome.identification === null;
      if (lineChange) lineChanges.add(outcome);
      const solved = (productId: ProductId) => lineChange
        ? changed.has(productId) || (removed.has(productId) && !inOrder(productId))
        : !waits(productId) && (changed.has(productId) || answered.has(productId));
      if (products.some(solved)) settled.add(outcome);
    });
  });
  return { settled, lineChanges };
}

type Denials = Readonly<{
  said: ReplyContent["unavailable"];
  /** The ones about something that waits or was asked for: a failed line change says nothing about a pending of its product. */
  ofPendings: ReplyContent["unavailable"];
  repeated: ReadonlySet<ChatMessageId>;
}>;

/** Each choice that does not exist, once. One a reply already denied is for the seller. */
function denials(turns: readonly PlannedTurn[], state: ReplyState, { settled, lineChanges }: Settled): Denials {
  const denied = new Set(state.denied.map(comparableChoice));
  const said = new Map<string, ReplyContent["unavailable"][number]>();
  const repeated = new Set<ChatMessageId>();
  const ofPendings = new Set<string>();
  for (const turn of turns) for (const choice of turn.reading.unavailable) {
    // What a later message solved is not denied.
    const about = turn.outcomes.filter((outcome) => choice.kind === "photo_model" ? outcome.kind === "asked_variant_not_found" : productsOfProblem(outcome).includes(choice.productId));
    if (about.length > 0 && about.every((outcome) => settled.has(outcome))) continue;
    const key = comparableChoice(choice);
    if (denied.has(key)) { repeated.add(turn.messageId); continue; }
    if (!about.some((outcome) => lineChanges.has(outcome))) ofPendings.add(key);
    said.set(key, { ...choice, product: choice.kind === "photo_model" ? null : state.products.get(choice.productId)?.name ?? null });
  }
  // A choice about a product that can no longer be named is not said.
  const named = [...said].filter(([, choice]) => choice.kind === "photo_model" || choice.product !== null);
  return { said: named.map(([, choice]) => choice), ofPendings: named.flatMap(([key, choice]) => ofPendings.has(key) ? [choice] : []), repeated };
}

const deniesPending = (said: ReplyContent["unavailable"], pending: ReplyPendingState) => said.some((choice) => choice.kind === "photo_model"
  ? pending.subject.kind === "product" : pending.subject.kind === "variant" && pending.subject.productId === choice.productId);

const sameKnown = (one: Readonly<Record<string, string>>, other: Readonly<Record<string, string>>) =>
  Object.keys(one).length === Object.keys(other).length && Object.entries(one).every(([name, value]) => other[name] === value);
/** The offered values do not count: a stock change alone does not repeat a question. */
const sameQuestion = (one: ReplyQuestion, other: ReplyQuestion) => one.pendingId === other.pendingId && (one.kind === "which_product"
  ? other.kind === "which_product" : other.kind === "options" && one.quantity === other.quantity && sameKnown(one.known, other.known));

type Question = Readonly<{ question: ReplyQuestion | null; withoutStock: ReadonlyMap<ProductId, ChatPendingId> }>;

/** At most one question, about the first touched pending that has something new to ask. */
function questionFor(touched: readonly ReplyPendingState[], turns: readonly PlannedTurn[], said: ReplyContent["unavailable"], state: ReplyState): Question {
  const withoutStock = new Map<ProductId, ChatPendingId>();
  // A photo's model without the asked value is denied, never listed.
  const photoMiss = said.some((choice) => choice.kind === "photo_model");
  const photoCandidates = new Set(turns.flatMap((turn) => turn.outcomes.flatMap((outcome) => outcome.kind === "asked_variant_not_found" ? outcome.productIds : [])));
  const denied = new Set(said.flatMap((choice) => choice.kind === "photo_model" ? [] : [choice.productId]));
  let question: ReplyQuestion | null = null;
  for (const pending of touched) {
    let candidate: ReplyQuestion | null = null;
    if (pending.subject.kind === "variant") {
      const product = state.products.get(pending.subject.productId);
      if (!product || pending.refused || denied.has(product.productId)) continue;
      const open = openOptions(product, pending.known, pending.quantity);
      if (open.kind === "without_stock") withoutStock.set(product.productId, pending.id);
      if (open.kind === "ask") candidate = { kind: "options", pendingId: pending.id, quantity: pending.quantity, product: product.name, known: pending.known, options: open.options };
    } else {
      if (photoMiss && pending.subject.candidates.some((productId) => photoCandidates.has(productId))) continue;
      const products = pending.subject.candidates.flatMap((productId) => {
        const product = state.products.get(productId);
        return product && product.variants.length > 0 ? [{ productId, name: product.name }] : [];
      });
      if (products.length >= 2) candidate = { kind: "which_product", pendingId: pending.id, products };
    }
    const last = candidate && state.asked.findLast((asked) => asked.pendingId === candidate.pendingId);
    if (candidate && !question && !(last && sameQuestion(candidate, last))) question = candidate;
  }
  return { question, withoutStock };
}

type Missing = Readonly<{
  named: readonly Readonly<{ pendingId: ChatPendingId; entry: ReplyContent["stillMissing"][number] }>[];
  /** Whether something that waits cannot be named, so the seller has to hear of it. */
  unnamed: boolean;
}>;

/** What still waits besides the question: asked products with their missing options, and doubtful ones whose list was already sent. */
function missingFor(question: ReplyQuestion | null, said: ReplyContent["unavailable"], turns: readonly PlannedTurn[], state: ReplyState): Missing {
  const photoCandidates = new Set(said.some((choice) => choice.kind === "photo_model")
    ? turns.flatMap((turn) => turn.outcomes.flatMap((outcome) => outcome.kind === "asked_variant_not_found" ? outcome.productIds : [])) : []);
  const named: Missing["named"][number][] = [];
  let unnamed = false;
  for (const pending of state.pendings) {
    if (pending.id === question?.pendingId) continue;
    const asked = state.asked.filter((one) => one.pendingId === pending.id);
    if (pending.subject.kind === "variant") {
      if (asked.length === 0) continue;
      const product = state.products.get(pending.subject.productId);
      const options = product ? missingOptions(product, pending.known).map((option) => option.name) : [];
      if (product && options.length > 0) named.push({ pendingId: pending.id, entry: { product: product.name, options } });
      else unnamed = true;
    } else {
      // The denial of the photo's model already speaks of it.
      if (pending.subject.candidates.some((productId) => photoCandidates.has(productId))) continue;
      const names = pending.subject.candidates.flatMap((productId) => {
        const product = state.products.get(productId);
        return product && product.variants.length > 0 ? [product.name] : [];
      });
      if (names.length >= 2 && asked.some((one) => one.kind === "which_product")) {
        named.push({ pendingId: pending.id, entry: { candidates: names } });
      } else unnamed = true;
    }
  }
  return { named, unnamed };
}

/** One line per variant the covered messages touched, with the units it has now; one they only added says the units added. */
function changesOf(turns: readonly PlannedTurn[], state: ReplyState): ReplyContent["changes"] {
  const added = new Map<VariantId, number>();
  const otherwise = new Set<VariantId>();
  const touched = new Set<VariantId>();
  const change = (variantId: VariantId) => { otherwise.add(variantId); touched.add(variantId); };
  for (const outcome of turns.flatMap((turn) => turn.outcomes)) {
    if (outcome.kind === "added") { added.set(outcome.variantId, (added.get(outcome.variantId) ?? 0) + outcome.quantity); touched.add(outcome.variantId); }
    if (outcome.kind === "removed" || outcome.kind === "quantity_lowered" || outcome.kind === "quantity_changed") change(outcome.variantId);
    if (outcome.kind === "variant_changed") { change(outcome.fromVariantId); change(outcome.toVariantId); }
  }
  return [...touched].flatMap((variantId): ReplyContent["changes"][number][] => {
    const name = state.variants.get(variantId);
    if (!name) return [];
    const line = { variantId, product: name.product, values: name.values };
    const now = state.order?.lines.filter((item) => item.variantId === variantId).reduce((total, item) => total + item.quantity, 0) ?? 0;
    // Added and removed again between the covered messages tells nothing.
    if (now === 0) return added.has(variantId) ? [] : [{ kind: "removed", ...line, quantity: 0 }];
    const kind = added.has(variantId) && !otherwise.has(variantId) ? "added" : "changed";
    return [{ kind, ...line, quantity: kind === "added" ? Math.min(added.get(variantId)!, now) : now }];
  });
}

/** The products of a complete order with fewer units than ordered, over all their lines. */
function shortProducts(state: ReplyState): readonly ProductId[] {
  if (!state.order) return [];
  const wanted = new Map<VariantId, number>();
  for (const line of state.order.lines) wanted.set(line.variantId, (wanted.get(line.variantId) ?? 0) + line.undeducted);
  return [...new Set(state.order.lines.filter((line) => wanted.get(line.variantId)! > 0 && line.stock < wanted.get(line.variantId)!).map((line) => line.productId))];
}

/** A confirmed order is not confirmed again: the link is to pay what is left, or only to see it when its page asks for no payment. */
function linkPurposeOf({ confirmed, standing }: NonNullable<ReplyState["order"]>): LinkPurpose {
  if (!confirmed) return "confirm";
  return standing.kind === "none" || (standing.kind === "confirmed" && standing.balance.amount > 0) ? "pay" : "see";
}

/** A message nobody could tell the meaning of whose doubt the seller reads as one of the delivery: the rest of it may still change the order. */
function unsureOfDelivery(turn: PlannedTurn): boolean {
  return turn.reading.intent === "unsure" && turn.outcomes.some(({ kind }) => kind === "delivery_doubt");
}

/** Whether a covered message left something of the order nobody resolved: a part only the seller can. */
function unresolved(turns: readonly PlannedTurn[], state: ReplyState, settled: ReadonlySet<ChatMessageOutcome>): boolean {
  const waiting = new Set(state.pendings.flatMap((pending) => pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates));
  return turns.some((turn) => has(turn, "seller") || unsureOfDelivery(turn) || turn.outcomes.some((outcome) => !settled.has(outcome) && productsOfProblem(outcome).some((productId) => !waiting.has(productId))));
}

function languageOf(turns: readonly PlannedTurn[], state: ReplyState): BuyerLanguage {
  const facts = turns.flatMap((turn) => factsOf(turn) ?? []).at(-1);
  if (!facts) return state.lastLanguage ?? state.countryLanguage;
  return facts.otherLanguage ? state.countryLanguage : facts.language;
}

type Answered = Readonly<{
  content: ReplyContent;
  /** Pendings the reply asks or names, and the ones that no longer wait. */
  pendings: ReadonlySet<ChatPendingId>;
}>;

function answers(outcome: ChatMessageOutcome, { content, pendings }: Answered, state: ReplyState, lineChanges: ReadonlySet<ChatMessageOutcome>): boolean {
  const waits = (id: ChatPendingId) => state.pendings.some((pending) => pending.id === id) && !pendings.has(id);
  switch (outcome.kind) {
    case "pending_created": case "pending_updated": case "pending_completed": return !waits(outcome.pendingId);
    case "pending_split": return !waits(outcome.pendingId) && !waits(outcome.newPendingId);
    case "variant_missing": case "not_clear": case "variant_not_available": case "asked_variant_not_found": {
      const about = new Set(productsOfProblem(outcome));
      if (content.unavailable.some((choice) => choice.kind === "photo_model" ? outcome.kind === "asked_variant_not_found" : about.has(choice.productId))) return true;
      return !lineChanges.has(outcome) && state.pendings.some((pending) => pendings.has(pending.id)
        && (pending.subject.kind === "variant" ? about.has(pending.subject.productId) : pending.subject.candidates.some((productId) => about.has(productId))));
    }
    case "ready_with_pendings": return content.question !== null || content.stillMissing.length > 0;
    case "ready": case "payment_requested": return content.complete !== null;
    // A change told in the reply needs no notice, with the link or without it.
    case "changed_after_link": return content.complete !== null || content.changes.length > 0;
    default: return effectOf(outcome) === "reply";
  }
}

/**
 * Decides over the unfinished turns of a chat what Yoyos answers and what the seller is told. Pure: the rules run in the order of the
 * product — stops, nothing asked, changes, what does not exist, one question, what is still missing, and the complete order.
 */
export function planReply(state: ReplyState): ReplyPlan {
  const covered = coveredTurns(state.turns);
  const questionWaiting = questionWaitingIn(state);
  const notices = new Map<ChatMessageId, NoticeDecision>(state.turns.map((turn) => [turn.messageId, noticeWithoutReply(turn, state)]));
  const asks = covered.filter((turn) => has(turn, "reply"));
  const problems = settledBy(covered, state);
  const { settled, lineChanges } = problems;

  const nothingLeft = !state.order?.lines.length && state.pendings.length === 0 && state.unrecognized === 0;

  /** The notices of the covered turns once it is known what was answered. */
  const decide = (answered: Answered | null, stock: ReadonlyMap<ChatMessageId, NoticeFacts["stock"]>, denied: Denials | null, leftOut?: PlannedTurn) => {
    for (const turn of covered) {
      const positions = everyPosition(turn).filter((position) => {
        const outcome = turn.outcomes[position]!;
        if (settled.has(outcome)) return false;
        // With nothing left in the chat, declining what waited leaves nothing to say to anyone.
        if (outcome.kind === "pending_ended" && nothingLeft) return false;
        const short = stock.get(turn.messageId);
        // The stock notice already says why that product is not asked about.
        if (short?.kind === "without_stock" && productsOfProblem(outcome).includes(short.productId)) return false;
        if (!answered) return true;
        // Its suggested question would have the seller ask again what Yoyos just asked.
        if (outcome.kind === "questions") return answered.content.question === null;
        return !answers(outcome, answered, state, lineChanges);
      });
      const unanswered = turn.outcomes.some((outcome, position) => effectOf(outcome) === "reply" && positions.includes(position))
        || denied?.repeated.has(turn.messageId) === true || turn === leftOut;
      const short = stock.get(turn.messageId) ?? null;
      notices.set(turn.messageId, chooseNoticeDecision({ ...noticeFacts(turn, questionWaiting), positions, stock: short, unanswered }));
    }
  };

  if (asks.length === 0) return { kind: "none", notices };

  const changes = changesOf(covered, state);
  const denied = denials(covered, state, problems);
  const touched = touchedBy(covered, state.pendings);
  const { question, withoutStock } = questionFor(touched, covered, denied.ofPendings, state);
  const stockNotices = new Map<ChatMessageId, NoticeFacts["stock"]>();
  for (const [productId, pendingId] of withoutStock) {
    const turn = covered.findLast((candidate) => touchedBy([candidate], state.pendings).some((pending) => pending.id === pendingId));
    if (turn) stockNotices.set(turn.messageId, { kind: "without_stock", productId });
  }

  const { named, unnamed } = missingFor(question, denied.said, covered, state);
  const stillMissing = named.map(({ entry }) => entry);

  const stuck = unresolved(covered, state, settled);
  const complete = state.order && state.order.lines.length > 0 && state.pendings.length === 0 && state.unrecognized === 0 && !stuck && denied.said.length === 0
    ? state.order : null;
  const short = complete ? shortProducts(state) : [];
  if (complete && short.length > 0) {
    const notice = { kind: "short_stock" as const, orderId: complete.orderId, productIds: short.slice(0, 3), more: Math.max(0, short.length - 3) };
    decide(null, new Map(asks.map((turn) => [turn.messageId, notice])), denied);
    return { kind: "none", notices };
  }

  const linked = complete && state.link !== null ? { orderId: complete.orderId, total: complete.total as Money, link: state.link,
    lines: complete.lines.map(({ variantId, product, values, quantity }): ReplyLine => ({ variantId, product, values, quantity })),
    payment: complete.standing.kind === "confirmed" ? { paid: complete.standing.paid, balance: complete.standing.balance } : null, linkPurpose: linkPurposeOf(complete) } : null;
  // With something to ask there is no link; with the link there is nothing else to tell.
  const content: ReplyContent = { language: languageOf(covered, state), changes, unavailable: denied.said, stillMissing, question, complete: linked };
  const asksBuyer = question !== null || denied.said.length > 0;
  // With a product only the seller can resolve and nothing left for the buyer to answer, Yoyos stays quiet.
  const blocked = state.unrecognized > 0 && !asksBuyer && stillMissing.length === 0;
  if (!linked && !asksBuyer && (changes.length === 0 || stuck || blocked)) {
    decide(null, stockNotices, denied);
    return { kind: "none", notices };
  }
  const answeredPendings = new Set<ChatPendingId>(named.map(({ pendingId }) => pendingId));
  if (question) answeredPendings.add(question.pendingId);
  // Saying that what it waits for does not exist answers a pending too.
  for (const pending of touched) if (deniesPending(denied.ofPendings, pending)) answeredPendings.add(pending.id);
  decide({ content, pendings: answeredPendings }, stockNotices, denied, unnamed ? asks.at(-1) : undefined);
  return { kind: "reply", content, notices };
}
