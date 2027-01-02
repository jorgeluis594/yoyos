import { lockInvoiceRequestOrders, saveInvoiceRequest } from "@core/src/features/orders/infrastructure/document-request-repository";
import { mentionsInvoice } from "@core/src/features/orders/infrastructure/reader/stages/intent/invoice-request-words";
import { insertPhotoSearch } from "@core/src/features/orders/infrastructure/chat-photo-search-repository";
import { emptyPhotoSearch, type PhotoSearch } from "@core/src/features/products/domain/photo-search";
import { findUnverdictedChanges, saveMessageChanges } from "@core/src/features/orders/infrastructure/message-change-repository";
import type { OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { map, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { prisma, withinTransaction, withTenantIsolation } from "@core/src/shared/infrastructure/persistance";
import { createVisualSearch, products, type ImageEmbedder } from "@core/src/features/products/composition";
import { emptyTagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import { identifyProductsInImage, type IdentifyProductsDependencies, type ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import { catalogSearchReadiness } from "@core/src/features/products/application/catalog-search-readiness";
import { productPresence } from "@core/src/features/products/infrastructure/catalog-search-readiness";
import { hasIndexedProducts } from "@core/src/features/products/infrastructure/image-embeddings";
import { readQrCodes } from "@core/src/shared/images/infrastructure/qr-code-reader";
import { orderDiscountDependencies } from "@core/src/features/orders/discount-composition";
import { findVariantPricing, findProductIdsOfVariants, findVariantStock } from "@core/src/features/products";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import { setVariantStatus } from "@core/src/features/products/infrastructure/variant-repository";
import { saveCheckoutBuyer, saveCheckoutConfirmed } from "@core/src/features/orders/infrastructure/checkout-repository";
import { cancelOrder } from "@core/src/features/orders/application/cancel-order";
import { reportPayment } from "@core/src/features/orders/application/report-payment";
import { registerPayment } from "@core/src/features/orders/application/register-payment";
import { voidPayment } from "@core/src/features/orders/application/void-payment";
import type { ImageId as PaymentImageId } from "@core/src/features/orders/domain/payment";
import { createReaderStagePorts, loadReadingContext, receptionDependencies, publishStockEvent, saveChatItemChanges, takenOrders, voucherDependencies } from "@core/src/features/orders/composition";
import { createReadingDeadline, withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import { readReadingLimits } from "@core/src/features/orders/infrastructure/reading-budgets-env";
import { findChangeNoticeFacts } from "@core/src/features/orders/infrastructure/order-review-repository";
import type { MessageTrace, TraceShadow } from "@core/src/features/orders/domain/reader/trace";
import type { ReadChatMessage } from "@core/src/features/orders/application/read-chat-message";
import { createLegacyShadowReader } from "@core/src/features/orders/application/reader/legacy-shadow-reader";
import { readChatReaderEnv } from "@core/src/features/orders/infrastructure/chat-reader-env";
import { priceOf } from "@core/src/shared/infrastructure/model-prices";
import { buildMessageTrace } from "@core/src/features/orders/application/reader/build-message-trace";
import { type ImageBytes, type MatchConfidence } from "@core/src/features/products/domain/image-identification";
import { applyChatMessage, isRetryableChatMessageError, type ApplyChatMessageDependencies, type ChatMessageLimits, type ApplyChatMessageOutcome, type ApplyChatMessageError } from "@core/src/features/orders/application/apply-chat-message";
import { chatMessageDeadlineMs } from "@core/src/features/orders/application/chat-message-policy";
import { allocateOrderNumber, findChatOrderTarget, findChatOrderTargetForUpdate, findChatOrdersOpenedSince, findOrderAggregate, findOrderForUpdate, recordProcessedMessage, saveCancellation, saveCompletion, savePayment, savePendingOrder, updatePayment } from "@core/src/features/orders/infrastructure/order-repository";
import { settleUnreviewedChanges } from "@core/src/features/orders/infrastructure/order-review-repository";
import { findOutcome, recordOutcome } from "@core/src/features/orders/infrastructure/chat-message-outcome-repository";
import { branches } from "@core/src/features/branches/composition";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import { findChatMemory, findChatPendings, findChatPendingsForUpdate, noChatMemory, saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { deleteUnrecognizedPendings, findAnsweredUnrecognizedForUpdate, markUnrecognizedAnswered } from "@core/src/features/orders/infrastructure/unrecognized-pending-repository";
import { findLiveResolutions, markResolutionRepeated } from "@core/src/features/orders/infrastructure/pending-resolution-repository";
import { hasOutgoingMessageBetween } from "@core/src/features/chats/composition";
import { createChatReaderFromEnv } from "@core/src/features/orders/infrastructure/chat-reader-from-env";
import { readChatMessageLimits } from "@core/src/features/orders/infrastructure/chat-message-limits-env";
import type { ChatPending, ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { CompanyId, ContactId, OrderId, OrderItemId, PaymentId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts";
import { chatOrderBuyerCopy } from "@core/src/features/orders/domain/chat-order";
import { findOrderSourceMessage } from "@core/src/features/chats/composition";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import { metered, type ModelCall } from "@core/evals/lib/model-meter";
import { changedLinesOf, type ChangedLine } from "@core/evals/lib/changed-lines";
import { catalogOf, describeVariantId, findVariant, productById, productIdOf, variantIdOf, type CatalogScope, type ProductKey } from "@core/evals/fixtures/catalog";
import type { EarlierMessage, EventStep, MessageInput, MessageStep, OrderLine, PendingSeed } from "@core/evals/cases/schema";
import { readRegisteredImage, registerImageFile, scopeOfCompany, companyIdOfScope, sellerOfCompany } from "@core/evals/lib/eval-catalog";
import { SimulatedClock, runConversationSteps, type StepResult } from "@core/evals/lib/conversation";
import { registerShipment } from "@core/src/features/orders/application/fulfill-order";
import { orderStockReader } from "@core/src/features/orders/infrastructure/order-stock-reader";
import { findDocumentClosedOrderIds, findOrderClosing } from "@core/src/features/orders/infrastructure/order-closing-repository";

/**
 * The production code path of message-to-order, wired as `orders/composition.ts` and `products/composition.ts` wire it, against the
 * test database. Faked: image storage (fixture files) and, in the interpretation pass only, the photo identification. Nothing publishes
 * events, so no notice reaches WhatsApp or push. Model answers are observed by wrapping the model ports, never changed.
 */

/**
 * A model certainty and the production gate it is compared with. Only the visual search has a gate on reading a message (technical
 * design §2): `visual_none` is the vision chooser's «none», reported apart, and `shows_product` its probability that the photo shows a
 * product, at its 0.5 gate, with «product» or «not_product» as pick.
 */
export type CertaintySource = "visual" | "visual_none" | "shows_product";
/** `pick` is the model's own answer, independent of what the gate then decided: the product key chosen for a photo (null for «none»). */
export type Certainty = Readonly<{ source: CertaintySource; confidence: number; gate: number; pick?: string | null; detail?: string }>;

/** What the models decided while one case ran, and the reading trace the staged `applyChatMessage` built for it (null when no reading ran). */
export type Observation = { certainties: Certainty[]; trace: MessageTrace | null };

/** The production gate of the «shows a product» certainty: the locator answers yes or no, so it is a certainty of one or zero. */
const showsProductGate = 0.5;

const newObservation = (): Observation => ({ certainties: [], trace: null });
const observed = new AsyncLocalStorage<Observation>();
const current = () => observed.getStore();
const observe = (certainty: Certainty) => current()?.certainties.push(certainty);

/** Runs `work` and returns what the models decided during it. */
export async function observing<T>(work: () => Promise<T>): Promise<Readonly<{ value: T; observation: Observation }>> {
  const observation = newObservation();
  const value = await observed.run(observation, work);
  return { value, observation };
}

/** The reading trace the running case's last applied message built, or null when none was built. */
export const observedTrace = (): MessageTrace | null => current()?.trace ?? null;

/** Forgets what an earlier attempt observed, so a retried message reports only the scored attempt. */
function resetObservation(): void {
  const observation = current();
  if (observation) Object.assign(observation, newObservation());
}

/** The company a case runs in: the committed eval company, or the private one of an `EVAL_PRIVATE_DIR` run. */
export type EvalCompany = Readonly<{ companyId: string; sellerId: string; scope: CatalogScope }>;
export const companyOf = (scope: CatalogScope): EvalCompany => {
  const companyId = companyIdOfScope(scope);
  return { companyId, sellerId: sellerOfCompany(companyId), scope: scopeOfCompany(companyId) };
};

const inTenant = <T>(company: EvalCompany, work: () => PromiseLike<T>): Promise<T> => withTenantIsolation(company.companyId, async () => await work());

type Env = Readonly<Record<string, string | undefined>>;

export type ProductionPath = ReturnType<typeof createProductionPath>;

/** Builds the real clients from the env once per suite; throws when the providers are not configured. */
export function createProductionPath(env: Env, reader: "staged" | "legacy" = "staged") {
  // The staged stages are built by the orders composition from the same env on first use; only the legacy baseline needs its own client.
  const legacyReader = reader === "legacy" ? createChatReaderFromEnv(env) : null;
  const visualSetup = createVisualSearch(env);
  if ((reader === "legacy" && !legacyReader) || !visualSetup.visual || !visualSetup.embedder) throw new Error("The production path needs OPENAI_API_KEY");
  const visual = { ...visualSetup.visual, readImage: readRegisteredImage,
    locateProduct: async (input: Parameters<NonNullable<typeof visualSetup.visual>["locateProduct"]>[0], signal?: AbortSignal) => {
      const located = await visualSetup.visual!.locateProduct(input, signal);
      // The locator is the only not-a-product guard: «not_product» is recorded as a zero certainty that the photo shows a product, any other answer as one.
      if (located.success) {
        const shows = located.data.location.kind === "not_product" ? "not_product" : "product";
        observe({ source: "shows_product", confidence: shows === "product" ? 1 : 0, gate: showsProductGate, pick: shows, detail: `${shows} (${located.data.location.kind})` });
      }
      return located;
    },
    chooseProduct: async (input: Parameters<NonNullable<typeof visualSetup.visual>["chooseProduct"]>[0], signal?: AbortSignal) => {
      const chosen = await visualSetup.visual!.chooseProduct(input, signal);
      // Every answer is recorded: the product (gated at the match confidence) or «none»; a doubt between products has no confidence and counts as none.
      if (chosen.success) {
        const { choice } = chosen.data;
        const product = choice.kind === "product" ? productById(choice.productId)?.key ?? choice.productId : null;
        observe({ source: product === null ? "visual_none" : "visual", confidence: choice.kind === "product" ? choice.confidence : 0, gate: visualSetup.visual!.minConfidence,
          pick: product, detail: product ?? choice.kind });
      }
      return chosen;
    } };
  const imageIdentification: IdentifyProductsDependencies = {
    readQrCodes,
    visual,
  };
  const readiness = { visualModel: visual.model, productPresence, hasIndexedProducts };
  const limits = readChatMessageLimits(env);
  const wiring: Wiring = { legacyReader, legacyModel: readChatReaderEnv(env).AI_READER_MODEL, readiness, imageIdentification, limits };

  return {
    /** The production gate of the visual search. */
    gates: { visual: visualSetup.visual.minConfidence },
    embedder: visualSetup.embedder as ImageEmbedder,
    identifyImage: (image: ImageBytes, caption: string | null = null) => inTenant(companyOf("eval"), () => identifyProductsInImage({ image, caption, recentProductIds: [], vocabulary: emptyTagVocabulary, recentMessages: [] }, imageIdentification)),
    /** Applies one message through apply-chat-message, seeding the open order first; `photos` says how the photo is identified. */
    applyMessage: (input: MessageInput, photos: "fixed" | "real", scope: CatalogScope = "eval") => applyMessage(input, photos, wiring, companyOf(scope)),
    /** The legacy single-call reader on one text message, read-only (EVAL_READER=legacy): its answer and the time it took. */
    readLegacy: (input: MessageInput, scope: CatalogScope = "eval") => readLegacy(input, wiring, companyOf(scope)),
    /** Applies a conversation: one chat, its messages and events in order on one simulated clock. */
    applyConversation: (steps: readonly ConversationStepInput[], scope: CatalogScope = "eval", start: ChatStart = noStart) => applyConversation(steps, wiring, companyOf(scope), start),
  };
}

/** The state a chat starts in (cases/schema.ts `startState`): applied before the first message or step. */
export type ChatStart = Readonly<{ earlier?: readonly EarlierMessage[]; order: readonly OrderLine[]; pendings: readonly PendingSeed[]; orderState?: "closed" | "sent" | "pickup"; earlierOrder?: readonly OrderLine[]; automaticIssue?: true }>;
const noStart: ChatStart = { order: [], pendings: [] };

type ConversationStepInput = Parameters<typeof runConversationSteps>[0][number];

type Wiring = Readonly<{
  /** The legacy reader for the E1 baseline; null on the staged path. */
  legacyReader: ReadChatMessage | null;
  legacyModel: string;
  readiness: Parameters<typeof catalogSearchReadiness>[0];
  imageIdentification: IdentifyProductsDependencies;
  limits: ChatMessageLimits;
}>;

/** What seeding a start needs of the wiring: seeding photos pass through `applyChatMessage` with no reader, so no model is called. */
const evalReadingLimits = (() => {
  const limits = readReadingLimits(process.env);
  if (!limits.success) throw new Error(limits.error.message);
  return limits.data;
})();

type SeedWiring = Pick<Wiring, "readiness" | "limits">;

type Persistence = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

function dependencies(wiring: SeedWiring, identify: ApplyChatMessageDependencies["identifyProductsInImage"], company: EvalCompany, clock: () => Date,
  findProductsForReading: ApplyChatMessageDependencies["findProductsForReading"] = (productIds) => products.findProductsForReading(productIds), automaticIssue = false): ApplyChatMessageDependencies {
  // The private company has no indexed photos: its catalog counts as searchable once it has active products.
  const readiness = company.scope === "private" ? { ...wiring.readiness, hasIndexedProducts: async () => ok(true) } : wiring.readiness;
  return {
    ...orderDiscountDependencies,
    replies: null,
    // Evals have no order taking, so no capture is ever read or registered.
    readCapture: async () => null,
    registerTakenCapture: takenOrders.registerTakenCapture,
    reception: receptionDependencies(),
    voucher: voucherDependencies(),
    // Per case and not the company's setting: every case shares the company.
    findAutomaticIssueSince: async () => ok(automaticIssue ? clock() : null),
    saveInvoiceRequest,
    lockInvoiceRequestOrders,
    mentionsInvoice,
    findOutcome,
    savePhotoSearch: insertPhotoSearch,
    findSourceMessage: async (id) => {
      const found = await findOrderSourceMessage(id);
      if (!found.success || !found.data) return found as Result<null, Persistence>;
      const message = found.data;
      return ok({ ...message, companyId: message.companyId as string as CompanyId, chatId: message.chatId as ChatId,
        contactId: message.contactId as ContactId, uploadedByUserId: message.uploadedByUserId as string | null as UserId | null, imageId: message.imageId as ImageId | null });
    },
    findOrderClosing,
    findDocumentClosedOrderIds,
    findChatOrderTarget: (chatId, closing) => findChatOrderTarget(chatId, closing, findProductIdsOfVariants),
    publishStockEvent: (payload) => publishStockEvent("order_edited", payload),
    publishStockIncreased: (warehouseId, variantIds) => publishStockEvent("product_stock_increased", { companyId: company.companyId as CompanyId, warehouseId, variantIds }),
    findVariantStock: orderStockReader(findVariantStock),
    findVariantPricing,
    findChatOrdersOpenedSince,
    findChatPendings,
    findChatPendingsForUpdate,
    findChatMemory,
    findAnsweredUnrecognizedForUpdate,
    deleteUnrecognizedPendings,
    markUnrecognizedAnswered,
    hasOutgoingMessageBetween,
    findLiveResolutions,
    markResolutionRepeated,
    saveChatPendings,
    findRecentPhotoProducts: async () => ok([]),
    recordCaseResolution: async () => ok(null),
    saveScreenshotCase: async () => ok(null),
    readImage: (imageId) => readRegisteredImage(imageId),
    identifyProductsInImage: identify,
    loadReadingContext: (message, target, pendings, photoMemory, closing, reply) => loadReadingContext(message, target, pendings, photoMemory, closing, reply),
    findMentionCandidates: (mentions) => products.findMentionCandidates(mentions),
    findProductsForReading,
    findTagVocabulary: () => products.findTagVocabulary(),
    // The eval path reads through the staged stages; T16 wires the fake mode and the compare command on top of it.
    get stages() { return createReaderStagePorts(); },
    createDeadline: (budgetMs, meta, jobSignal) => createReadingDeadline(budgetMs, meta, Date.now, jobSignal).signal,
    withAbort,
    findChangeNoticeFacts,
    buildMessageTrace,
    // The reading trace is the per-stage scoring input (lib/staged-answer.ts): it is kept for the case that is running and stored nowhere.
    saveMessageTrace: async (trace) => { const observation = current(); if (observation) observation.trace = trace; return ok(null); },
    shadowReader: null,
    catalogSearchReadiness: () => catalogSearchReadiness(readiness),
    // The staged stages answer every text; the legacy reader is only ever read apart (`readLegacy`), never applied.
    readChatMessage: null,
    transaction: (_companyId, work) => withinTransaction(work),
    lockContact,
    ensureCustomerForContact: async (contactId) => {
      const ensured = await ensureCustomerForContact(contactId);
      return ensured.success ? ok({ customerId: ensured.data.customerId as CustomerId, buyer: chatOrderBuyerCopy(ensured.data.customer) }) : ensured;
    },
    findChatOrderTargetForUpdate: (chatId, closing) => findChatOrderTargetForUpdate(chatId, closing, findProductIdsOfVariants),
    mainBranchId: async () => map(await branches.mainBranch(company.companyId as CompanyId, "eval"), (branch) => branch.id),
    allocateNumber: () => allocateOrderNumber(company.companyId as CompanyId),
    saveNewOrder: (order, link) => savePendingOrder(order, link),
    saveItemChanges: saveChatItemChanges,
    recordOrderMessage: recordProcessedMessage,
    findUnverdictedChanges,
    saveMessageChanges,
    newChangeId: () => randomUUID() as OrderItemChangeId,
    recordOutcome,
    newOrderId: () => randomUUID() as OrderId,
    newItemId: () => randomUUID() as OrderItemId,
    newPendingId: () => randomUUID() as ChatPendingId,
    clock,
    limits: { ...wiring.limits, ...evalReadingLimits },
  };
}

type Chat = Readonly<{ chatId: string; contactId: string }>;

async function newChat(company: EvalCompany): Promise<Chat> {
  const contactId = randomUUID();
  const chatId = randomUUID();
  await inTenant(company, async () => {
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: `${contactId}@lid`, whatsappLid: `${contactId}@lid` } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
  });
  return { chatId, contactId };
}

async function newMessage(chat: Chat, content: Readonly<{ text?: string; caption?: string; imageFile?: string; image?: boolean }>, company: EvalCompany, at: Date): Promise<ChatMessageId> {
  const messageId = randomUUID() as ChatMessageId;
  const imageId = content.imageFile || content.image ? randomUUID() : null;
  // A photo identified by hand still needs readable bytes: the use case reads the image before identifying it. Any repository CC0 photo will do.
  if (imageId) registerImageFile(imageId, content.imageFile ?? "src/features/products/infrastructure/product-matching/embedding-fixtures/product-a-front.jpg");
  await inTenant(company, async () => {
    if (imageId) await prisma.image.create({ data: { id: imageId, storageKey: `evals/messages/${imageId}` } });
    await prisma.chatMessage.create({ data: { id: messageId, chatId: chat.chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`,
      direction: "incoming", source: "contact", type: imageId ? "image" : "text", imageId, text: content.text ?? null, caption: content.caption ?? null,
      uploadedByUserId: company.sellerId, sentAt: at, receivedAt: at } });
  });
  return messageId;
}

/** What the search answers of a photo the case identifies by hand. */
const foundSearch = (productId: ProductId, confidence: MatchConfidence | null): PhotoSearch =>
  ({ ...emptyPhotoSearch("found"), products: [{ productId, role: "shown", confidence, shows: [] }] });

const notProduct: ImageIdentification = { kind: "not_product", search: emptyPhotoSearch("not_product") };

/** A photo identified by hand as a product, as a sure visual match of the cascade reports it. */
const visualMatch = (productId: ProductId): ImageIdentification =>
  ({ kind: "found", method: "visual", productId, confidence: 0.95 as MatchConfidence, candidates: 1, topDistance: 0, search: foundSearch(productId, 0.95 as MatchConfidence) });

const fixed = (identification: ImageIdentification): ApplyChatMessageDependencies["identifyProductsInImage"] => async () => ok(identification);

/** Writes the status of every variant of a product, or of the one with `attributes`, as the deactivate-product use case does. */
async function setProductStatus(product: ProductKey, attributes: Readonly<Record<string, string>> | null, status: "active" | "inactive", company: EvalCompany): Promise<void> {
  const variants = productById(productIdOf(product, company.scope))?.variants ?? [];
  for (const variant of variants.filter((candidate) => attributes === null || candidate === findVariant(product, attributes, company.scope))) {
    const variantId = variantIdOf(product, variant.attributes, company.scope) as VariantId;
    const changed = await inTenant(company, () => setVariantStatus(variantId, status, { productId: productIdOf(product, company.scope) as ProductId, variantId, action: "change_status", started: performance.now() }));
    if (!changed.success) throw new Error(`Setting ${product} ${status} failed: ${changed.error.code}`);
  }
}

/** Reactivating is company-wide and transient; it is safe because evals run one case at a time (`maxWorkers: 1`, `fileParallelism: false`).
 * The lines whose product or variant the catalog marks inactive: the order is seeded while they are active, then they go back to inactive. */
const inactiveLines = (lines: readonly OrderLine[], company: EvalCompany) => lines.filter((line) =>
  !catalogOf(company.scope).products.find(({ key }) => key === line.product)?.active || !findVariant(line.product, line.variant, company.scope).active);

/** Seeds the open order with photos identified by hand and no caption: the deterministic path, no model call. */
async function seedOrder(chat: Chat, lines: readonly OrderLine[], wiring: SeedWiring, company: EvalCompany): Promise<void> {
  const inactive = inactiveLines(lines, company);
  for (const line of inactive) await setProductStatus(line.product, line.variant, "active", company);
  try {
    await addOrderLines(chat, lines, wiring, company);
  } finally {
    for (const line of inactive) await setProductStatus(line.product, line.variant, "inactive", company);
  }
}

async function addOrderLines(chat: Chat, lines: readonly OrderLine[], wiring: SeedWiring, company: EvalCompany): Promise<void> {
  for (const line of lines) {
    // The variant's own attribute order makes its id, whatever order the case wrote.
    const variantId = variantIdOf(line.product, findVariant(line.product, line.variant, company.scope).attributes, company.scope);
    const identify = fixed(visualMatch(productIdOf(line.product, company.scope) as ProductId));
    // The seeding photo is read with only the wanted variant on sale, so it is added without asking a model which one.
    const onlyVariant: ApplyChatMessageDependencies["findProductsForReading"] = async (productIds) => map(await products.findProductsForReading(productIds), (read) =>
      read.map((product) => product.variants.some((variant) => variant.variantId === variantId)
        ? { ...product, variants: product.variants.filter((variant) => variant.variantId === variantId) } : product));
    for (let unit = 0; unit < line.quantity; unit += 1) {
      const messageId = await newMessage(chat, { image: true }, company, new Date());
      const applied = await inTenant(company, () => applyChatMessage({ companyId: company.companyId as CompanyId, messageId },
        dependencies(wiring, identify, company, () => new Date(), onlyVariant), AbortSignal.timeout(chatMessageDeadlineMs)));
      if (!applied.success || applied.data.kind !== "applied" || !applied.data.outcomes.some(({ kind }) => kind === "added")) throw new Error(`Seeding ${line.product} failed: ${JSON.stringify(applied)}`);
    }
  }
}

/**
 * Saves the pendings through the repository, attached to the chat's order when it has one (a pending created while the order was open).
 * The start is a state, not a conversation: the photos that seeded the order must not leave a photo just sent, or the first photo of the case
 * would count as a photo right after another photo and leave nothing. So the chat's photo memory is saved empty, with or without pendings.
 */
async function seedPendings(chat: Chat, pendings: readonly PendingSeed[], company: EvalCompany): Promise<void> {
  const order = await orderOfChat(chat.chatId, company);
  const now = new Date();
  const productId = (product: ProductKey) => productIdOf(product, company.scope) as ProductId;
  const seeded = pendings.map((pending): ChatPending => {
    const id = randomUUID() as ChatPendingId;
    return {
      id,
      subject: "product" in pending ? { kind: "variant", productId: productId(pending.product) }
        : { kind: "product", candidates: pending.candidates.map(productId) as [ProductId, ProductId, ...ProductId[]] },
      known: pending.known, quantity: pending.quantity as PositiveInteger, price: null,
      order: order ? { orderId: order.id as OrderId, attachedAt: now } : null,
      lastChangedAt: now, sourceMessageId: randomUUID() as ChatMessageId, requestId: id, doubt: null, pointSince: now, acknowledgedAt: null,
    };
  });
  const saved = await inTenant(company, () => withinTransaction(() => saveChatPendings(chat.chatId as ChatId, { pendings: seeded, readyRemembered: false }, noChatMemory)));
  if (!saved.success) throw new Error(`Seeding the pendings failed: ${saved.error.code}`);
}

const minuteMs = 60_000;

/** Writes the messages the chat already had, one minute apart and before `before`, as the sync stores them: nothing reads or applies them. */
async function seedEarlier(chat: Chat, earlier: readonly EarlierMessage[], company: EvalCompany, before: Date): Promise<void> {
  if (!earlier.length) return;
  await inTenant(company, () => prisma.chatMessage.createMany({ data: earlier.map(({ from, text }, index) => {
    const id = randomUUID();
    const at = new Date(before.getTime() - (earlier.length - index) * minuteMs);
    const side = from === "buyer" ? { direction: "incoming" as const, source: "contact" as const } : { direction: "outgoing" as const, source: "seller" as const };
    return { id, chatId: chat.chatId, externalId: `ext-${id}`, whatsappMessageId: `wa-${id}`, ...side, type: "text" as const, text, uploadedByUserId: company.sellerId, sentAt: at, receivedAt: at };
  }) }));
}

/**
 * Seeds the chat's start: its earlier messages, the earlier order (paid and sent), the order lines, then the pendings, then the closing. `closed` is the order
 * paid in full by hand, the same path as the `confirm_payment` event without a report, so the chat's target is a closed order. Returns the payment it made.
 */
async function seedStart(chat: Chat, start: ChatStart, wiring: SeedWiring, company: EvalCompany, clock: () => Date = () => new Date()): Promise<PaymentState> {
  await seedEarlier(chat, start.earlier ?? [], company, clock());
  if (start.earlierOrder) {
    await seedOrder(chat, start.earlierOrder, wiring, company);
    await applyEvent({ event: "confirm_payment" }, chat, company, clock, null);
    await sendOrder(chat, company, clock);
  }
  await seedOrder(chat, start.order, wiring, company);
  await seedPendings(chat, start.pendings, company);
  if (start.orderState === undefined) return null;
  if (start.orderState === "pickup") await choosePickup(chat, company);
  const payment = await applyEvent({ event: "confirm_payment" }, chat, company, clock, null);
  if (start.orderState === "sent") await sendOrder(chat, company, clock);
  return payment;
}

/** The buyer of the chat's order picks it up at the store: the delivery as the checkout records it, with no cost. */
async function choosePickup(chat: Chat, company: EvalCompany): Promise<void> {
  const order = await orderOfChat(chat.chatId, company);
  if (!order) throw new Error("There is no order to pick up");
  const delivery = { method: "store", recipient: { name: "Comprador", phone: "+51999999999", identity: { kind: "absent" } }, settingsVersion: 1, recordedBy: { kind: "buyer" },
    pickupPoint: { name: "Tienda", address: "Av. Lima 1", instructions: null } };
  await inTenant(company, () => prisma.order.update({ where: { id: order.id }, data: { delivery } }));
}

/** The seller marks the chat's order as sent, through the delivery dependencies the reception uses. */
async function sendOrder(chat: Chat, company: EvalCompany, clock: () => Date): Promise<void> {
  const order = await orderOfChat(chat.chatId, company);
  if (!order) throw new Error("There is no order to send");
  const access = { companyId: company.companyId as CompanyId, userId: company.sellerId as UserId };
  const sent = await inTenant(company, () => registerShipment(order.id as OrderId, access, { ...receptionDependencies().delivery, clock }));
  if (!sent.success) throw new Error(`Sending the order failed: ${sent.error.code} ${sent.error.message}`);
}

export type AppliedLine = Readonly<{ product: ProductKey | null; variant: Readonly<Record<string, string>>; quantity: number; unitPrice: number;
  mentionedPrice: Readonly<{ amount: number; units: number }> | null }>;

export type AppliedMessage = Readonly<{
  result: Result<ApplyChatMessageOutcome, ApplyChatMessageError>;
  /** The chat's latest order after the message, or null when the chat has none. */
  order: readonly AppliedLine[] | null;
  /** The chat or its latest order keeps a request of a business document. */
  invoiceRequested?: boolean;
  /** The lines this message changed (its `OrderItemChange` rows), each with the «Con duda» mark it carries, own or inherited by a completed pending. */
  changedLines: readonly ChangedLine[];
  attempts: number;
  /** Duration of the scored (last) applyChatMessage attempt: no chat creation, order seeding or earlier attempts. */
  latencyMs: number;
}>;

async function chatOrderLines(chatId: string, company: EvalCompany): Promise<readonly AppliedLine[] | null> {
  const order = await inTenant(company, () => prisma.order.findFirst({ where: { chatId }, include: { items: true }, orderBy: { number: "desc" } }));
  if (!order) return null;
  return order.items.map((item) => ({
    product: describeVariantId(item.variantId)?.product ?? null,
    variant: item.variantAttributes as Record<string, string>,
    quantity: Number(item.quantity),
    unitPrice: Number(item.unitPrice),
    mentionedPrice: item.mentionedPriceAmount === null ? null : { amount: Number(item.mentionedPriceAmount), units: item.mentionedPriceUnits ?? 1 },
  }));
}

/** The rows of the message's changes: one per line changed, whoever changed it (an add, a completion of a pending, an edit). */
async function messageChangedLines(messageId: string, company: EvalCompany): Promise<AppliedMessage["changedLines"]> {
  const rows = await inTenant(company, () => prisma.orderItemChange.findMany({ where: { messageId }, select: { decision: true, before: true, after: true } }));
  return changedLinesOf(rows, (variantId) => describeVariantId(variantId)?.product ?? null);
}

/** How the photo of a case is identified: by hand in the interpretation pass, by the real cascade end to end. */
async function photoIdentification(photo: NonNullable<MessageInput["photo"]>, wiring: Wiring, company: EvalCompany): Promise<ApplyChatMessageDependencies["identifyProductsInImage"]> {
  if ("file" in photo) return (input, signal) => identifyProductsInImage(input, wiring.imageIdentification, signal);
  if (photo.shows === "not_product") return fixed(notProduct);
  return fixed(visualMatch(productIdOf(photo.shows, company.scope) as ProductId));
}

const maxAttempts = 3;

async function chatInvoiceRequested(chatId: string, company: EvalCompany): Promise<boolean> {
  const order = await inTenant(company, () => prisma.order.findFirst({ where: { chatId }, select: { invoiceRequestedAt: true }, orderBy: { number: "desc" } }));
  const chat = await inTenant(company, () => prisma.chat.findFirst({ where: { id: chatId }, select: { invoiceRequestedAt: true } }));
  return Boolean(order?.invoiceRequestedAt ?? chat?.invoiceRequestedAt);
}

/** Applies the message `messageId` as the queue would: retryable failures are retried, each attempt repeating every paid stage. */
async function applyStored(messageId: ChatMessageId, chatId: string, identify: ApplyChatMessageDependencies["identifyProductsInImage"], wiring: Wiring,
  company: EvalCompany, clock: () => Date, automaticIssue = false): Promise<AppliedMessage> {
  let attempts = 0;
  let latencyMs: number;
  let result: AppliedMessage["result"];
  do {
    attempts += 1;
    resetObservation();
    const started = performance.now();
    result = await inTenant(company, () => applyChatMessage({ companyId: company.companyId as CompanyId, messageId }, dependencies(wiring, identify, company, clock, undefined, automaticIssue),
      AbortSignal.timeout(chatMessageDeadlineMs)));
    latencyMs = Math.round(performance.now() - started);
  } while (!result.success && isRetryableChatMessageError(result.error) && attempts < maxAttempts);
  return { result, order: await chatOrderLines(chatId, company), invoiceRequested: await chatInvoiceRequested(chatId, company), changedLines: await messageChangedLines(messageId, company), attempts, latencyMs };
}

async function applyMessage(input: MessageInput, photos: "fixed" | "real", wiring: Wiring, company: EvalCompany): Promise<AppliedMessage> {
  const chat = await newChat(company);
  await seedStart(chat, input, wiring, company);
  if (photos === "fixed" && input.photo && "file" in input.photo) throw new Error("The interpretation pass identifies photos by hand");
  const identify = input.photo ? await photoIdentification(input.photo, wiring, company) : fixed(notProduct);
  const messageId = await newMessage(chat, input.photo
    ? { caption: input.caption, ...("file" in input.photo ? { imageFile: input.photo.file } : { image: true }) }
    : { text: input.text }, company, new Date());
  return applyStored(messageId, chat.chatId, identify, wiring, company, () => new Date(), input.automaticIssue);
}

/** One message of a conversation: the order before it (the real result of the earlier messages), the message's result and what its model calls were. */
export type ConversationMessage = Readonly<{ applied: AppliedMessage; previousOrder: readonly AppliedLine[]; observation: Observation; calls: readonly ModelCall[] }>;

/** The messages a conversation applied, in order, and the error that stopped it, if any. */
export type AppliedConversation = Readonly<{ results: readonly StepResult<ConversationMessage>[]; error: Error | null }>;

/**
 * Applies the steps of a conversation to one chat. Messages and events share the simulated clock: the messages' `sentAt` and the
 * `clock` of `applyChatMessage` and of the payment, cancellation and product use cases all read it. A photo the case names (`shows`)
 * is identified by hand, as in the interpretation pass; a photo `file` goes through the real cascade, as end to end. Earlier messages
 * are applied for real, not seeded.
 */
async function applyConversation(steps: readonly ConversationStepInput[], wiring: Wiring, company: EvalCompany, start: ChatStart): Promise<AppliedConversation> {
  const chat = await newChat(company);
  let payment: PaymentState = await seedStart(chat, start, wiring, company);
  let previousOrder: readonly AppliedLine[] = await chatOrderLines(chat.chatId, company) ?? [];
  const driver = {
    message: async (step: MessageStep, _number: number, clock: SimulatedClock): Promise<ConversationMessage> => {
      const { input } = step;
      const identify = input.photo ? await photoIdentification(input.photo, wiring, company) : fixed(notProduct);
      const messageId = await newMessage(chat, input.photo ? { caption: input.caption, ...("file" in input.photo ? { imageFile: input.photo.file } : { image: true }) } : { text: input.text }, company, clock.now());
      const before = previousOrder;
      // Each message is metered apart, so its record keeps its own model calls.
      const { value: measured, calls } = await metered("system", () => observing(() => applyStored(messageId, chat.chatId, identify, wiring, company, clock.now, start.automaticIssue)));
      previousOrder = measured.value.order ?? before;
      return { applied: measured.value, previousOrder: before, observation: measured.observation, calls };
    },
    event: async (step: EventStep, clock: SimulatedClock) => {
      payment = await applyEvent(step, chat, company, clock.now, payment);
    },
  };
  // A step that throws stops the conversation; the messages it applied before stay, so the runner can record them.
  const done: StepResult<ConversationMessage>[] = [];
  const collecting = { ...driver, message: async (...args: Parameters<typeof driver.message>) => {
    const result = await driver.message(...args);
    done.push({ step: args[0], number: args[1], at: args[2].now(), result });
    return result;
  } };
  try {
    await runConversationSteps(steps, collecting);
    return { results: done, error: null };
  } catch (cause) {
    return { results: done, error: cause instanceof Error ? cause : new Error(String(cause)) };
  } finally {
    await restoreDeactivated(steps, company);
  }
}

/** The company is shared by every case, so a product a conversation deactivated goes back to the catalog's status (a variant the catalog marks inactive stays so). */
export async function restoreDeactivated(steps: readonly ConversationStepInput[], company: EvalCompany): Promise<void> {
  const products = new Set(steps.flatMap((step) => "event" in step && step.event === "deactivate_product" ? [step.product] : []));
  for (const product of products) {
    const catalogProduct = productById(productIdOf(product, company.scope));
    for (const variant of catalogProduct?.variants ?? []) {
      await setProductStatus(product, variant.attributes, catalogProduct?.active && variant.active ? "active" : "inactive", company);
    }
  }
}

const orderOfChat = (chatId: string, company: EvalCompany) => inTenant(company, () => prisma.order.findFirst({ where: { chatId }, orderBy: { number: "desc" }, select: { id: true } }));

/** The conversation's latest payment: reported by the buyer, or confirmed (by the seller, with or without a report). */
type PaymentState = Readonly<{ id: string; status: "reported" | "confirmed" }> | null;

/**
 * Runs an event through the production use cases at the simulated time. Nothing publishes events here, so a cancellation does not
 * restore stock. Returns the conversation's payment after the event.
 * - `report_payment` is the buyer's flow: it first confirms the checkout (a report requires it), which ends the order's time open for
 *   messages for good.
 * - `confirm_payment` confirms the reported payment, or, with none, registers a payment the seller received by hand (no checkout).
 *   With `partial` the payment is half the total: the order is not paid and no stock is deducted, so a `void_payment` reopens it for
 *   messages (a paid order, or one with stock deducted, never reopens).
 * - `void_payment` voids the confirmed payment; after a report alone, it confirms it first, at the same time.
 * - `deactivate_product` writes the variants' status as the use case does, without the product detail reload, which needs image storage.
 */
async function applyEvent(step: EventStep, chat: Chat, company: EvalCompany, clock: () => Date, payment: PaymentState): Promise<PaymentState> {
  const access = { companyId: company.companyId as CompanyId, userId: company.sellerId as UserId };
  const transaction = <T, E extends { code: string; message: string }>(_companyId: string, work: () => Promise<Result<T, E>>) => withinTransaction(work);
  if (step.event === "deactivate_product") {
    await setProductStatus(step.product, null, "inactive", company);
    return payment;
  }
  if (step.event === "advance_days") return payment;
  const order = await orderOfChat(chat.chatId, company);
  if (!order) throw new Error(`The conversation has no order for ${step.event}`);
  const orderId = order.id as OrderId;
  const run = async <T>(work: () => Promise<Result<T, { code: string; message: string }>>) => {
    const result = await inTenant(company, work);
    if (!result.success) throw new Error(`${step.event} failed: ${result.error.code} ${result.error.message}`);
    return result.data;
  };
  const confirm = async (id: string, source: "manual" | "buyer_report", partial = false) => {
    const aggregate = await run(() => findOrderAggregate(orderId, access.companyId));
    if (!aggregate) throw new Error("Order not found");
    await run(() => registerPayment({ orderId, paymentId: id as PaymentId, source, amount: partial ? { ...aggregate.total, amount: Math.floor(Math.round(aggregate.total.amount * 100) / 2) / 100 } : aggregate.total, choice: { kind: "catalog", method: "digital_wallet" }, deductStockIfPartial: false },
      access, { transaction, findOrderForUpdate, savePayment, updatePayment, saveCompletion, settleUnreviewedChanges, findPaymentMethodsForPayments: async () => ok(new Map()),
        publishPaymentConfirmed: (payload) => publishStockEvent("payment_confirmed", payload), findVariantStock: orderStockReader(findVariantStock), clock }));
  };
  switch (step.event) {
    case "cancel_order":
      await run(() => cancelOrder(orderId, access, { transaction, findOrderForUpdate, saveCancellation, settleUnreviewedChanges, publishOrderCancelled: async () => ok(undefined), clock }));
      return payment;
    case "report_payment": {
      const checkout = { companyId: access.companyId, orderId };
      await run(() => withinTransaction(async () => {
        const buyer = await saveCheckoutBuyer(checkout, { contactId: chat.contactId as ContactId, name: "Comprador", phone: "+51999999999" });
        return buyer.success ? saveCheckoutConfirmed(checkout, clock()) : buyer;
      }));
      const id = randomUUID();
      const receiptId = randomUUID();
      await inTenant(company, () => prisma.image.create({ data: { id: receiptId, storageKey: `evals/receipts/${receiptId}` } }));
      await run(() => reportPayment({ paymentId: id as PaymentId, receiptImageId: receiptId as PaymentImageId }, { kind: "buyer", companyId: access.companyId, orderId },
        { transaction, findOrderForUpdate, findReceipt: async (image) => ok(image), savePayment, clock }));
      return { id, status: "reported" };
    }
    case "confirm_payment": {
      if (payment?.status === "confirmed") throw new Error("The payment is already confirmed");
      const id = payment?.id ?? randomUUID();
      await confirm(id, payment ? "buyer_report" : "manual", step.partial === true);
      return { id, status: "confirmed" };
    }
    case "void_payment": {
      if (!payment) throw new Error("void_payment needs a payment");
      if (payment.status === "reported") await confirm(payment.id, "buyer_report");
      await run(() => voidPayment({ orderId, paymentId: payment.id as PaymentId }, access, { transaction, findOrderForUpdate, updatePayment, saveCompletion, clock }));
      return null;
    }
  }
}

/**
 * Creates a chat in the eval company of `scope` and seeds its start with no model call (the reader is never reached), for the tests of the
 * seeding itself: what the reader would see is then read from the repositories.
 */
export type LegacyReading = Readonly<{ shadow: TraceShadow | null; latencyMs: number }>;

async function readLegacy(input: MessageInput, wiring: Wiring, company: EvalCompany): Promise<LegacyReading> {
  if (!wiring.legacyReader || input.text === undefined) throw new Error("The legacy baseline reads text messages only");
  const chat = await newChat(company);
  await seedStart(chat, input, wiring, company);
  const messageId = await newMessage(chat, { text: input.text }, company, new Date());
  const found = await inTenant(company, () => findOrderSourceMessage(messageId));
  if (!found.success || !found.data) throw new Error("The legacy baseline message is not available");
  const message = { ...found.data, companyId: found.data.companyId as string as CompanyId, chatId: found.data.chatId as ChatId, contactId: found.data.contactId as ContactId,
    uploadedByUserId: found.data.uploadedByUserId as string | null as UserId | null, imageId: found.data.imageId as ImageId | null };
  const price = priceOf(wiring.legacyModel);
  const shadowReader = createLegacyShadowReader({ readChatMessage: wiring.legacyReader,
    findOrderClosing, findDocumentClosedOrderIds, findChatOrderTarget: (chatId, closing) => findChatOrderTarget(chatId, closing, findProductIdsOfVariants), findChatOrdersOpenedSince, findChatPendings,
    findProductsForReading: (ids) => products.findProductsForReading(ids), findMessageCandidates: (text) => products.findMessageCandidates(text),
    costOf: (usage) => price ? (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000 : null,
    clock: () => new Date(), limits: wiring.limits });
  const started = performance.now();
  const shadow = await inTenant(company, () => shadowReader(message, AbortSignal.timeout(chatMessageDeadlineMs)));
  return { shadow, latencyMs: Math.round(performance.now() - started) };
}

export async function seedChatStart(start: ChatStart, scope: CatalogScope = "eval"): Promise<Readonly<{ chatId: string; company: EvalCompany }>> {
  const company = companyOf(scope);
  const wiring: SeedWiring = {
    readiness: { visualModel: "none" as never, productPresence, hasIndexedProducts },
    limits: readChatMessageLimits({}),
  };
  const chat = await newChat(company);
  await seedStart(chat, start, wiring, company);
  return { chatId: chat.chatId, company };
}
