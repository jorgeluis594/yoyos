import { isDeepStrictEqual } from "node:util";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import type { Money } from "@shared/money";
import type { ChatTurn } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { TakingCapabilities, OfferedTakingDelivery } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import { openOptions, missingOptions } from "@core/src/features/automatic-replies/domain/option-values";
import { isStopped as stopsReply } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import { offeredMethods, resolveDistrict } from "@core/src/features/automatic-replies/domain/taking/delivery";
import { bringsDelivery, buyerOf, deliveryChoice, districtOf, methodOf, type DeliveryChoice, type DeliveryFacts } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import { isChoice, planTaking, type TakingMessage, type TakingState } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { meantDelivery, promisedRate, type OfferedDelivery } from "@core/src/features/automatic-replies/domain/taking/promised-delivery";
import { emptyTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { SaveTakenDetailsInput } from "@core/src/features/orders/application/save-taken-details";
import type { DeliveryAgencyId } from "@core/src/features/delivery-settings/domain/delivery-agency";
import type { DeliveryOptionId } from "@core/src/features/delivery-settings/domain/delivery-zone";
import type { ChatQuote } from "@core/src/features/delivery-settings/domain/chat-quote";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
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
    kept: order.discounts?.freeDelivery ?? null, offers: offers.data }, { price: { amount: 0, currency }, deliveryPayment: "prepaid", extraFee: null, zoneId: null });
  return preview.success ? ok({ pickupPoint: offered.pickupPoint, total: preview.data.total }) : err({ code: "INVALID_STORED_DATA", message: preview.error.message });
}

function savedRowOf(order: DeliveryFacts["order"]): TakingState["savedRow"] {
  const delivery = order?.delivery;
  if (!delivery || delivery.method === "store") return null;
  return { optionId: delivery.pricing.optionId, agencyId: delivery.method === "agency" ? delivery.agency.id : null };
}

/** What the quote offers for a way of delivery, as the buyer names it. */
function offeredIn(quote: ChatQuote, method: "home" | "agency"): readonly OfferedDelivery[] {
  if (method === "home") return quote.home.map(({ optionId, name }) =>
    ({ agencyId: null, optionIds: [optionId as DeliveryOptionId], name, address: "", location: { district: "", province: "" } }));
  return quote.agencies.level === "none" ? [] : quote.agencies.choices.map(({ agency }) => ({ agencyId: agency.id as DeliveryAgencyId,
    optionIds: quote.optionsOfAgency.get(agency.id) ?? [], name: agency.name, address: agency.address, location: agency.location! }));
}

/**
 * Once paid, or with the chat back with the seller, the delivery the buyer means is never replaced by another. After a capture it is saved at what
 * they were told.
 */
function keptPromise(facts: DeliveryFacts, choice: DeliveryChoice, messages: readonly TakingMessage[], captured: boolean):
  Readonly<{ save: SaveTakenDetailsInput["delivery"]; gone: "agency" | "delivery_option" | null }> {
  const { data, order, quote } = facts;
  const method = methodOf(facts);
  const districtCode = districtOf(facts);
  const { save } = choice;
  if (!quote || !districtCode || (method !== "home" && method !== "agency") || !bringsDelivery(data)) return { save, gone: null };
  const meant = meantDelivery(data, order, messages, offeredIn(quote, method), method, districtCode);
  const saving = choice.quoted.length === 1 ? choice.quoted[0]! : null;
  // Another agency than the one meant would take its place, as one that is gone.
  if (meant === "gone" || (meant && saving && meant.agencyId !== saving.agencyId)) return { save: null, gone: method === "agency" ? "agency" : "delivery_option" };
  const promised = captured && saving ? promisedRate(data, order, messages, meant ?? saving, districtCode) : null;
  if (!promised || !save || save.selection.method === "store") return { save, gone: null };
  return { save: { selection: { ...save.selection, rateId: promised.rateId }, expectedPrice: promised.price, asQuoted: { freeDelivery: promised.freeDelivery } }, gone: null };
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

  const factsWith = ({ quote, notCovered }: TakingQuote): Readonly<{ facts: TakingFacts; choice: DeliveryChoice }> => {
    const choice = deliveryChoice({ ...base, quote, pickup: pickup.data });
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
    const promise = captured || returned ? keptPromise({ ...base, quote, pickup: pickup.data }, choice, messages.data, captured)
      : { save: choice.save, gone: null };
    // A touched row that no longer says what Yoyos can still say again saves no delivery: the new amount is said first.
    const save: SaveTakenDetailsInput = {
      buyer: (data.buyerName || data.phone) && known.name && known.phone ? { name: known.name, phone: known.phone } : null,
      delivery: chosenChanged ? null : promise.save,
    };
    return { choice, facts: {
      save: order && (save.buyer || save.delivery) ? save : null,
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
        promiseGone: promise.gone,
        draft,
        missingProducts: waiting.missingProducts,
      },
    } };
  };

  const unpriced = factsWith(noQuote);
  // A returned taking only needs prices to save what is new.
  if (stopped || (returned && !bringsDelivery(data))) return ok(unpriced.facts);
  const mayBeSaved = order !== null && bringsDelivery(data) && unpriced.choice.missing.every(isChoice);
  const planned = planTaking(unpriced.facts.state);
  const speaks = planned.step.kind === "write" || planned.notices.some((notice) => notice.kind === "data_missing");
  // A paid order ends in this run: a delivery that is gone is seen now or never.
  const lastLookAtDelivery = unpriced.facts.state.order?.paid === "full" && bringsDelivery(data);
  if (!mayBeSaved && !speaks && !lastLookAtDelivery) return ok(unpriced.facts);
  const quoted = await quoteFor(companyId, base, offered.data, capabilities, quotes);
  return quoted.success ? ok(factsWith(quoted.data).facts) : quoted;
}
