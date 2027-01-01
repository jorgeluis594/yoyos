import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId } from "@shared/identity";
import { locationsFor } from "@shared/countries/locations";
import type { ChatTurn } from "@core/src/features/automatic-replies/application/advance-chat-replies";
import type { TakingCapabilities, OfferedTakingDelivery } from "@core/src/features/automatic-replies/application/taking/taking-capabilities";
import { openOptions, missingOptions } from "@core/src/features/automatic-replies/domain/option-values";
import { isStopped as stopsReply } from "@core/src/features/automatic-replies/domain/plan-reply";
import type { ReplyLine, ReplyQuestion } from "@core/src/features/automatic-replies/domain/reply-content";
import { offeredMethods, resolveDistrict } from "@core/src/features/automatic-replies/domain/taking/delivery";
import { bringsDelivery, buyerOf, deliveryChoice, districtOf, methodOf, type DeliveryFacts } from "@core/src/features/automatic-replies/domain/taking/delivery-choice";
import type { OrderTaking } from "@core/src/features/automatic-replies/domain/taking/order-taking";
import type { TakingMessage, TakingState } from "@core/src/features/automatic-replies/domain/taking/plan-taking";
import { emptyTakenData, type TakenData } from "@core/src/features/automatic-replies/domain/taking/taken-data";
import type { TakingContent } from "@core/src/features/automatic-replies/domain/taking/taking-content";
import type { SaveTakenDetailsInput } from "@core/src/features/orders/application/save-taken-details";
import type { ChatQuote } from "@core/src/features/delivery-settings/application/quote-for-chat";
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

/** The part of the data that a saving of `save` leaves saved, emptied. */
export function withoutSaved(data: TakenData, save: SaveTakenDetailsInput): TakenData {
  const { method, place, address, agencyWords, chosen, document, recipient } = emptyTakenData;
  return { ...data, ...(save.buyer ? { buyerName: null, phone: null } : {}),
    ...(save.delivery ? { method, place, address, agencyWords, chosen, document, recipient } : {}) };
}

type Pendings = Readonly<{ question: ReplyQuestion | null; stillMissing: TakingContent["stillMissing"]; withoutStock: TakingState["withoutStock"];
  missingProducts: TakingState["missingProducts"] }>;

/** The first product with options to choose, or else the first doubtful one, is asked; the other incomplete ones are only named. */
function pendingsOf({ pendings, products }: ReplyOrdersState): Pendings {
  let question: ReplyQuestion | null = null;
  const stillMissing: TakingContent["stillMissing"][number][] = [];
  const withoutStock: TakingState["withoutStock"][number][] = [];
  const missingProducts: TakingState["missingProducts"][number][] = [];
  const variantsFirst = [...pendings].sort((one, other) => Number(one.subject.kind === "product") - Number(other.subject.kind === "product"));
  for (const pending of variantsFirst) {
    if (pending.subject.kind === "variant") {
      const product = products.get(pending.subject.productId);
      if (!product) continue;
      const options = missingOptions(product, pending.known).map((option) => option.name);
      const open = openOptions(product, pending.known, pending.quantity);
      if (open.kind === "without_stock") { withoutStock.push(product.productId); continue; }
      missingProducts.push({ productId: product.productId, options });
      if (open.kind === "ask" && !question) {
        question = { kind: "options", pendingId: pending.id, quantity: pending.quantity, product: product.name, known: pending.known, options: open.options };
      } else if (options.length > 0) stillMissing.push({ product: product.name, options });
    } else {
      const candidates = pending.subject.candidates.flatMap((productId) => {
        const product = products.get(productId);
        return product && product.variants.length > 0 ? [{ productId, name: product.name }] : [];
      });
      if (!question && candidates.length >= 2) question = { kind: "which_product", pendingId: pending.id, products: candidates };
    }
  }
  return { question, stillMissing, withoutStock, missingProducts };
}

/** Whether the row the buyer touched said another total than it would now. */
function chosenChangedIn(data: TakenData, messages: readonly TakingMessage[], offers: NonNullable<TakingContent["list"]>["offers"] | null, total: number | null): boolean {
  const { chosen } = data;
  if (!chosen) return false;
  const sent = messages.findLast((message) => message.options !== null && (message.state === "sent" || message.state === "in_doubt"));
  const said = sent?.options?.find((option) => option.optionId === chosen.optionId && option.agencyId === chosen.agencyId);
  const now = offers?.find((offer) => offer.optionId === chosen.optionId && offer.agencyId === chosen.agencyId)?.total?.amount ?? total;
  return said?.total !== undefined && said.total !== null && now !== null && now !== said.total.amount;
}

/** The quote of the district, only when the step needs a price or a delivery to save. A district that cannot be quoted is not covered. */
async function quoteFor(companyId: CompanyId, facts: DeliveryFacts, offered: OfferedTakingDelivery, capabilities: TakingCapabilities):
  Done<Readonly<{ quote: ChatQuote | null; notCovered: boolean }>> {
  const none = ok({ quote: null, notCovered: false });
  const { order, data } = facts;
  const method = methodOf(facts);
  const districtCode = districtOf(facts);
  if (!order || !districtCode || (method !== "home" && method !== "agency") || (order.delivery && !bringsDelivery(data))) return none;
  const savedAddress = order.delivery?.method === "home" ? order.delivery.destination.address : null;
  const discount = order.discounts?.order?.amount.amount ?? 0;
  const quoted = await capabilities.quoteForChat({ companyId, country: offered.country as never, districtCode, address: data.address ?? savedAddress, instructions: null,
    products: { amount: Math.round((order.itemsTotal.amount - discount) * 100) / 100, currency: order.itemsTotal.currency }, kept: order.discounts?.freeDelivery ?? null });
  if (quoted.success) return ok({ quote: quoted.data, notCovered: false });
  return quoted.error.code === "PERSISTENCE_UNAVAILABLE" ? err(quoted.error) : ok({ quote: null, notCovered: true });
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

/** Everything the plan of a taking reads, in one query of each kind. */
export async function takeFacts(companyId: CompanyId, taking: OrderTaking, stopped: boolean, deps: TakeFactsDependencies): Done<TakingFacts> {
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
  const locations = locationsFor(offered.data.country);
  const methods = offeredMethods(offered.data.pickupPoint !== null, offered.data.coverage);
  const { data } = taking;
  const district = data.place && locations ? resolveDistrict(data.place, data.method, offered.data.coverage, locations) : null;
  const base: DeliveryFacts = { data, order, methods, locations, district, quote: null, pickup: null };
  // A returned taking only needs prices to save what is new.
  const priced = !stopped && (taking.returnedAt === null || bringsDelivery(data));
  const quoted = priced ? await quoteFor(companyId, base, offered.data, capabilities) : ok({ quote: null, notCovered: false });
  if (!quoted.success) return quoted;
  const pickup = await pickupFor(companyId, base, offered.data, capabilities);
  if (!pickup.success) return pickup;
  const choice = deliveryChoice({ ...base, quote: quoted.data.quote, pickup: pickup.data });

  const waiting = pendingsOf(orders.data);
  const complete = orders.data.pendings.length === 0;
  const lines = orders.data.order?.orderId === taking.orderId ? orders.data.order?.lines : undefined;
  const products: readonly ReplyLine[] = lines?.map(({ variantId, product, values, quantity }) => ({ variantId, product, values, quantity }))
    ?? order?.items.map((item) => ({ variantId: item.variantId, product: item.productName, values: Object.values(item.variantAttributes), quantity: item.quantity })) ?? [];
  const short = lines?.filter((line) => line.undeducted > line.stock).map((line) => line.productId) ?? [];
  const now = deps.clock();
  const countryLanguage = orders.data.countryLanguage;
  const discount = order?.discounts?.order?.amount ?? null;
  const single = complete ? choice.single : null;
  const list = complete ? choice.list : null;
  const draft: TakingContent = {
    language: !language.data || language.data.otherLanguage ? countryLanguage : language.data.language,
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
  };
  const payment = taken.data?.payment ?? null;
  const known = buyerOf(data, order);
  const save: SaveTakenDetailsInput = {
    buyer: (data.buyerName || data.phone) && known.name && known.phone ? { name: known.name, phone: known.phone } : null,
    delivery: choice.save,
  };
  return ok({
    save: order && (save.buyer || save.delivery) ? save : null,
    newestMessageId: turn.data?.messageId ?? null,
    state: {
      takingId: taking.id,
      now,
      finished: taking.finishedAt !== null,
      stopped,
      returned: taking.returnedAt !== null,
      handedOverAt: taking.handedOverAt,
      order: order && { cancelled: order.cancelled, paid: payment?.status === "paid" ? "full" : (payment?.paidAmount.amount ?? 0) > 0 ? "partly" : "none" },
      productsAlive: !complete,
      held: turn.data !== null && stopsReply({ messageId: turn.data.messageId, outcomes: orders.data.outcomes.get(turn.data.messageId)!, reading: turn.data.reading,
        waitedForPause: false }),
      withoutStock: [...new Set([...short, ...waiting.withoutStock])],
      windowOpen: buyer.data !== null && buyer.data.sentAt !== null && now.getTime() - buyer.data.at.getTime() < replyWindowMs,
      captured: taking.captureWithoutOrderAt !== null || Boolean(order?.payments.some((made) => made.status === "reported" || made.status === "confirmed")),
      buyerLastAt: buyer.data?.at ?? null,
      messages: messages.data,
      missingNotified: taking.missingNotifiedAt !== null,
      districtNotCovered: choice.districtNotCovered || quoted.data.notCovered,
      computable: order !== null && complete && (single !== null || list !== null),
      chosenChanged: chosenChangedIn(data, messages.data, list?.offers ?? null, single?.total.amount ?? null),
      draft,
      missingProducts: waiting.missingProducts,
    },
  });
}
