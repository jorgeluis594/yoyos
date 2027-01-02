import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { err, ok } from "@shared/functional";
import type { DispatchDate } from "@shared/dispatch-date";
import { arrivalDate } from "@shared/dispatch-days";
import { salesCalendarDay } from "@shared/orders-date";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { ChatTurn } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { TakingCapabilities, OfferedTakingDelivery } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import { openOptions, missingOptions } from "@core/src/features/automatic-replies/domain/option-values";
import { isStopped as stopsReply } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import { offeredMethods, resolveDistrict } from "@core/src/features/automatic-replies/domain/taking/delivery";
import { bringsDelivery, buyerOf, deliveryChoice, districtOf, methodOf, savedChoice, type DeliveryChoice, type DeliveryFacts } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { isChoice, planTaking, type ClosingState, type TakingMessage, type TakingState } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { meantDelivery, promisedRate, type OfferedDelivery } from "@core/src/features/automatic-replies/domain/taking/promised-delivery";
import { emptyTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { SaveTakenDetailsInput } from "@core/src/features/orders/application/save-taken-details";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { TakenOrder } from "@core/src/features/orders/application/read-taken-order";
import type { ReplyOrdersState } from "@core/src/features/orders/domain/reply-state";

type Failure = Readonly<{ code: string; message: string }>;
type Done<T> = Promise<Result<T, Failure>>;

const replyWindowMs = 24 * 3_600_000;

export type LastTurn = Readonly<{ messageId: ChatMessageId; reading: ChatTurn["reading"] }>;

export type TakeFactsDependencies = Readonly<{
  capabilities: TakingCapabilities;
  readReplyState: (chatId: ChatId, messageIds: readonly ChatMessageId[]) => Done<ReplyOrdersState>;
  findLastBuyerLanguage: (chatId: ChatId) => Done<Readonly<{ language: TakingContent["language"]; otherLanguage: boolean }> | null>;
  findLastBuyerMessage: (chatId: ChatId) => Done<Readonly<{ at: Date; sentAt: Date | null }> | null>;
  /** The newest message with a turn received since then. */
  findLastTurn: (chatId: ChatId, since: Date) => Done<LastTurn | null>;
  findTakingMessages: (takingId: OrderTaking["id"]) => Done<readonly TakingMessage[]>;
  clock: () => Date;
}>;

export type TakingFacts = Readonly<{
  state: TakingState;
  /** What the taking has that can be saved in the order now. */
  save: SaveTakenDetailsInput | null;
  /** The day Yoyos saved has come: the next one the option offers, which the closing says and the order has to keep. */
  moveDay: Readonly<{ from: DispatchDate; to: DispatchDate }> | null;
  /** The newest message of the buyer with a turn, which a notice without an order opens. */
  newestMessageId: ChatMessageId | null;
}>;

/** The data after a saving of `save` made from `used`: a field the saving took is emptied unless the buyer gave another value meanwhile. */
export function withoutSaved(current: TakenData, used: TakenData, save: SaveTakenDetailsInput): TakenData {
  const taken: readonly (keyof TakenData)[] = [...(save.buyer ? ["buyerName", "phone"] as const : []),
    ...(save.delivery ? ["method", "place", "address", "agencyWords", "chosen", "document", "recipient"] as const : [])];
  return { ...current, ...Object.fromEntries(taken.filter((field) => isDeepStrictEqual(current[field], used[field])).map((field) => [field, emptyTakenData[field]])) };
}

type Pendings = Readonly<{ question: ReplyQuestion | null; stillMissing: TakingContent["stillMissing"]; withoutStock: TakingState["withoutStock"];
  missingProducts: TakingState["missingProducts"]; /** Whether no product holds the order back. */ complete: boolean }>;

const counts = (message: TakingMessage) => message.state === "sent" || message.state === "in_doubt";

/**
 * One doubtful product is asked per taking: the one a message already asked, or else the first with two candidates; it takes the question
 * before a product that lacks options, which is only named. Any other doubtful one is never asked and holds nothing back.
 */
function pendingsOf({ pendings, products }: ReplyOrdersState, messages: readonly TakingMessage[]): Pendings {
  const askedBefore = messages.flatMap((message) => counts(message) && message.content.question?.kind === "which_product" ? [message.content.question.pendingId] : []).at(-1);
  const doubtful = pendings.flatMap((pending) => {
    if (pending.subject.kind !== "product") return [];
    const candidates = pending.subject.candidates.flatMap((productId) => {
      const product = products.get(productId);
      return product && product.variants.length > 0 ? [{ productId, name: product.name }] : [];
    });
    return candidates.length >= 2 ? [{ id: pending.id, candidates }] : [];
  });
  const chosen = askedBefore === undefined ? doubtful[0] : doubtful.find(({ id }) => id === askedBefore);
  let question: ReplyQuestion | null = chosen ? { kind: "which_product", pendingId: chosen.id, products: chosen.candidates } : null;
  const stillMissing: TakingContent["stillMissing"][number][] = [];
  const withoutStock: TakingState["withoutStock"][number][] = [];
  const missingProducts: TakingState["missingProducts"][number][] = [];
  for (const pending of pendings) {
    if (pending.subject.kind !== "variant") continue;
    const product = products.get(pending.subject.productId);
    if (!product) continue;
    const options = missingOptions(product, pending.known).map((option) => option.name);
    const open = openOptions(product, pending.known, pending.quantity);
    if (open.kind === "without_stock") { withoutStock.push(product.productId); continue; }
    missingProducts.push({ productId: product.productId, options });
    if (open.kind === "ask" && !question) {
      question = { kind: "options", pendingId: pending.id, quantity: pending.quantity, product: product.name, known: pending.known, options: open.options };
    } else if (options.length > 0) stillMissing.push({ product: product.name, options });
  }
  return { question, stillMissing, withoutStock, missingProducts, complete: !chosen && !pendings.some((pending) => pending.subject.kind === "variant") };
}

/** Whether the row the buyer touched said another amount than it would now: the last message that said one is the one compared. */
function chosenChangedIn(data: TakenData, messages: readonly TakingMessage[], offers: NonNullable<TakingContent["list"]>["offers"] | null, total: Money | null): boolean {
  const { chosen } = data;
  if (!chosen) return false;
  const sent = messages.findLast((message) => counts(message) && (message.content.total !== null || Boolean(message.options?.some((option) => option.total !== null))));
  const isChosen = (option: Readonly<{ optionId: string; agencyId: string | null }>) => option.optionId === chosen.optionId && option.agencyId === chosen.agencyId;
  const said = sent?.content.total ?? sent?.options?.find(isChosen)?.total ?? null;
  const now = offers?.find(isChosen)?.total ?? total;
  return said !== null && now !== null && now.amount !== said.amount;
}

export type TakingQuote = Readonly<{ quote: ChatQuote | null; notCovered: boolean }>;
/** One quote per run for the same delivery: dropped when a saving is refused, which is how a changed price is seen. */
export type TakingQuotes = Map<string, TakingQuote>;

const noQuote: TakingQuote = { quote: null, notCovered: false };

/** The quote of the district of the delivery. A district that cannot be quoted is not covered. */
async function quoteFor(companyId: CompanyId, facts: DeliveryFacts, offered: OfferedTakingDelivery, capabilities: TakingCapabilities, quotes: TakingQuotes):
  Done<TakingQuote> {
  const { order, data } = facts;
  const method = methodOf(facts);
  const districtCode = districtOf(facts);
  if (!order || !districtCode || (method !== "home" && method !== "agency") || (order.delivery && !bringsDelivery(data))) return ok(noQuote);
  const saved = order.delivery?.method === "home" ? order.delivery.destination : null;
  const discount = order.discounts?.order?.amount.amount ?? 0;
  const input = { companyId, country: offered.country as never, districtCode,
    address: data.address ?? (saved && saved.districtCode === districtCode ? saved.address : null), instructions: null,
    products: { amount: Math.round((order.itemsTotal.amount - discount) * 100) / 100, currency: order.itemsTotal.currency }, kept: order.discounts?.freeDelivery ?? null };
  const key = JSON.stringify(input);
  const known = quotes.get(key);
  if (known) return ok(known);
  const quoted = await capabilities.quoteForChat(input);
  if (!quoted.success && quoted.error.code !== "INVALID_DISTRICT" && quoted.error.code !== "UNSUPPORTED_COUNTRY") return err(quoted.error);
  const answer: TakingQuote = quoted.success ? { quote: quoted.data, notCovered: false } : { quote: null, notCovered: true };
  quotes.set(key, answer);
  return ok(answer);
}

async function pickupFor(companyId: CompanyId, facts: DeliveryFacts, offered: OfferedTakingDelivery, capabilities: TakingCapabilities): Done<DeliveryFacts["pickup"]> {
  const { order } = facts;
  if (!order || !offered.pickupPoint || methodOf(facts) !== "store") return ok(null);
  const offers = await capabilities.activeFreeDeliveries(companyId);
  if (!offers.success) return offers;
  const discount = order.discounts?.order?.amount.amount ?? 0;
  const currency = order.itemsTotal.currency;
  const preview = capabilities.previewOrderTotal({ products: { amount: Math.round((order.itemsTotal.amount - discount) * 100) / 100, currency },
    savings: { amount: 0, currency }, kept: order.discounts?.freeDelivery ?? null, offers: offers.data }, { price: { amount: 0, currency }, deliveryPayment: "prepaid", extraFee: null, zoneId: null });
  return preview.success ? ok({ pickupPoint: offered.pickupPoint, total: preview.data.total }) : err({ code: "INVALID_STORED_DATA", message: preview.error.message });
}

function savedRowOf(order: DeliveryFacts["order"]): TakingState["savedRow"] {
  const delivery = order?.delivery;
  if (!delivery || delivery.method === "store") return null;
  return { optionId: delivery.pricing.optionId, agencyId: delivery.method === "agency" ? delivery.agency.id : null };
}

/** What the quote offers for a way of delivery, as the buyer names it. */
function offeredIn(quote: ChatQuote, method: "home" | "agency"): readonly OfferedDelivery[] {
  if (method === "home") return quote.home.map(({ optionId, name }) => ({ agencyId: null, optionId: optionId as DeliveryOptionId,
    optionIds: [optionId as DeliveryOptionId], name, address: "", location: { district: "", province: "" } }));
  return quote.agencies.level === "none" ? [] : quote.agencies.choices.map(({ rateId, agency }) => ({ agencyId: agency.id as DeliveryAgencyId,
    optionId: quote.optionOfRate.get(rateId)!, optionIds: quote.optionsOfAgency.get(agency.id) ?? [], name: agency.name, address: agency.address,
    location: agency.location! }));
}

/** The delivery meant, once paid or with the chat back with the seller; undefined when the data brings none or nothing can be quoted. */
function meantOf(facts: DeliveryFacts, messages: readonly TakingMessage[]) {
  const { data, order, quote } = facts;
  const method = methodOf(facts);
  const districtCode = districtOf(facts);
  if (!quote || !districtCode || (method !== "home" && method !== "agency") || !bringsDelivery(data)) return undefined;
  const { district, province } = quote.locations.deliveryDistrict(districtCode)!;
  const row = meantDelivery(data, order, messages, offeredIn(quote, method), method, districtCode, { district, province });
  return { row: row === "not_chosen" ? "none" as const : row, chosen: row !== "not_chosen",
    datum: method === "agency" ? "agency" as const : "delivery_option" as const, districtCode };
}

/** The saving of a paid delivery at what the buyer was told for it; at the current price when they were told no amount. */
function atPromise(facts: DeliveryFacts, save: SaveTakenDetailsInput["delivery"], meant: ReturnType<typeof meantOf>,
  messages: readonly TakingMessage[]): SaveTakenDetailsInput["delivery"] {
  if (!save || save.selection.method === "store" || !meant || meant.row === "none") return save;
  const promised = promisedRate(facts.data, facts.order, messages, meant.row, meant.districtCode);
  if (!promised) return save;
  return { selection: { ...save.selection, rateId: promised.rateId }, expectedPrice: promised.price, asQuoted: { freeDelivery: promised.freeDelivery } };
}

/** One notice per choice of the buyer: what they touched and wrote, never readable in the key. */
const choiceKey = ({ chosen, agencyWords }: TakenData) => createHash("sha256").update(JSON.stringify([chosen, agencyWords])).digest("hex").slice(0, 16);

type Closing = Readonly<{ state: ClosingState; moveDay: TakingFacts["moveDay"] }>;

/** Whether the last payment confirmed in the order was confirmed by the seller and not by the wallet notification. */
export function wasConfirmedByHand({ payments }: TakenOrder["order"]): boolean {
  const last = payments.flatMap((payment) => payment.status === "confirmed" ? [payment.data] : [])
    .sort((a, b) => a.confirmedAt.getTime() - b.confirmedAt.getTime()).at(-1);
  return last?.confirmedBy.kind === "seller";
}

/**
 * The day the closing says: the saved one while it has not come, else the next one when Yoyos chose it. A day of the seller that passed is not said,
 * and the day of an order that already left is neither moved nor said.
 */
async function closingDay(companyId: CompanyId, taking: OrderTaking, order: NonNullable<DeliveryFacts["order"]>, now: Date, capabilities: TakingCapabilities):
  Done<Readonly<{ dispatch: TakingContent["dispatch"]; moveDay: TakingFacts["moveDay"] }>> {
  const none = { dispatch: null, moveDay: null };
  const delivery = order.delivery;
  const saved = order.scheduledDispatchDate;
  if (!saved || !delivery || delivery.method === "store" || order.deliveryStatus !== "pending") return ok(none);
  const today = salesCalendarDay(now);
  const chosenByYoyos = saved === taking.savedDay;
  let day: DispatchDate | undefined = saved;
  if (chosenByYoyos ? saved <= today : saved < today) {
    if (!chosenByYoyos) return ok(none);
    const offered = await capabilities.readOptionDispatch(companyId, delivery.pricing.optionId);
    if (!offered.success) return offered;
    day = offered.data?.days[0];
  }
  if (!day) return ok(none);
  const arrival = order.deliveryTransitDays === null ? null : arrivalDate(day, order.deliveryTransitDays);
  return ok({ dispatch: { day, arrival }, moveDay: day === saved ? null : { from: saved, to: day } });
}

/** What a fully paid order is told, read from the order itself: never from what the buyer gave and was not saved. */
async function closingOf(companyId: CompanyId, taking: OrderTaking, taken: TakenOrder, language: TakingContent["language"], now: Date,
  capabilities: TakingCapabilities): Done<Closing> {
  const { order, stock } = taken;
  const confirmedByHand = wasConfirmedByHand(order);
  if (!order.delivery) return ok({ state: { stock, content: null, confirmedByHand }, moveDay: null });
  const day = await closingDay(companyId, taking, order, now, capabilities);
  if (!day.success) return day;
  const { delivery, destination } = savedChoice(order)!;
  const products = order.items.map((item) => ({ variantId: item.variantId, product: item.productName, values: Object.values(item.variantAttributes), quantity: item.quantity }));
  const content: TakingContent = { language, products, stillMissing: [], question: null, missing: [], methods: [], subtotal: null, discount: null, delivery,
    total: null, paymentMethods: [], list: null, destination, dispatch: day.data.dispatch, quoted: [], ...(order.deliveryStatus !== "pending" ? { left: true } : {}) };
  return ok({ state: { stock, content, confirmedByHand }, moveDay: day.data.moveDay });
}

/** Everything the plan of a taking reads, in one query of each kind; a quote is asked only when the step needs a price or a delivery may be saved. */
export async function takeFacts(companyId: CompanyId, taking: OrderTaking, stopped: boolean, deps: TakeFactsDependencies, quotes: TakingQuotes): Done<TakingFacts> {
  const { capabilities } = deps;
  const turn = await deps.findLastTurn(taking.chatId, taking.handedOverAt);
  if (!turn.success) return turn;
  const orders = await deps.readReplyState(taking.chatId, turn.data ? [turn.data.messageId] : []);
  if (!orders.success) return orders;
  const taken = taking.orderId ? await capabilities.readTakenOrder(taking.orderId, { companyId }) : ok(null);
  if (!taken.success) return taken;
  const offered = await capabilities.offeredDelivery(companyId);
  if (!offered.success) return offered;
  const payments = await capabilities.paymentMethods(companyId);
  if (!payments.success) return payments;
  const buyer = await deps.findLastBuyerMessage(taking.chatId);
  if (!buyer.success) return buyer;
  const language = await deps.findLastBuyerLanguage(taking.chatId);
  if (!language.success) return language;
  const messages = await deps.findTakingMessages(taking.id);
  if (!messages.success) return messages;

  const order = taken.data?.order ?? null;
  const { locations, coverage } = offered.data;
  const methods = offeredMethods(offered.data.pickupPoint !== null, coverage);
  // A way of receiving the store does not offer brings nothing to save.
  const data: TakenData = taking.data.method && !methods.includes(taking.data.method) ? { ...taking.data, method: null } : taking.data;
  const returned = taking.returnedAt !== null;
  const district = data.place && locations ? resolveDistrict(data.place, data.method, coverage, locations) : null;
  const base: DeliveryFacts = { data, order, methods, locations, district, quote: null, pickup: null };
  const pickup = await pickupFor(companyId, base, offered.data, capabilities);
  if (!pickup.success) return pickup;

  const waiting = pendingsOf(orders.data, messages.data);
  const { complete } = waiting;
  const lines = orders.data.order?.orderId === taking.orderId ? orders.data.order?.lines : undefined;
  const products: readonly ReplyLine[] = lines?.map(({ variantId, product, values, quantity }) => ({ variantId, product, values, quantity }))
    ?? order?.items.map((item) => ({ variantId: item.variantId, product: item.productName, values: Object.values(item.variantAttributes), quantity: item.quantity })) ?? [];
  const short = lines?.filter((line) => line.undeducted > line.stock).map((line) => line.productId) ?? [];
  const now = deps.clock();
  const countryLanguage = orders.data.countryLanguage;
  // The last language read from the buyer, else the handover's, else the country's.
  const spoken = language.data ? (language.data.otherLanguage ? countryLanguage : language.data.language) : data.language ?? countryLanguage;
  const discount = order?.discounts?.order?.amount ?? null;
  const payment = taken.data?.payment ?? null;
  const known = buyerOf(data, order);
  const paidSince = (made: NonNullable<typeof order>["payments"][number]) => made.status === "reported" || made.status === "confirmed"
    || (made.status === "rejected" && made.data.report.reportedAt >= taking.startedAt);

  const captured = taking.captureWithoutOrderAt !== null || Boolean(order?.payments.some(paidSince));
  let closing: Closing | null = null;
  if (taken.data && payment?.status === "paid") {
    const read = await closingOf(companyId, taking, taken.data, spoken, now, capabilities);
    if (!read.success) return read;
    closing = read.data;
  }

  const factsWith = ({ quote, notCovered }: TakingQuote): Readonly<{ facts: TakingFacts; choice: DeliveryChoice }> => {
    const priced: DeliveryFacts = { ...base, quote, pickup: pickup.data };
    const meant = captured || returned ? meantOf(priced, messages.data) : undefined;
    const choice = deliveryChoice({ ...priced, meant: meant?.row });
    const single = complete ? choice.single : null;
    const list = complete ? choice.list : null;
    // After a capture, or once the seller took the chat back, no amount is said: the choice is saved at the current price.
    const chosenChanged = !captured && !returned && chosenChangedIn(data, messages.data, list?.offers ?? null, single?.total ?? null);
    const draft: TakingContent = {
      language: spoken,
      products,
      stillMissing: waiting.stillMissing,
      question: waiting.question,
      missing: choice.missing,
      methods: choice.missing.includes("method") ? methods : [],
      subtotal: order && complete ? { amount: Math.round((order.itemsTotal.amount - (discount?.amount ?? 0)) * 100) / 100, currency: order.itemsTotal.currency } : null,
      discount,
      delivery: single?.delivery ?? null,
      total: single?.total ?? null,
      paymentMethods: payments.data.slice(0, 3),
      list,
      destination: single?.destination ?? null,
      dispatch: null,
      quoted: complete ? choice.quoted : [],
    };
    // A touched row that no longer says what Yoyos can still say again saves no delivery: the new amount is said first.
    const save: SaveTakenDetailsInput = {
      buyer: (data.buyerName || data.phone) && known.name && known.phone ? { name: known.name, phone: known.phone } : null,
      delivery: chosenChanged ? null : captured ? atPromise(priced, choice.save, meant, messages.data) : choice.save,
    };
    return { choice, facts: {
      save: order && (save.buyer || save.delivery) ? save : null,
      moveDay: closing?.moveDay ?? null,
      newestMessageId: turn.data?.messageId ?? null,
      state: {
        takingId: taking.id,
        now,
        finished: taking.finishedAt !== null,
        stopped,
        returned,
        handedOverAt: taking.handedOverAt,
        order: order && { cancelled: order.cancelled, paid: payment?.status === "paid" ? "full" : (payment?.paidAmount.amount ?? 0) > 0 ? "partly" : "none" },
        productsAlive: orders.data.pendings.length > 0,
        held: turn.data !== null && stopsReply({ messageId: turn.data.messageId, outcomes: orders.data.outcomes.get(turn.data.messageId)!, reading: turn.data.reading,
          waitedForPause: false }),
        withoutStock: [...new Set([...short, ...waiting.withoutStock])],
        windowOpen: buyer.data !== null && buyer.data.sentAt !== null && now.getTime() - buyer.data.at.getTime() < replyWindowMs,
        captured,
        buyerLastAt: buyer.data?.at ?? null,
        messages: messages.data,
        missingNotified: taking.missingNotifiedAt !== null,
        districtNotCovered: choice.districtNotCovered || notCovered,
        computable: order !== null && complete && (single !== null || list !== null),
        savedRow: savedRowOf(order),
        chosenChanged,
        notSaved: meant?.row === "none"
          ? { datum: meant.datum, districtCode: meant.districtCode, choice: meant.chosen ? choiceKey(data) : null } : null,
        draft,
        missingProducts: waiting.missingProducts,
        closing: closing?.state ?? null,
      },
    } };
  };

  const unpriced = factsWith(noQuote);
  // A returned taking only needs prices to save what is new.
  if (stopped || (returned && !bringsDelivery(data))) return ok(unpriced.facts);
  const mayBeSaved = order !== null && bringsDelivery(data) && unpriced.choice.missing.every(isChoice);
  const planned = planTaking(unpriced.facts.state);
  const speaks = planned.step.kind === "write" || planned.notices.some((notice) => notice.kind === "data_missing");
  // Nobody will ask the buyer again in these, and a paid order may end in this run: a delivery that is gone is seen now or never. Without the
  // document nothing can be saved, so only this asks for the quote that shows it.
  const paid = unpriced.facts.state.order?.paid;
  const lastLookAtDelivery = bringsDelivery(data)
    && (paid === "full" || ((returned || paid === "partly") && unpriced.choice.missing.includes("document")));
  if (!mayBeSaved && !speaks && !lastLookAtDelivery) return ok(unpriced.facts);
  const quoted = await quoteFor(companyId, base, offered.data, capabilities, quotes);
  return quoted.success ? ok(factsWith(quoted.data).facts) : quoted;
}
