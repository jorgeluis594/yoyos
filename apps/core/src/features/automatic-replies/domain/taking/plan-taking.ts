import type { Money } from "@shared/money";
import type { ListOption, TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { OrderTakingId, TakingPurpose } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { ReplyStatus } from "@core/src/features/automatic-replies/domain/reply-status";
import type { TeamNoticeContent, TakingDatum } from "@core/src/features/orders/domain/team-notice";
import type { ProductId } from "@core/src/features/products/domain/product";

/** Messages before the closing: the fourth is always kept for it. */
export const maxMessagesBeforeClosing = 3;
const maxMessages = maxMessagesBeforeClosing + 1;
const maxDataRequests = 2;
export const quietWaitMs = 2 * 60_000;
export const lastRequestWaitMs = 30 * 60_000;

/** A message of the taking, whatever happened to it. */
export type TakingMessage = Readonly<{
  id: string; purpose: TakingPurpose; state: ReplyStatus["kind"]; sendStartedAt: Date | null; settledAt: Date | null;
  content: TakingContent; options: readonly ListOption[] | null;
}>;

/** What a fully paid order needs to be closed. */
export type ClosingState = Readonly<{
  /** `deducting`: the stock is still to be taken out, which touches the taking again. */
  stock: Readonly<{ kind: "ready" | "deducting" }> | Readonly<{ kind: "short"; productIds: readonly ProductId[] }>;
  /** What the closing says; null while the order lacks its delivery. */
  content: TakingContent | null;
  /** The last confirmation of a payment was made by a person. */
  confirmedByHand: boolean;
}>;

export type TakingState = Readonly<{
  takingId: OrderTakingId;
  now: Date;
  finished: boolean;
  stopped: boolean;
  returned: boolean;
  handedOverAt: Date;
  order: Readonly<{ cancelled: boolean; paid: "none" | "partly" | "full" }> | null;
  /** A product that waits for its options or its choice. */
  productsAlive: boolean;
  /** The newest message holds a complaint, a lower price or instructions. */
  held: boolean;
  withoutStock: readonly ProductId[];
  /** Less than 24 hours since the buyer's last message. */
  windowOpen: boolean;
  /** A payment was registered, or arrived while there was no order. */
  captured: boolean;
  buyerLastAt: Date | null;
  messages: readonly TakingMessage[];
  missingNotified: boolean;
  districtNotCovered: boolean;
  /** Whether the total, or the list that says one per row, can be said. */
  computable: boolean;
  /** The way of delivery the order has saved, as a row of a list would mean it. */
  savedRow: Readonly<{ optionId: string; agencyId: string | null }> | null;
  /** The buyer touched a row whose price changed since its list was sent. */
  chosenChanged: boolean;
  /**
   * After a capture or in a returned taking, no delivery of the buyer can be saved: what of it is missing, where, and which choice of theirs was gone
   * or not clear; null when they chose none.
   */
  notSaved?: Readonly<{ datum: "agency" | "delivery_option"; districtCode: string; choice: string | null }> | null;
  /** Everything a message could say now; each purpose says its part of it. */
  draft: TakingContent;
  missingProducts: readonly Readonly<{ productId: ProductId; options: readonly string[] }>[];
  /** Null while the order is not fully paid. */
  closing: ClosingState | null;
}>;

export type TakingStep =
  | Readonly<{ kind: "rest" }>
  | Readonly<{ kind: "wait"; until: Date }>
  | Readonly<{ kind: "write"; purpose: TakingPurpose; content: TakingContent }>
  | Readonly<{ kind: "end" }>;
export type PlannedNotice = TeamNoticeContent & Readonly<{ dedupeKey: string }>;
export type PlannedTaking = Readonly<{ step: TakingStep; notices: readonly PlannedNotice[] }>;

const counts = (message: TakingMessage) => message.state === "sent" || message.state === "in_doubt";
/** Data the buyer gives by touching a row of a list. */
export const isChoice = (datum: TakingDatum) => datum === "agency" || datum === "delivery_option";
const asks = ({ content }: TakingMessage) => content.missing.some((datum) => !isChoice(datum)) || content.stillMissing.length > 0 || content.question !== null;
const latest = (messages: readonly TakingMessage[]) => messages.reduce<number>((time, message) => Math.max(time, message.sendStartedAt?.getTime() ?? 0), 0);

/** Whether anything of the order is still to be given. */
const somethingMissing = ({ draft }: TakingState) => draft.missing.length > 0 || draft.stillMissing.length > 0 || draft.question !== null;

/**
 * What each purpose says: a data request no amounts, and after a capture nothing ever says one. A home option can only be chosen in its list, which
 * before a capture says its totals; without the list the option is not named. An agency can also be answered in words.
 */
export function contentFor(draft: TakingContent, purpose: TakingPurpose, captured: boolean): TakingContent {
  if (purpose === "total") return draft;
  const listed = draft.missing.some(captured ? isChoice : (datum) => datum === "delivery_option") ? draft.list : null;
  const list = listed && captured ? { ...listed, offers: listed.offers.map((offer) => ({ ...offer, total: null })) } : listed;
  return { ...draft, subtotal: purpose === "data" && !captured ? draft.subtotal : null, discount: null, delivery: captured ? draft.delivery : null,
    total: null, paymentMethods: [], list, quoted: list && !captured ? draft.quoted : [],
    missing: list ? draft.missing : draft.missing.filter((datum) => datum !== "delivery_option"), destination: captured ? draft.destination : null, dispatch: null };
}

const linesOf = (content: TakingContent) => JSON.stringify(content.products.map(({ variantId, quantity }) => [variantId, quantity]).sort());
/** A short stable name of the lines (FNV-1a), so two changes that total the same are told apart. */
const lineKey = (content: TakingContent) => [...linesOf(content)].reduce((hash, char) => Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0, 0x811c9dc5).toString(16);
const differs = (one: Money | null, other: Money | null) => one !== null && other !== null && one.amount !== other.amount;

/** Whether the order is no longer what the last total said. */
function totalChanged(state: TakingState, said: TakingMessage): boolean {
  if (state.chosenChanged) return true;
  if (linesOf(said.content) !== linesOf(state.draft)) return true;
  // A list said one total per row: the saved one has to be one of them.
  const { total } = state.draft;
  if (total !== null && said.content.total === null && said.options) {
    const row = said.options.find((option) => option.optionId === state.savedRow?.optionId && option.agencyId === state.savedRow.agencyId);
    return row?.total ? row.total.amount !== total.amount : !said.options.some((option) => option.total?.amount === total.amount);
  }
  return differs(said.content.total, total) || differs(said.content.subtotal, state.draft.subtotal);
}

const hasOptions = (product: TakingState["missingProducts"][number]) => product.options.length > 0;

/** What the seller is told when the buyer is not going to be asked for it, without what they were already told; null when that was all. */
function missingNotice({ takingId, draft }: TakingState, products: TakingState["missingProducts"], told: TakingDatum | null): PlannedNotice | null {
  const missing = draft.missing.filter((datum) => datum !== told);
  if (told && missing.length === 0 && products.length === 0) return null;
  return { kind: "data_missing", data: { missing, products }, dedupeKey: `data_missing:${takingId}` };
}

export const closingNotSentKey = (takingId: OrderTakingId) => `closing_not_sent:${takingId}`;
export const messageNotSentKey = (replyId: string) => `not_sent:${replyId}`;

/**
 * What the seller is told of a closing whose send ended: one that certainly did not arrive, that the buyer does not know; one that may have
 * arrived, that it is not certain. Nothing of a sent one.
 */
export function closingNotices(takingId: OrderTakingId, replyId: string, state: ReplyStatus["kind"]): readonly PlannedNotice[] {
  if (state === "not_sent") return [{ kind: "closing_not_sent", data: {}, dedupeKey: closingNotSentKey(takingId) }];
  if (state === "in_doubt") return [{ kind: "message_not_sent", data: {}, dedupeKey: messageNotSentKey(replyId) }];
  return [];
}

/** The closing of a fully paid order: said once, or the seller is told why the buyer does not know. */
function closingStep(state: TakingState, { stock, content, confirmedByHand }: ClosingState, notices: PlannedNotice[]): TakingStep {
  const { takingId } = state;
  if (stock.kind === "deducting") return { kind: "rest" };
  if (stock.kind === "short") {
    notices.push({ kind: "paid_waiting_stock", data: { productIds: stock.productIds }, dedupeKey: `paid_waiting_stock:${takingId}` });
    return { kind: "end" };
  }
  if (!content) return { kind: "rest" };
  // A seller who took the chat back and approved the payment already knows.
  if (state.returned && confirmedByHand) return { kind: "end" };
  if (state.returned || state.stopped || !state.windowOpen || state.messages.filter(counts).length >= maxMessages) {
    notices.push(...closingNotices(takingId, "", "not_sent"));
    return { kind: "end" };
  }
  return { kind: "write", purpose: "closing", content };
}

/** The step of a taking on its current data; running it again with the same state returns the same step. */
export function planTaking(state: TakingState): PlannedTaking {
  const notices: PlannedNotice[] = [];
  const step = stepOf(state, notices);
  return { step, notices };
}

function stepOf(state: TakingState, notices: PlannedNotice[]): TakingStep {
  const rest: TakingStep = { kind: "rest" };
  const { takingId } = state;
  if (state.finished) return rest;
  if (state.order?.cancelled) return { kind: "end" };
  // A closing is never repeated: one that ran only ends the taking.
  const closed = state.messages.findLast((message) => message.purpose === "closing" && message.state !== "cancelled" && message.state !== "saved");
  if (closed) {
    notices.push(...closingNotices(takingId, closed.id, closed.state));
    return { kind: "end" };
  }
  const paid = state.order?.paid === "full";
  // A stopped taking writes and tells nothing until its order is paid.
  if (state.stopped && !paid) return rest;
  // With nothing left in the district, its own notice says it all.
  const notSaved = state.districtNotCovered ? null : state.notSaved ?? null;
  // A choice that is gone or unclear is told at once; with none made the buyer is asked first, unless nobody will ask.
  const told = notSaved && notSaved.choice !== null ? notSaved.datum : null;
  const nobodyAsks = state.returned || (state.order !== null && state.order.paid !== "none");
  if (notSaved && !state.stopped && (told || (nobodyAsks && !state.missingNotified))) {
    const dedupeKey = `not_saved:${takingId}:${state.handedOverAt.getTime()}:${notSaved.datum}:${notSaved.districtCode}:${notSaved.choice ?? "not_chosen"}`;
    // Nobody will ask for the rest either, so the notice carries all of it.
    const missing = told && !state.draft.missing.includes(told) ? [told, ...state.draft.missing] : state.draft.missing;
    const data = told && !nobodyAsks ? { missing: [told], products: [] } : { missing, products: state.missingProducts.filter(hasOptions) };
    notices.push({ kind: "data_missing", data, dedupeKey });
  }
  const uncovered = () => notices.push({ kind: "district_not_covered", data: {}, dedupeKey: `district_not_covered:${takingId}:${state.handedOverAt.getTime()}` });
  const deliveryKept = (state.captured || state.returned) && !state.stopped;
  if (deliveryKept && state.districtNotCovered) uncovered();
  if (paid) return state.closing ? closingStep(state, state.closing, notices) : rest;
  if (state.returned || state.order?.paid === "partly") return rest;
  if (!state.order && !state.productsAlive) return rest;
  if (state.held) return rest;
  if (state.withoutStock.length > 0) {
    notices.push({ kind: "out_of_stock", data: { productIds: state.withoutStock }, dedupeKey: `out_of_stock:${takingId}:${state.handedOverAt.getTime()}` });
    return rest;
  }
  if (state.districtNotCovered) {
    if (!deliveryKept) uncovered();
    return rest;
  }

  const sent = state.messages.filter(counts);
  const write = (purpose: TakingPurpose): TakingStep => {
    // The same step is not tried again until the buyer writes or the seller hands over.
    const last = state.messages.filter((message) => message.state !== "cancelled" && message.state !== "saved").at(-1);
    const since = Math.max(state.buyerLastAt?.getTime() ?? 0, state.handedOverAt.getTime());
    if (last?.state === "not_sent" && last.purpose === purpose && (last.settledAt?.getTime() ?? 0) >= since) return rest;
    if (!state.windowOpen) {
      notices.push({ kind: "message_not_sent", data: {}, dedupeKey: `window_closed:${takingId}:${state.handedOverAt.getTime()}` });
      return rest;
    }
    const content = contentFor(state.draft, purpose, state.captured);
    // A product that waits with no option to ask hides the list: a message that asks nothing is not sent.
    const asksNothing = purpose !== "total" && content.missing.length === 0 && content.stillMissing.length === 0 && content.question === null;
    if (asksNothing && (state.draft.missing.length > 0 || state.missingProducts.length > 0)) {
      // Its own key, so a datum that goes missing later is still told.
      const notice = missingNotice(state, state.missingProducts, told);
      if (!state.missingNotified && notice) notices.push({ ...notice, dedupeKey: `asks_nothing:${takingId}` });
      return rest;
    }
    return { kind: "write", purpose, content };
  };

  const missing = somethingMissing(state);
  const said = sent.findLast((message) => message.purpose === "total") ?? null;
  const left = sent.length < maxMessagesBeforeClosing;
  if (state.captured && !missing) return rest;
  if (sent.length === 0 && !state.captured) return write(state.computable ? "total" : "data");
  if (!missing && !state.captured && !said && state.computable) return left ? write("total") : rest;

  if (missing) {
    // With only the option left to choose there is nothing to wait for: its list says the totals.
    const onlyOption = state.draft.missing.every((datum) => datum === "delivery_option") && state.draft.stillMissing.length === 0 && state.draft.question === null;
    if (onlyOption && left && state.computable && !said && !state.captured) return write("total");
    const canAsk = left && sent.filter(asks).length < maxDataRequests && !sent.some((message) => message.purpose === "still_missing");
    const lastSentAt = latest(sent);
    const buyerAt = state.buyerLastAt?.getTime() ?? 0;
    const wrote = sent.length === 0 || buyerAt > lastSentAt;
    const until = (time: number): TakingStep | null => (state.now.getTime() < time ? { kind: "wait", until: new Date(time) } : null);
    if (canAsk) {
      if (!wrote) return rest;
      return until(buyerAt + quietWaitMs) ?? write(state.computable && !said && !state.captured ? "total" : "still_missing");
    }
    if (state.missingNotified) return rest;
    const requestAt = latest(sent.filter(asks)) || lastSentAt;
    const waited = until(buyerAt > requestAt ? buyerAt + quietWaitMs : requestAt + lastRequestWaitMs);
    if (waited) return waited;
    const notice = missingNotice(state, state.missingProducts.filter(hasOptions), told);
    if (notice) notices.push(notice);
    return rest;
  }

  if (said && !state.captured && totalChanged(state, said)) {
    if (left && state.computable) return write("total");
    notices.push({ kind: "total_changed", data: {}, dedupeKey: `total_changed:${takingId}:${lineKey(state.draft)}:${state.draft.total?.amount ?? state.draft.subtotal?.amount ?? 0}` });
  }
  return rest;
}
