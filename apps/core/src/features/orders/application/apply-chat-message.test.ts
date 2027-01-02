import { orderStateMachine } from "@core/src/features/orders/domain/order-state-machine";
import { describe, expect, test, vi } from "vitest";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import { applyChatMessage, isRetryableChatMessageError, type ApplyChatMessageDependencies, type ApplyChatMessageError, type ChatMemory } from "@core/src/features/orders/application/apply-chat-message";
import type { ReadingContextData } from "@core/src/features/orders/application/reader/load-reading-context";
import type { ReaderStages, StageCall } from "@core/src/features/orders/application/reader/stages";
import type { BuiltMessageTrace } from "@core/src/features/orders/application/reader/trace-ports";
import type { IdentifyInput, ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import { emptyTagVocabulary, type TagVocabulary } from "@core/src/features/products/domain/product-tags";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order";
import { maxChatPendings, recognizedPendings, type AskId, type ChatPending, type ChatPendingId, type ChatPendings, type StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { LiveResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { ChatMessageOutcomes, StoredChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { MessageChanges, OrderItemChange, OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { CompanyId, ContactId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { ContextMessageRef, ExtractedRequest, IntentReading, ItemRef, PendingRef, ProductResolution, ReaderStage, Reading, RequestIntent, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { CatalogItem, MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { VariantPricing } from "@shared/volume-prices";
import type { SaveScreenshotCaseInput } from "@core/src/features/orders/application/save-screenshot-case";
import type { ImageId, ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import { emptyPhotoSearch, type PhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { CatalogSearchReadiness } from "@core/src/features/products/domain/text-identification";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import { createReaderStages } from "@core/src/features/orders/infrastructure/reader/runtime/create-stage";
import { createFakeStructuredModel } from "@core/src/shared/infrastructure/structured-model/fake-structured-model";
import { promptRegistry } from "@core/src/features/orders/infrastructure/reader/runtime/prompt-registry";
import type { StructuredModel } from "@core/src/shared/infrastructure/structured-model/structured-model";
import { withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import { testBranchId } from "@core/tests/support/test-branch";
import { mentionsInvoice } from "@core/src/features/orders/infrastructure/reader/stages/intent/invoice-request-words";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1) as CompanyId;
const messageId = id(2) as ChatMessageId;
const chatId = id(3) as ChatId;
const contactId = id(4) as ContactId;
const sellerId = "uploader" as UserId;
const money = (amount: number) => ({ amount, currency: "PEN" as const });
const at = new Date("2026-10-11T12:00:00Z");
const hourBefore = new Date(at.getTime() - 3_600_000);
const productPolo = id(10) as ProductId;
const productCap = id(11) as ProductId;
const variant = (n: number, name: string, attributes: Record<string, string>, amount = 35): CatalogItem =>
  ({ variantId: id(100 + n) as VariantId, productName: name, variantAttributes: attributes, sku: null, unitPrice: money(amount) });
const poloM = variant(1, "Polo básico", { Talla: "M" });
const poloL = variant(2, "Polo básico", { Talla: "L" });
const cap = variant(3, "Gorra", {}, 25);
const forReading = (productId: ProductId, name: string, variants: readonly CatalogItem[], sellable = true): ProductForReading => ({ productId, name, hidden: false, sellable, tags: [],
  attributes: Object.entries(variants.reduce<Record<string, string[]>>((all, { variantAttributes }) => {
    for (const [attribute, value] of Object.entries(variantAttributes)) all[attribute] = [...new Set([...(all[attribute] ?? []), value])];
    return all;
  }, {})).map(([name, values]) => ({ name, values })), variants });
const polo = forReading(productPolo, "Polo básico", [poloM, poloL]);
const gorra = forReading(productCap, "Gorra", [cap]);

const photoMessage = (over: Partial<ChatSourceMessage> = {}): ChatSourceMessage => ({ id: messageId, companyId, chatId, contactId, direction: "incoming", uploadedByUserId: sellerId,
  type: "image", imageId: id(5) as ImageId, text: null, caption: null, sentAt: hourBefore, receivedAt: at, externalId: null, chosenOption: null, fromHistory: false, ...over });
const textMessage = (text: string | null, over: Partial<ChatSourceMessage> = {}): ChatSourceMessage => photoMessage({ type: "text", imageId: null, text, ...over });

const visual = (productId: ProductId, confidence = 0.92): ImageIdentification =>
  ({ kind: "found", method: "visual", productId, confidence: confidence as MatchConfidence, candidates: 2, topDistance: 0.1, chosenDistance: 0.1, search: emptyPhotoSearch("found") });


const existingOrder = (items: OrderAggregate["items"] = [{ id: id(60) as OrderItemId, variantId: cap.variantId, productName: "Gorra", variantAttributes: {}, sku: null,
  quantity: 1 as PositiveInteger, unitPrice: money(25), subtotal: money(25), mentionedPrice: null, stockDeductedQuantity: 0 }]): OrderAggregate => ({
  branchId: testBranchId,
  number: 1007 as OrderNumber, id: id(9) as OrderId, companyId, sellerId, chatId, buyerContact: null, buyer: { contactId, name: null, phone: null },
  fromCatalog: false, checkoutEnabledAt: null, checkoutConfirmedAt: null, createdAt: hourBefore, scheduledDispatchDate: null, deliveryTransitDays: null, shippedAt: null, deliveredAt: null, completedAt: null, cancelled: false, cancelledAt: null,
  items, payments: [], delivery: null, deliveryStatus: "pending", stockDeducted: false, stockDeductedAt: null, stockWarehouseId: null,
  itemsTotal: money(25), deliveryCost: money(0), deliveryCharge: money(0), extraFeeCharge: money(0), total: money(25), taxSubmissionLock: null, billing: null });



const pendingSet = (...pendings: ChatPending[]): ChatPendings => ({ pendings, readyRemembered: false });


const current = (text: string) => ({ source: "current" as const, text });
const intent = (id: string, kind: RequestIntent["kind"], quote: string): RequestIntent => ({ id: id as RequestRef, kind, quote: current(quote) });
const extracted = (id: string, kind: ExtractedRequest["kind"], over: Partial<ExtractedRequest> = {}): ExtractedRequest =>
  ({ request: id as RequestRef, kind, target: { kind: "none" }, values: [], quantity: null, price: null, changeVerb: null, ...over });
const chosen = (id: string, productId: ProductId): ProductResolution => ({ request: id as RequestRef, kind: "chosen", productId, values: [] });
const call = (stage: ReaderStage, reading: Reading): StageCall => ({ stage, reading, provider: "fake", model: "m", promptVersion: "v1", usage: null, costUsd: null, durationMs: 1, attempts: 1 });
const requestsOf = (...requests: RequestIntent[]): IntentReading => ({ kind: "requests", requests, language: "es", addresses: [] });

type Script = Readonly<{ intent?: IntentReading | Readonly<{ code: "AI_PROVIDER_UNAVAILABLE" | "INVALID_AI_RESPONSE" }>; extraction?: readonly ExtractedRequest[]; resolutions?: readonly ProductResolution[]; confirms?: boolean; confirmingExtraction?: readonly ExtractedRequest[] }>;

/** Scripted stages: they answer what the test says and log their calls in order. */
function stagesOf(script: Script, log: string[], signals: AbortSignal[]): ReaderStages {
  const failure = (stage: ReaderStage, code: "AI_PROVIDER_UNAVAILABLE" | "INVALID_AI_RESPONSE") => err({ code, stage, call: null, message: code });
  return {
    readIntent: async (_input, reading) => {
      log.push(`intent:${reading}`);
      const answer = script.intent ?? { kind: "no_intent", reason: "other", language: "es", addresses: [] };
      return "code" in answer ? failure("intent", answer.code) : ok({ value: answer, call: call("intent", reading) });
    },
    extractRequests: async (_input, _intents, reading, signal) => { log.push(`extraction:${reading}`); signals.push(signal); return ok({ value: (reading === "confirming" ? script.confirmingExtraction : undefined) ?? script.extraction ?? [], call: call("extraction", reading) }); },
    chooseProducts: async (_mentions, _candidates, reading) => { log.push(`resolution:${reading}`); return ok({ value: script.resolutions ?? [], call: call("resolution", reading) }); },
    readHandover: async () => { throw new Error("Unexpected handover"); },
    confirmReception: async () => ok({ value: "unsure" as const, call: call("reception", "confirming") }),
    confirms: { intent: false, extraction: script.confirms ?? true, resolution: false, reception: false, handover: false },
  };
}

/** An identification as a test writes it: the harness gives it an empty search when it names none. */
type Identified = ImageIdentification extends infer Answer ? Answer extends ImageIdentification ? Omit<Answer, "search"> & { search?: PhotoSearch } : never : never;

type Options = Readonly<{
  message?: ChatSourceMessage | null;
  identification?: Identified;
  vocabulary?: TagVocabulary;
  recent?: readonly ProductId[];
  script?: Script;
  noStages?: boolean;
  target?: ChatOrderTarget;
  pendings?: ChatPendings;
  /** The seller's choices the chat already has, and when the seller wrote to the buyer. */
  choices?: readonly LiveResolution[];
  sellerWroteAt?: Date;
  memory?: ChatMemory;
  stored?: StoredChatMessageOutcome;
  readiness?: CatalogSearchReadiness;
  catalog?: readonly ProductForReading[];
  armed?: boolean;
  shadow?: Promise<{ answer: "actions"; actionKinds: readonly string[]; usage: null; costUsd: null } | null>;
  limits?: Partial<ApplyChatMessageDependencies["limits"]>;
  overrides?: Partial<ApplyChatMessageDependencies>;
}>;

type Store = { changes: OrderItemChange[]; orders: Map<string, OrderAggregate>; pendings: ChatPendings; memory: ChatMemory; customers: Set<string>; messages: Map<string, string>; outcomes: Map<string, ChatMessageOutcomes>; linkNotices: boolean[] };

/** The reading input a context load would build: lines and pendings with short refs. */
function contextOf(message: ChatSourceMessage, target: ChatOrderTarget, pendings: ChatPendings): ReadingContextData {
  const items = target.kind === "open" ? target.order.items.map((item, index) => ({ ref: `I${index + 1}` as ItemRef, itemId: item.id, productId: target.productIds.get(item.variantId) ?? null, variantId: item.variantId,
    productName: item.productName, variantAttributes: item.variantAttributes, quantity: item.quantity })) : [];
  const pendingRefs = pendings.pendings.map((pending, index) => ({ ref: `Q${index + 1}` as PendingRef, pendingId: pending.id, productIds: [productPolo], known: pending.known, quantity: pending.quantity, doubtful: pending.doubt !== null }));
  return { target, life: { alive: recognizedPendings(pendings.pendings), ended: [], held: [] }, contextMessageIds: new Map<ContextMessageRef, ChatMessageId>(), masks: new Map(), photoOutcome: null, cut: { contextDropped: 0, itemsOmitted: 0, pendingsOmitted: 0 },
    input: { current: { messageId: message.id, kind: message.imageId ? "image" : "text", text: message.text ?? message.caption ?? "" }, context: [], items, pendings: pendingRefs, photoMemory: null, photo: null } };
}

/** Every variant sells at its catalog price; polo M has a tier of 28.00 from 10 units. */
const pricingOf = (variantId: VariantId): VariantPricing => ({ salePrice: [poloM, poloL, cap].find((item) => item.variantId === variantId)?.unitPrice ?? money(10),
  volumePrices: variantId === poloM.variantId ? [{ minQuantity: 10, unitPrice: money(28) }] : [] });

/** In-memory ports; `transaction` restores the state when its work fails, like a rollback. */
function harness(options: Options = {}) {
  const calls: string[] = [];
  const stageLog: string[] = [];
  const signals: AbortSignal[] = [];
  const pendingSaves: { set: ChatPendings; memory: ChatMemory }[] = [];
  const changeSaves: MessageChanges[] = [];
  const traces: Parameters<ApplyChatMessageDependencies["buildMessageTrace"]>[0][] = [];
  const outcomeTimes: Date[] = [];
  const savedSearches: [ChatMessageId, PhotoSearch][] = [];
  const identifyInputs: IdentifyInput[] = [];
  const recentSince: Date[] = [];
  const resolutions: { pendingId: ChatPendingId; productId: ProductId }[] = [];
  const savedCases: SaveScreenshotCaseInput[] = [];
  const store: Store = { changes: [], orders: new Map(), pendings: options.pendings ?? pendingSet(), memory: options.memory ?? { lastIncomingPhoto: null, lastRequestAt: null }, customers: new Set(), messages: new Map(), outcomes: new Map(), linkNotices: [] };
  const called = <T,>(name: string, value: T): T => { calls.push(name); return value; };
  const target: ChatOrderTarget = options.target ?? { kind: "none" };
  if (target.kind === "open") store.orders.set(target.order.id, target.order);
  const catalog = options.catalog ?? [polo, gorra];
  const message = options.message === undefined ? photoMessage() : options.message;
  const deps: ApplyChatMessageDependencies = {
    readCapture: async () => null,
    registerTakenCapture: async () => { throw new Error("Unexpected capture"); },
    mainBranchId: async () => ok(testBranchId),
    replies: null,
    // Automatic issue is off: nothing asks for a business document.
    findAutomaticIssueSince: async () => ok(null), lockInvoiceRequestOrders: async () => called("lockInvoiceRequestOrders", ok(null)),
    saveInvoiceRequest: async () => called("saveInvoiceRequest", ok(null)), mentionsInvoice,
    // No order of these chats waits for delivery.
    reception: { findOrdersAwaitingDelivery: async () => ok([]) } as unknown as ApplyChatMessageDependencies["reception"],
    // No country of these tests reads vouchers.
    voucher: { findVoucherReaders: async () => ok([]) } as unknown as ApplyChatMessageDependencies["voucher"],
    findOutcome: async (key) => called("findOutcome", ok(options.stored && key === messageId ? options.stored : store.outcomes.has(key) ? { outcomes: store.outcomes.get(key)!, noticeSentAt: null } : null)),
    findSourceMessage: async () => called("findSourceMessage", ok(message)),
    findOrderClosing: async () => ok("confirmation_or_payment" as const), findDocumentClosedOrderIds: async () => ok(new Set()),
    publishStockEvent: async () => ok({ kind: "not_due" } as never), publishStockIncreased: async () => ok(null), findVariantStock: async () => ok(new Map()),
    findChatOrderTarget: async () => called("findChatOrderTarget", ok(target.kind === "open" ? { ...target, order: store.orders.get(target.order.id)! } : target)),
    findVariantPricing: async (ids) => called("findVariantPricing", ok(new Map(ids.map((variantId) => [variantId, pricingOf(variantId)])))),
    activePromotions: async () => called("activePromotions", ok(new Map())),
    activeFreeDeliveries: async () => called("activeFreeDeliveries", ok([])),
    reportChatDiscountsRemoved: () => {},
    findChatOrdersOpenedSince: async () => called("findChatOrdersOpenedSince", ok([])),
    findChatPendings: async () => called("findChatPendings", ok(store.pendings)),
    findChatPendingsForUpdate: async () => called("findChatPendingsForUpdate", ok(store.pendings)),
    findChatMemory: async () => ok(store.memory),
    findAnsweredUnrecognizedForUpdate: async () => ok([]),
    deleteUnrecognizedPendings: async () => ok(null),
    markUnrecognizedAnswered: async () => ok(null),
    hasOutgoingMessageBetween: async (_chat, after, until) => ok(options.sellerWroteAt !== undefined && options.sellerWroteAt > after && options.sellerWroteAt <= until),
    findLiveResolutions: async () => called("findLiveResolutions", ok(options.choices ?? [])),
    markResolutionRepeated: async () => ok(null),
    saveChatPendings: async (_chat, set, memory) => { calls.push("saveChatPendings"); pendingSaves.push({ set, memory }); store.pendings = set; store.memory = memory; return ok(null); },
    readImage: async () => called("readImage", ok({ bytes: new Uint8Array([1]), contentType: "image/jpeg" })),
    identifyProductsInImage: async (input) => { identifyInputs.push(input); return called("identifyProductsInImage", ok<ImageIdentification>({ ...(options.identification ?? visual(productCap)), search: options.identification?.search ?? emptyPhotoSearch("not_found") } as ImageIdentification)); },
    findTagVocabulary: async () => called("findTagVocabulary", ok(options.vocabulary ?? emptyTagVocabulary)),
    recordCaseResolution: async (pendingId, productId) => { resolutions.push({ pendingId, productId }); return called("recordCaseResolution", ok(null)); },
    savePhotoSearch: async (id_, search) => { savedSearches.push([id_, search]); return called("savePhotoSearch", ok(null)); },
    saveScreenshotCase: async (input) => { savedCases.push(input); return called("saveScreenshotCase", ok(null)); },
    findRecentPhotoProducts: async (_chat, since) => { recentSince.push(since); return called("findRecentPhotoProducts", ok(options.recent ?? [])); },
    loadReadingContext: async (loaded, loadedTarget, pendings) => called("loadReadingContext", ok(contextOf(loaded, loadedTarget, pendings))),
    findMentionCandidates: async (mentions) => called("findMentionCandidates", ok({ mentions: mentions.map(({ words }) => ({ productIds: [words.includes("gorra") ? productCap : productPolo], unavailableProductIds: [], matchCount: 1, tagMatchCount: 0, reasons: [], wordsSearched: 2 })), durationMs: 4, timedOut: false })),
    findProductsForReading: async (ids) => called("findProductsForReading", ok(catalog.filter((product) => ids.includes(product.productId)))),
    catalogSearchReadiness: async () => called("catalogSearchReadiness", ok(options.readiness ?? "ready")),
    stages: options.noStages ? null : stagesOf(options.script ?? {}, stageLog, signals),
    readChatMessage: null,
    createDeadline: (_budget, _meta, jobSignal) => jobSignal,
    withAbort,
    transaction: async (_company, work) => {
      calls.push("transaction");
      const snapshot = structuredClone({ orders: store.orders, pendings: store.pendings, memory: store.memory, customers: store.customers, messages: store.messages, outcomes: store.outcomes, linkNotices: store.linkNotices });
      const result = await work();
      if (!result.success) Object.assign(store, snapshot);
      return result;
    },
    lockContact: async () => called("lockContact", ok(null)),
    ensureCustomerForContact: async () => { calls.push("ensureCustomerForContact"); store.customers.add("customer"); return ok({ customerId: id(400) as CustomerId, buyer: { kind: "none" as const } }); },
    findChatOrderTargetForUpdate: async () => called("findChatOrderTargetForUpdate", ok(target.kind === "open" ? { ...target, order: store.orders.get(target.order.id)! } : target)),
    allocateNumber: async () => called("allocateNumber", ok(1008 as OrderNumber)),
    saveNewOrder: async (order) => { calls.push("saveNewOrder"); store.orders.set(order.id, order); return ok(null); },
    saveItemChanges: async (order) => { calls.push("saveItemChanges"); store.orders.set(order.id, order); return ok(null); },
    recordOrderMessage: async (orderId, key, linkChangeNotice) => { calls.push("recordOrderMessage"); store.messages.set(key, orderId); store.linkNotices.push(linkChangeNotice); return ok(null); },
    findUnverdictedChanges: async () => ok({ open: store.changes.filter((change) => change.verdict === null && change.supersededBy === null), lastSeq: Math.max(0, ...store.changes.map((change) => change.seq)) }),
    findChangeNoticeFacts: async () => ok({ personLinkAt: null, linkAt: options.armed ? at : null, reviewedAt: null, noticedAt: null }),
    saveMessageChanges: async (saved) => {
      changeSaves.push(saved);
      store.changes = [...store.changes.map((change) => saved.supersedes.includes(change.id) ? { ...change, supersededBy: saved.changes[0]!.id } : change), ...saved.changes];
      return ok(null);
    },
    newChangeId: (() => { let counter = 800; return () => id(counter++) as OrderItemChangeId; })(),
    recordOutcome: async ({ messageId: key, outcomes, createdAt }) => { calls.push("recordOutcome"); store.outcomes.set(key, outcomes); if (createdAt) outcomeTimes.push(createdAt); return ok(null); },
    newOrderId: () => id(500) as OrderId,
    newItemId: (() => { let counter = 300; return () => id(counter++) as OrderItemId; })(),
    newPendingId: (() => { let counter = 700; return () => id(counter++) as ChatPendingId; })(),
    clock: () => at,
    buildMessageTrace: (input) => { traces.push(input); return { trace: { messageId: input.message.id } as never, masks: [] } satisfies BuiltMessageTrace; },
    saveMessageTrace: async () => called("saveMessageTrace", ok(null)),
    shadowReader: options.shadow ? () => options.shadow! : null,
    limits: { maxItemQuantity: 99 as PositiveInteger, pendingTtlMs: 7 * 86_400_000, maxReaderProducts: 24, maxReaderItems: 40, maxReaderTextChars: 2000,
      readingBudgetMs: 60_000, candidatesPerMention: 5, recentPhotoMinutes: 10, traceRetentionDays: 90, shadowWaitMs: 50, receptionRecentDays: 7, voucherSentBeforeDays: 7, ...options.limits },
    ...options.overrides,
  };
  const controller = new AbortController();
  return { savedSearches, identifyInputs, recentSince, resolutions, savedCases, calls, stageLog, signals, pendingSaves, changeSaves, traces, outcomeTimes, store, controller, deps, run: () => applyChatMessage({ companyId, messageId }, deps, controller.signal) };
}

const quantityOf = (store: Store, variantId: VariantId) => [...store.orders.values()].flatMap((order) => order.items).find((item) => item.variantId === variantId)?.quantity;
const succeeded = async <T,>(result: Promise<Result<T, { code: string; message: string }>>) => { const done = await result; if (!done.success) throw new Error(done.error.code); return done.data; };
const outcomeKinds = (store: Store) => [...store.outcomes.values()].flatMap((outcomes) => outcomes.map(({ kind }) => kind));
const poloOrder = () => existingOrder([{ id: id(61) as OrderItemId, variantId: poloL.variantId, productName: "Polo básico", variantAttributes: { Talla: "L" }, sku: null,
  quantity: 1 as PositiveInteger, unitPrice: money(35), subtotal: money(35), mentionedPrice: null, stockDeductedQuantity: 0 }]);
const poloTarget = (): ChatOrderTarget => { const order = poloOrder(); return { kind: "open", order, productIds: new Map(order.items.map((item) => [item.variantId, productPolo])) }; };
const addPolo = (quote = "el polo") => extracted("R1", "add", { target: { kind: "named", words: current(quote) }, values: [{ attributeWords: null, valueWords: current("M") }] });
const poloInM = (): ProductResolution => ({ request: "R1" as RequestRef, kind: "chosen", productId: productPolo, values: [{ attribute: "Talla", value: "M", quote: current("M") }] });

describe("applyChatMessage: the staged pipeline", () => {
  test("applies a message through the three stages and records its changes and trace", async () => {
    const h = harness({ message: textMessage("dame el polo M"), script: { intent: requestsOf(intent("R1", "add", "el polo M")), extraction: [addPolo("el polo")], resolutions: [poloInM()] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", createdOrder: true, outcomes: [{ kind: "added", variantId: poloM.variantId }], trace: { stageCalls: 3, answer: "actions", confirmingRun: false } });
    expect(quantityOf(h.store, poloM.variantId)).toBe(1);
    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "applied" }, quoteId: 0 }]);
    expect(h.stageLog).toEqual(["intent:primary", "extraction:primary", "resolution:primary"]);
    expect(h.traces).toHaveLength(1);
    expect(h.traces[0]!.records.map(({ stage }) => stage)).toEqual(["intent", "extraction", "resolution"]);
    expect(h.calls.indexOf("saveMessageTrace")).toBeGreaterThan(h.calls.lastIndexOf("recordOutcome"));
    expect(h.store.memory.lastRequestAt).toEqual(at);
    expect(h.outcomeTimes).toEqual([at]);
  });

  test("reports reader_doubt for an intent whose quote was not found and still applies the others", async () => {
    const h = harness({ message: textMessage("dame el polo M"), script: { intent: requestsOf(intent("R1", "add", "el polo M"), intent("R2", "add", "una casaca roja")), extraction: [addPolo("el polo")], resolutions: [poloInM()] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: true, outcomes: [{ kind: "added", variantId: poloM.variantId }, { kind: "reader_doubt" }] });
    expect(quantityOf(h.store, poloM.variantId)).toBe(1);
  });

  test("reports reader_doubt for a kept intent the extraction left out", async () => {
    const h = harness({ message: textMessage("dame el polo M y la gorra"), script: { intent: requestsOf(intent("R1", "add", "el polo M"), intent("R2", "add", "la gorra")), extraction: [addPolo("el polo")], resolutions: [poloInM()] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: true, outcomes: [{ kind: "added" }, { kind: "reader_doubt" }] });
  });

  test("skips extraction and resolution when the intent is no intent", async () => {
    const h = harness({ message: textMessage("hola, buenas tardes") });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: false, outcomes: [{ kind: "no_intent" }], trace: { answer: "no_intent", stageCalls: 1 } });
    expect(h.stageLog).toEqual(["intent:primary"]);
    expect(h.store.memory.lastRequestAt).toBeNull();
  });

  test("records reader_doubt for an unsure intent and notifies the seller", async () => {
    const h = harness({ message: textMessage("mmm"), script: { intent: { kind: "unsure", language: "es", addresses: [] } } });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "reader_doubt" }], noticeDue: true });
  });

  test("skips texts when no stages are configured", async () => {
    const h = harness({ message: textMessage("dame el polo"), noStages: true });

    expect(await succeeded(h.run())).toEqual({ kind: "skipped", reason: "reader_disabled" });
    expect(h.calls).not.toContain("transaction");
  });

  test("a chat order without a person has no seller", async () => {
    const h = harness({ message: textMessage("dame el polo M", { uploadedByUserId: null }), script: { intent: requestsOf(intent("R1", "add", "el polo M")), extraction: [addPolo("el polo")], resolutions: [poloInM()] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ createdOrder: true });
    const [order] = [...h.store.orders.values()];
    expect(order).toMatchObject({ sellerId: null, chatId, branchId: testBranchId });
    expect(orderStateMachine.getPaymentSummary(order!)).toMatchObject({ success: true });
    expect(orderStateMachine.getPaymentSummary({ ...order!, chatId: null })).toMatchObject({ success: false, error: { code: "INVALID_ORDER" } });
  });

  test("a photo that could not be brought fails for good without reading anything", async () => {
    const h = harness({ message: photoMessage({ imageId: null, uploadedByUserId: null }) });

    expect(await h.run()).toMatchObject({ success: false, error: { code: "PHOTO_UNAVAILABLE" } });
    expect(isRetryableChatMessageError({ code: "PHOTO_UNAVAILABLE", message: "" })).toBe(false);
    expect(h.calls).toEqual(["findOutcome", "findSourceMessage"]);
    expect(h.identifyInputs).toEqual([]);
    expect(h.stageLog).toEqual([]);
  });

  test("skips an outgoing message and an empty text", async () => {
    expect(await succeeded(harness({ message: textMessage("hola", { direction: "outgoing" }) }).run())).toEqual({ kind: "skipped", reason: "outgoing_message" });
    expect(await succeeded(harness({ message: textMessage("   ") }).run())).toEqual({ kind: "skipped", reason: "empty_text" });
  });

  test("reports text too long without calling a stage", async () => {
    const h = harness({ message: textMessage("x".repeat(2001)) });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "invalid_action", reason: "text_too_long" }] });
    expect(h.stageLog).toEqual([]);
  });

  test("starts the confirming extraction together with the primary one and aborts it when no action needs it", async () => {
    const change = extracted("R1", "change_quantity", { target: { kind: "context", basis: "only_item", ref: "I1" as ItemRef }, quantity: { value: 3, mode: "set", quote: current("3") } });
    const h = harness({ message: textMessage("mejor 3"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "change_quantity", "mejor 3")), extraction: [change] } });
    await succeeded(h.run());

    expect(h.stageLog).toEqual(["intent:primary", "extraction:primary", "extraction:confirming"]);
    expect(h.signals[1]!.aborted).toBe(true);
    expect(h.signals[0]!.aborted).toBe(false);
  });

  test("the intent of a caption starts after the photo search has finished", async () => {
    const h = harness({ message: photoMessage({ caption: "hola" }), identification: visual(productCap) });
    const stagesAtSearch: string[][] = [];
    const search = h.deps.identifyProductsInImage;
    Object.assign(h.deps, { identifyProductsInImage: async (...args: Parameters<typeof search>) => { const found = await search(...args); stagesAtSearch.push([...h.stageLog]); return found; } });
    await succeeded(h.run());

    expect(stagesAtSearch).toEqual([[]]);
    expect(h.stageLog[0]).toBe("intent:primary");
  });

  test("stores what the photo showed right after the message's outcome, and nothing for a text", async () => {
    const h = harness({ identification: visual(productCap) });
    await succeeded(h.run());

    expect(h.savedSearches).toEqual([[messageId, emptyPhotoSearch("found")]]);
    expect(h.calls.indexOf("savePhotoSearch")).toBe(h.calls.indexOf("recordOutcome") + 1);
    const text = harness({ message: textMessage("hola") });
    await succeeded(text.run());
    expect(text.savedSearches).toEqual([]);
  });

  /** A photo of a cap the shop does not show, asked in blue; the search found these same models. */
  const otherPhoto = (...same: ProductId[]): Identified => ({ kind: "not_found", reason: "no_visual_match", search: { result: "not_found", seen: null, otherMatter: false,
    askedValues: [{ attribute: "color", value: "azul", inPhoto: "no" }], products: same.map((productId) => ({ productId, role: "same_model", confidence: 0.9 as MatchConfidence, shows: [0] })) } }) as Identified;
  const asksBlue = { intent: requestsOf(intent("R1", "add", "en azul")),
    extraction: [extracted("R1", "add", { target: { kind: "photo_same_message" }, values: [{ attributeWords: null, valueWords: current("azul") }] })] };

  test("adds the one certain same model that shows the value the photo contradicts, and leaves it as what the photo left", async () => {
    const h = harness({ message: photoMessage({ caption: "en azul" }), identification: otherPhoto(productCap), script: asksBlue });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId }] });
    expect(h.stageLog.slice(0, 2)).toEqual(["intent:primary", "extraction:primary"]);
    expect(h.store.memory.lastIncomingPhoto).toMatchObject({ left: { kind: "item", variantId: cap.variantId } });
  });

  test("another product named in the caption does not erase what the photo left", async () => {
    const pending: ChatPending = { id: id(701) as ChatPendingId, subject: { kind: "variant", productId: productPolo }, known: {}, quantity: 1 as PositiveInteger, price: null, order: null,
      lastChangedAt: hourBefore, sourceMessageId: id(81) as ChatMessageId, requestId: id(701) as ChatPendingId, doubt: null, pointSince: hourBefore, acknowledgedAt: null };
    const h = harness({ message: photoMessage({ caption: "en azul, el polo en M" }), identification: otherPhoto(productCap), pendings: pendingSet(pending),
      script: { intent: requestsOf(intent("R1", "add", "en azul"), intent("R2", "complete_pending", "el polo en M")),
        extraction: [...asksBlue.extraction, extracted("R2", "complete_pending", { target: { kind: "pending", ref: "Q1" as PendingRef, named: current("el polo") }, values: [{ attributeWords: null, valueWords: current("M") }] })],
        resolutions: [{ request: "R2" as RequestRef, kind: "chosen", productId: productPolo, values: [{ attribute: "Talla", value: "M", quote: current("M") }] }] } });

    await succeeded(h.run());

    expect(quantityOf(h.store, cap.variantId)).toBe(1);
    expect(quantityOf(h.store, poloM.variantId)).toBe(1);
    expect(h.store.memory.lastIncomingPhoto).toMatchObject({ left: { kind: "item", variantId: cap.variantId } });
  });

  test("a photo between several products starts no reading stage, also with an asked value", async () => {
    const search: PhotoSearch = { result: "between", seen: null, otherMatter: false, askedValues: [{ attribute: "color", value: "azul", inPhoto: "no" }],
      products: [productPolo, productCap].map((productId) => ({ productId, role: "same_model" as const, confidence: 0.9 as MatchConfidence, shows: [0] })) };
    const h = harness({ message: photoMessage({ caption: "en azul" }), identification: { kind: "between", productIds: [productPolo, productCap], search }, script: asksBlue });

    await succeeded(h.run());

    expect(h.stageLog.filter((entry) => !entry.startsWith("intent"))).toEqual([]);
    expect(h.store.pendings.pendings[0]!.subject).toEqual({ kind: "product", candidates: [productPolo, productCap] });
  });

  const notProduct = (otherMatter = false): Identified => ({ kind: "not_product", search: { ...emptyPhotoSearch("not_product"), otherMatter } }) as Identified;
  const about = (kind: "no_intent" | "not_sales" | "unsure", possiblePurchase: boolean) => ({ intent: (kind === "no_intent"
    ? { kind, reason: "question", language: "es", addresses: [], possiblePurchase } : { kind, language: "es", addresses: [], possiblePurchase }) as IntentReading });

  test("a possible purchase next to a photo that is not a product notifies, also after another matter", async () => {
    for (const script of [about("no_intent", true), about("unsure", true)]) {
      const h = harness({ message: photoMessage({ caption: "¿cuánto está?" }), identification: notProduct(), script });

      expect(await succeeded(h.run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "image_with_request" }] });
      expect(h.stageLog).toEqual(["intent:primary"]);
    }
  });

  test("a receipt with a payment report stays silent", async () => {
    const h = harness({ message: photoMessage({ caption: "ya te pagué" }), identification: notProduct(true), script: about("no_intent", false) });

    expect(await succeeded(h.run())).toMatchObject({ noticeDue: false, outcomes: [{ kind: "no_intent" }] });
    const chat = harness({ message: photoMessage({ caption: "mira" }), identification: notProduct(true), script: about("not_sales", false) });
    expect(await succeeded(chat.run())).toMatchObject({ noticeDue: false, outcomes: [{ kind: "not_sales" }] });
  });

  test("a store without photo search notifies a possible purchase and stays silent otherwise", async () => {
    const missed: Identified = { kind: "not_found", reason: "no_visual_match", reading: null };
    const off = "no_indexed_products" as CatalogSearchReadiness;
    const wanted = harness({ message: photoMessage({ caption: "este en M" }), identification: missed, readiness: off, script: about("unsure", true) });
    expect(await succeeded(wanted.run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "not_identified", source: "photo", silent: false }] });

    const chat = harness({ message: photoMessage({ caption: "gracias" }), identification: missed, readiness: off, script: about("no_intent", false) });
    expect(await succeeded(chat.run())).toMatchObject({ noticeDue: false, outcomes: [{ kind: "not_identified", silent: true }] });

    const captionless = harness({ identification: missed, readiness: off });
    expect(await succeeded(captionless.run())).toMatchObject({ noticeDue: false });
    expect(captionless.stageLog).toEqual([]);
  });

  test("a ready store without candidate photos answers product not recognized", async () => {
    const h = harness({ identification: { kind: "not_found", reason: "no_visual_match", reading: null }, readiness: "ready" });

    expect(await succeeded(h.run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "not_identified", source: "photo", silent: false }] });
    expect(h.stageLog).toEqual([]);
  });

  test("runs no stage when two same models show the value, and reports the product as not recognized", async () => {
    const h = harness({ message: photoMessage({ caption: "en azul" }), identification: otherPhoto(productCap, productPolo), script: asksBlue });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "not_identified" }] });
    expect(h.stageLog).toEqual([]);
  });

  test("a failed photo search starts no reading stage", async () => {
    const h = harness({ message: photoMessage({ caption: "lo quiero" }), overrides: { identifyProductsInImage: async () => err({ code: "PRODUCT_MATCHER_UNAVAILABLE" as const, message: "down" }) } });

    expect(await h.run()).toMatchObject({ success: false, error: { code: "PRODUCT_MATCHER_UNAVAILABLE" } });
    expect(h.stageLog).toEqual([]);
  });

  test("a locator outage on a photo fails the message as retryable and records nothing", async () => {
    const h = harness({ overrides: { identifyProductsInImage: async () => err({ code: "PRODUCT_LOCATOR_UNAVAILABLE" as const, message: "down" }) } });
    const result = await h.run();

    expect(result).toMatchObject({ success: false, error: { code: "PRODUCT_LOCATOR_UNAVAILABLE" } });
    expect(isRetryableChatMessageError((result as { error: ApplyChatMessageError }).error)).toBe(true);
    expect(h.calls).not.toContain("recordOutcome");
  });

  test("adds the photo's only variant without any stage call when it has no caption", async () => {
    const h = harness({ identification: visual(productCap) });

    expect(await succeeded(h.run())).toMatchObject({ kind: "applied", createdOrder: true, outcomes: [{ kind: "added", variantId: cap.variantId, quantity: 1 }], trace: { answer: "fixed", stageCalls: 0 } });
    expect(h.stageLog).toEqual([]);
    expect(h.store.memory.lastIncomingPhoto).toEqual({ left: { kind: "item", orderId: id(500), variantId: cap.variantId, quantity: 1 } });
  });

  test("marks the item added from a photo whose caption could not be read", async () => {
    const h = harness({ message: photoMessage({ caption: "x".repeat(2001) }), identification: visual(productCap) });
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "doubtful", reason: { kind: "caption_unread" } } }]);
  });

  test("adds the shown product when the caption of a product photo reads as no intent", async () => {
    const h = harness({ message: photoMessage({ caption: "qué linda se ve" }), identification: visual(productCap) });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId }], trace: { answer: "fixed" } });
    expect(h.stageLog).toEqual(["intent:primary"]);
  });

  describe("a product photo whose caption the intent reads as a question", () => {
    const question = { kind: "no_intent", reason: "question", language: "es", addresses: [] } as const;
    const asked = (extraction: readonly ExtractedRequest[], resolutions: readonly ProductResolution[], over: Partial<Options> = {}) =>
      harness({ message: photoMessage({ caption: "¿la tienen en negro?" }), identification: visual(productCap), script: { intent: question, extraction, resolutions }, ...over });
    const negro = { attributeWords: null, valueWords: current("negro") };

    test("reads the caption as the photo's add and does not add silently a value the product does not sell", async () => {
      const h = asked([extracted("R1", "add", { target: { kind: "photo_same_message" }, values: [negro] })], [{ request: "R1" as RequestRef, kind: "chosen", productId: productCap, values: [], unmatched: [current("negro")] }]);
      const applied = await succeeded(h.run());

      expect(quantityOf(h.store, cap.variantId)).toBeUndefined();
      expect(applied).toMatchObject({ noticeDue: true, outcomes: expect.arrayContaining([expect.objectContaining({ kind: "variant_not_available" })]) });
      expect(h.stageLog).toEqual(["intent:primary", "extraction:primary", "resolution:primary"]);
    });

    test("adds the shown product ×1 «Con duda» when the question asks for no value", async () => {
      const h = asked([extracted("R1", "add", { target: { kind: "photo_same_message" } })], []);

      expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId, quantity: 1 }] });
      expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "doubtful" } }]);
    });

    test("never applies the quantity or the price a question caption asks about", async () => {
      const quote = current("¿tienen 3?");
      const asking = [extracted("R1", "add", { target: { kind: "photo_same_message" }, quantity: { value: 3, mode: "add", quote }, price: { amount: 10, currency: "order", basis: "unit", quote } })];
      const h = asked(asking, []);

      expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId, quantity: 1 }] });
      expect(quantityOf(h.store, cap.variantId)).toBe(1);
      expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "doubtful" } }]);
      expect(h.changeSaves[0]!.changes).toMatchObject([{ after: { mentionedPrice: null } }]);
    });

    test("adds the shown product marked «Con duda» when the extraction of the question caption cannot be read", async () => {
      const h = asked([], [], { overrides: { stages: { ...stagesOf({ intent: question }, [], []), extractRequests: async () => err({ code: "INVALID_AI_RESPONSE", stage: "extraction", call: null, message: "x" }) } } });

      expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId }, { kind: "caption_not_applied" }], trace: { answer: "fixed" } });
      expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "doubtful", reason: { kind: "caption_unread" } } }]);
    });

    test("fails the message to be retried, adding nothing, when a transient error stops the extraction of the question caption", async () => {
      for (const code of ["AI_PROVIDER_UNAVAILABLE", "DEADLINE_EXCEEDED"] as const) {
        const h = asked([], [], { overrides: { stages: { ...stagesOf({ intent: question }, [], []), extractRequests: async () => err({ code, stage: "extraction", call: null, message: code }) } } });
        const result = await h.run();

        expect(result).toEqual({ success: false, error: expect.objectContaining({ code }) });
        expect(h.changeSaves).toEqual([]);
      }
    });

    test("does not read the other reasons for a value", async () => {
      const h = harness({ message: photoMessage({ caption: "qué linda se ve" }), identification: visual(productCap), script: { intent: { ...question, reason: "other" } } });
      await succeeded(h.run());

      expect(h.stageLog).toEqual(["intent:primary"]);
    });
  });

  test("leaves a pending for a product photo with several variants when its caption reads as no intent", async () => {
    const h = harness({ message: photoMessage({ caption: "qué linda se ve" }), identification: visual(productPolo) });

    expect(await succeeded(h.run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "pending_created" }, { kind: "variant_missing" }] });
  });

  test("marks the add of a product photo whose caption the intent was unsure about", async () => {
    const h = harness({ message: photoMessage({ caption: "mmm ese o el otro" }), identification: visual(productCap), script: { intent: { kind: "unsure", language: "es", addresses: [] } } });
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", decision: { kind: "doubtful", reason: { kind: "caption_unread" } } }]);
  });

  test("treats a caption of symbols as no caption: no stage runs", async () => {
    const h = harness({ message: photoMessage({ caption: "😍😍 !!" }), identification: visual(productCap) });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "added", variantId: cap.variantId }], trace: { answer: "fixed", stageCalls: 0 } });
    expect(h.stageLog).toEqual([]);
  });

  test("skips a text of symbols without a stage call", async () => {
    expect(await succeeded(harness({ message: textMessage("👍") }).run())).toEqual({ kind: "skipped", reason: "empty_text" });
  });

  test("adds the shown product next to a payment request in its caption", async () => {
    const h = harness({ message: photoMessage({ caption: "pásame tu yape" }), identification: visual(productCap), script: { intent: requestsOf(intent("R1", "payment_request", "pásame tu yape")),
      extraction: [extracted("R1", "payment_request")] } });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: expect.arrayContaining([expect.objectContaining({ kind: "added", variantId: cap.variantId }), expect.objectContaining({ kind: "payment_requested" })]) });
  });

  test("a message that is not about sales is recorded as such, with one call and no notice", async () => {
    const h = harness({ message: textMessage("ya terminamos de pintar la sala"), script: { intent: { kind: "not_sales", language: "es", addresses: [] } } });

    expect(await succeeded(h.run())).toMatchObject({ kind: "applied", noticeDue: false, outcomes: [{ kind: "not_sales" }], trace: { answer: "not_sales", stageCalls: 1 } });
    expect(outcomeKinds(h.store)).toEqual(["not_sales"]);
  });

  test("a product photo is added even when its caption reads as not about sales, without a doubt", async () => {
    const h = harness({ message: photoMessage({ caption: "mira lo que me llegó" }), identification: visual(productCap), script: { intent: { kind: "not_sales", language: "es", addresses: [] } } });

    expect(await succeeded(h.run())).toMatchObject({ outcomes: [expect.objectContaining({ kind: "added", variantId: cap.variantId })] });
  });

  test("a photo that matches no product notifies whatever its caption reads as", async () => {
    const notFound = { kind: "not_found", topDistance: 0.9 } as Identified;
    const notSales = harness({ message: photoMessage({ caption: "este en M" }), identification: notFound, script: { intent: { kind: "not_sales", language: "es", addresses: [] } } });
    const missed = harness({ message: photoMessage({ caption: "quiero este" }), identification: notFound, script: { intent: { kind: "unsure", language: "es", addresses: [] } } });

    for (const h of [notSales, missed]) expect(await succeeded(h.run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "not_identified", source: "photo", silent: false }] });
  });

  test("a caption that declines the product photo adds nothing", async () => {
    const h = harness({ message: photoMessage({ caption: "no la quiero" }), identification: visual(productCap), script: { intent: requestsOf(intent("R1", "decline", "no la quiero")),
      extraction: [extracted("R1", "decline", { target: { kind: "photo_same_message" } })] } });
    await succeeded(h.run());

    expect(quantityOf(h.store, cap.variantId)).toBeUndefined();
  });

  test("records not identified for a photo without a match and keeps it silent while the catalog cannot recognize photos", async () => {
    expect(await succeeded(harness({ identification: { kind: "not_found", topDistance: 0.9 } as Identified }).run())).toMatchObject({ noticeDue: true, outcomes: [{ kind: "not_identified", source: "photo", silent: false }] });
    expect(await succeeded(harness({ identification: { kind: "not_found", topDistance: 0.9 } as Identified, readiness: "no_indexed_products" as CatalogSearchReadiness }).run())).toMatchObject({ noticeDue: false });
  });

  test("still adds the product of a captioned photo when the store vocabulary read breaks", async () => {
    const h = harness({ message: photoMessage({ caption: "dame la gorra" }), identification: visual(productCap), script: { intent: requestsOf(intent("R1", "add", "la gorra")) },
      overrides: { findTagVocabulary: async () => { throw new Error("pool closed"); } } });

    expect((await h.run()).success).toBe(true);
    expect(h.identifyInputs).toEqual([expect.objectContaining({ vocabulary: { entries: [], timedOut: false } })]);
  });

  test("reads the store vocabulary once for a captioned photo and shares it with the cascade", async () => {
    const vocabulary: TagVocabulary = { entries: [{ id: "cat" as never, kind: "category", label: "Ropa", attribute: null }], timedOut: false };
    const h = harness({ message: photoMessage({ caption: "dame la gorra" }), identification: visual(productCap), vocabulary, recent: [productPolo], script: { intent: requestsOf(intent("R1", "add", "la gorra")) } });
    await succeeded(h.run());

    expect(h.calls.filter((name) => name === "findTagVocabulary")).toHaveLength(1);
    expect(h.identifyInputs).toEqual([expect.objectContaining({ vocabulary, caption: "dame la gorra", recentProductIds: [productPolo] })]);
    expect(h.recentSince[0]).toEqual(new Date(at.getTime() - 10 * 60_000));
  });

  test("a screenshot doubt between two products creates a product pending with one urgent notice and the which-product question", async () => {
    const h = harness({ message: photoMessage({ caption: "dame uno" }), identification: { kind: "between", productIds: [productPolo, productCap] } });
    const result = await succeeded(h.run());

    expect(result).toMatchObject({ kind: "applied", noticeDue: true, pendingsAfter: 1, photoCase: null });
    if (result.kind !== "applied") throw new Error("not applied");
    expect(result.outcomes.map(({ kind }) => kind)).toEqual(["pending_created", "not_clear", "questions"]);
    expect(result.outcomes[2]).toEqual({ kind: "questions", questions: [{ language: "es", kind: "which_product", products: ["Polo básico", "Gorra"] }] });
    expect(h.stageLog).not.toContain("extraction:primary");
    expect(h.store.pendings.pendings[0]!.subject).toEqual({ kind: "product", candidates: [productPolo, productCap] });
  });

  test("a screenshot pointing at several products reports not identified with the which-product-of-the-photo question", async () => {
    const h = harness({ identification: { kind: "not_found", reason: "several_products", reading: null } });
    const result = await succeeded(h.run());

    expect(result).toMatchObject({ noticeDue: true, outcomes: [{ kind: "not_identified", source: "photo", silent: false, photoMiss: "several_products" }, { kind: "questions", questions: [{ kind: "photo_which_product" }] }] });
    expect(h.store.pendings.pendings).toMatchObject([{ subject: { kind: "unrecognized", source: "photo", asked: null }, quantity: 1 }]);
  });

  test("a several-products miss stays silent while the catalog is not ready", async () => {
    const h = harness({ identification: { kind: "not_found", reason: "several_products", reading: null }, readiness: "no_indexed_products" as CatalogSearchReadiness });

    expect(await succeeded(h.run())).toMatchObject({ noticeDue: false, outcomes: [{ kind: "not_identified", silent: true, photoMiss: "several_products" }] });
  });

  test("the trace photo carries the summed usage and cost of the reading's calls", async () => {
    const calls = [{ step: "locate", model: "m", usage: { inputTokens: 100, outputTokens: 10 }, costUsd: 0.001, durationMs: 5, attempts: 1 },
      { step: "choose", model: "m", usage: { inputTokens: 200, outputTokens: 20 }, costUsd: 0.002, durationMs: 5, attempts: 1 }] as const;
    const reading = { location: { kind: "several" }, candidates: [], choice: null, calls, durationMs: 10 } as never;
    const h = harness({ identification: { kind: "not_found", reason: "several_products", reading } });
    const result = await succeeded(h.run());

    expect(h.traces[0]!.photo).toMatchObject({ usage: { inputTokens: 300, outputTokens: 30 }, costUsd: 0.003 });
    // The screenshot case keeps the unrecognized product the photo left.
    expect(result).toMatchObject({ photoCase: { reading, orderId: null, pendingId: h.store.pendings.pendings[0]!.id } });
  });

  test("keeps the screenshot case after the message commits, with the order and pending it ended with", async () => {
    const reading = { location: { kind: "several" }, candidates: [], choice: null, calls: [], durationMs: 10 } as never;
    const h = harness({ identification: { kind: "between", productIds: [productPolo, productCap], reading } });
    const result = await succeeded(h.run());

    expect(h.calls.indexOf("saveScreenshotCase")).toBeGreaterThan(h.calls.indexOf("transaction"));
    expect(h.savedCases).toEqual([expect.objectContaining({ companyId, messageId, reading, identification: expect.objectContaining({ kind: "between" }), orderId: null,
      pendingId: expect.any(String) })]);
    expect(result).toMatchObject({ photoCase: { pendingId: h.savedCases[0]!.pendingId } });
  });

  test("keeps no case for a text, and a failing case save leaves the photo applied", async () => {
    const text = harness({ message: textMessage("hola") });
    await succeeded(text.run());
    expect(text.savedCases).toEqual([]);

    const reading = { location: { kind: "several" }, candidates: [], choice: null, calls: [], durationMs: 10 } as never;
    const failing = harness({ identification: { kind: "not_found", reason: "several_products", reading }, overrides: { saveScreenshotCase: async () => { throw new Error("down"); } } });
    expect(await succeeded(failing.run())).toMatchObject({ kind: "applied", outcomes: [{ kind: "not_identified", photoMiss: "several_products" }, { kind: "questions" }] });
    expect(failing.store.outcomes.size).toBe(1);
  });

  test("retries when a stage's provider is unavailable and writes nothing", async () => {
    const h = harness({ message: textMessage("dame el polo"), script: { intent: { code: "AI_PROVIDER_UNAVAILABLE" } } });
    const result = await h.run();

    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "AI_PROVIDER_UNAVAILABLE" }) });
    expect(h.calls).not.toContain("transaction");
  });

  test("saves a trace with no decision time and the stage's error code when a stage fails, and still returns the error", async () => {
    const h = harness({ message: textMessage("dame el polo"), script: { intent: { code: "AI_PROVIDER_UNAVAILABLE" } } });
    const result = await h.run();

    expect(result).toEqual({ success: false, error: { code: "AI_PROVIDER_UNAVAILABLE", message: "AI_PROVIDER_UNAVAILABLE" } });
    expect(h.traces).toHaveLength(1);
    expect(h.traces[0]).toMatchObject({ decidedAt: null, intent: null, records: [{ stage: "intent", errorCode: "AI_PROVIDER_UNAVAILABLE" }] });
    expect(h.calls).toContain("saveMessageTrace");
    expect(h.calls).not.toContain("transaction");
  });

  test("keeps the intent and the stages that ran when a later stage fails", async () => {
    const h = harness({ message: textMessage("dame el polo"), script: { intent: requestsOf(intent("R1", "add", "el polo")), extraction: [addPolo("el polo")] },
      overrides: { findMentionCandidates: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } });
    const result = await h.run();

    expect(result).toEqual({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE", message: "down" } });
    expect(h.traces[0]).toMatchObject({ decidedAt: null, intent: { kind: "requests" }, records: [{ stage: "intent", errorCode: null }, { stage: "extraction", errorCode: null }] });
  });

  test("fails permanently for an invalid stage answer", async () => {
    const result = await harness({ message: textMessage("dame el polo"), script: { intent: { code: "INVALID_AI_RESPONSE" } } }).run();

    expect(result).toEqual({ success: false, error: expect.objectContaining({ code: "INVALID_AI_RESPONSE" }) });
  });

  test("ends as already processed without any work for a message with an outcome", async () => {
    const h = harness({ stored: { outcomes: [{ kind: "no_intent" }], noticeSentAt: null } });

    expect(await succeeded(h.run())).toEqual({ kind: "already_processed", noticeDue: false, replyDue: false });
    expect(h.calls).toEqual(["findOutcome"]);
  });

  test("ends as already processed when another run recorded the message first", async () => {
    let reads = 0;
    const winner: StoredChatMessageOutcome = { outcomes: [{ kind: "no_intent" }], noticeSentAt: null };
    const h = harness({ message: textMessage("hola"), overrides: {
      findOutcome: async () => ok(++reads > 2 ? winner : null),
      recordOutcome: async () => err({ code: "MESSAGE_ALREADY_PROCESSED" as const, message: "dup" }) } });

    expect(await succeeded(h.run())).toMatchObject({ kind: "already_processed" });
  });
});

describe("applyChatMessage: decisions", () => {
  test("applies «la quiero en M» on the only item as a doubtful variant change with no notice", async () => {
    const change = extracted("R1", "change_variant", { target: { kind: "context", basis: "only_item", ref: "I1" as ItemRef }, values: [{ attributeWords: null, valueWords: current("M") }] });
    const h = harness({ message: textMessage("la quiero en M"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "change_variant", "la quiero en M")), extraction: [change], resolutions: [] } });
    const applied = await succeeded(h.run());

    expect(applied.kind === "applied" && applied.noticeDue).toBe(false);
    expect(h.traces[0]!.records).toHaveLength(4);
    expect(h.changeSaves[0]!.changes.length).toBeGreaterThan(0);
    expect(h.changeSaves[0]!.changes.every((row) => row.decision.kind === "doubtful")).toBe(true);
    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", decision: { kind: "doubtful", reason: { kind: "variant_changed", attribute: "Talla", from: "L", to: "M" } } }));
    expect(quantityOf(h.store, poloM.variantId)).toBe(1);
  });

  test("decides a payment request as urgent with the open order and writes no change", async () => {
    const h = harness({ message: textMessage("¿cómo te pago?"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "payment_request", "cómo te pago")), extraction: [extracted("R1", "payment_request")] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: true, outcomes: [{ kind: "payment_requested", order: { kind: "open" } }] });
    expect(h.changeSaves).toHaveLength(0);
    expect(quantityOf(h.store, poloL.variantId)).toBe(1);
  });

  test("applies the doubtful changes and notifies only the urgent ones of one message", async () => {
    const doubtful = extracted("R1", "change_variant", { target: { kind: "context", basis: "only_item", ref: "I1" as ItemRef }, values: [{ attributeWords: null, valueWords: current("M") }] });
    const h = harness({ message: textMessage("en M, y cómo te pago"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "change_variant", "en M"), intent("R2", "payment_request", "cómo te pago")),
      extraction: [doubtful, extracted("R2", "payment_request")] } });
    const applied = await succeeded(h.run());

    expect(applied.kind === "applied" && applied.trace.doubtfulCount).toBe(1);
    expect(applied).toMatchObject({ noticeDue: true, outcomes: expect.arrayContaining([expect.objectContaining({ kind: "payment_requested" })]) });
    expect(h.changeSaves[0]!.changes.every((row) => row.decision.kind === "doubtful")).toBe(true);
  });
});

describe("applyChatMessage: too many requests", () => {
  test("cuts the requests beyond the tenth and reports too_many_actions as urgent", async () => {
    const ids = Array.from({ length: 11 }, (_, index) => `R${index + 1}`);
    const h = harness({ message: textMessage("cómo te pago"), target: poloTarget(), script: { intent: requestsOf(...ids.map((request) => intent(request, "payment_request", "cómo te pago"))),
      extraction: ids.slice(0, 10).map((request, index) => extracted(request, "payment_request", { quantity: { value: index + 1, mode: "set", quote: current("cómo te pago") } })) } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: true, outcomes: expect.arrayContaining([expect.objectContaining({ kind: "invalid_action", reason: "too_many_actions" })]) });
    expect(applied.kind === "applied" && applied.trace.actionKinds).toHaveLength(10);
  });
});

const pointOf = (over: Partial<StoredChatPending> = {}): StoredChatPending => ({ id: id(700) as ChatPendingId, subject: { kind: "variant", productId: productPolo }, known: {}, quantity: 3 as PositiveInteger, price: null,
  order: { orderId: id(9) as OrderId, attachedAt: hourBefore }, lastChangedAt: hourBefore, sourceMessageId: id(70) as ChatMessageId, requestId: id(700) as ChatPendingId,
  doubt: { reason: { kind: "quantity_set", quantity: 3 as PositiveInteger } }, pointSince: hourBefore, acknowledgedAt: null, ...over });
const inheritedFromQuantity = { kind: "inherited", from: { kind: "quantity_set", quantity: 3 } };

describe("applyChatMessage: a pending quantity the confirming reading disputes", () => {
  const pending = { kind: "pending", ref: "Q1" as PendingRef, named: null } as const;
  const answer = (value: number) => extracted("R1", "complete_pending", { target: pending, values: [{ attributeWords: null, valueWords: current("M") }], quantity: { value, mode: "set", quote: current("serían") } });
  const disputed = (pendings: ChatPendings, confirmingValue: number) => harness({ message: textMessage("en M, serían 2"), target: poloTarget(), pendings,
    script: { intent: requestsOf(intent("R1", "complete_pending", "en M, serían 2")), extraction: [answer(2)], confirmingExtraction: [answer(confirmingValue)] } });

  test("marks the item an answer with a number creates when the confirming reading says another number", async () => {
    const h = disputed(pendingSet(pointOf({ doubt: null, quantity: 3 as PositiveInteger })), 3);
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", after: expect.objectContaining({ variantId: poloM.variantId, quantity: 2 }),
      decision: { kind: "doubtful", reason: { kind: "quantity_set", quantity: 2 } } }));
  });

  test("keeps a mark on the item when the pending already had a doubt", async () => {
    const h = disputed(pendingSet(pointOf()), 3);
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", after: expect.objectContaining({ variantId: poloM.variantId }), decision: { kind: "doubtful", reason: expect.anything() } }));
  });

  test("waits for the confirming extraction of a sure quantity on a pending instead of aborting it", async () => {
    const h = disputed(pendingSet(pointOf({ doubt: null, quantity: 3 as PositiveInteger })), 2);
    await succeeded(h.run());

    expect(h.stageLog).toContain("extraction:confirming");
    expect(h.signals[1]!.aborted).toBe(false);
  });
});

describe("applyChatMessage: pendings with a doubt", () => {
  const completeWithM = (quantity: number | null) => ({ message: textMessage(quantity === null ? "el polo en M" : "uno en M"), target: poloTarget(), script: { intent: requestsOf(intent("R1", quantity === null ? "add" : "complete_pending", quantity === null ? "el polo en M" : "uno en M")),
    extraction: [quantity === null ? addPolo("el polo") : extracted("R1", "complete_pending", { target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [{ attributeWords: null, valueWords: current("M") }],
      quantity: { value: quantity, mode: "set", quote: current("uno") } })], resolutions: quantity === null ? [poloInM()] : [] } });

  test("applies a doubtful quantity change on a pending with its doubt and an unacknowledged point", async () => {
    const more = extracted("R1", "change_quantity", { target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, quantity: { value: 2, mode: "add", quote: current("2 más") } });
    const h = harness({ message: textMessage("2 más de esas"), target: poloTarget(), pendings: pendingSet(pointOf({ doubt: null, quantity: 2 as PositiveInteger, acknowledgedAt: hourBefore })),
      script: { intent: requestsOf(intent("R1", "change_quantity", "2 más")), extraction: [more] } });
    await succeeded(h.run());

    expect(h.store.pendings.pendings[0]).toMatchObject({ quantity: 4, doubt: { reason: { kind: "quantity_set", quantity: 4 } }, pointSince: at, acknowledgedAt: null });
    expect(h.changeSaves[0]!.changes).toHaveLength(0);
  });

  test("gives the item created by a full completion the pending's «Con duda»", async () => {
    const h = harness({ ...completeWithM(null), pendings: pendingSet(pointOf()) });
    await succeeded(h.run());

    expect(h.store.pendings.pendings).toHaveLength(0);
    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", after: expect.objectContaining({ variantId: poloM.variantId }), decision: { kind: "doubtful", reason: inheritedFromQuantity } }));
  });

  test("gives the item created by a split completion the pending's «Con duda» while the remainder keeps the pending id", async () => {
    const h = harness({ ...completeWithM(1), pendings: pendingSet(pointOf()) });
    await succeeded(h.run());

    expect(h.store.pendings.pendings).toMatchObject([{ id: id(700), quantity: 2 }]);
    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", after: expect.objectContaining({ variantId: poloM.variantId, quantity: 1 }), decision: { kind: "doubtful", reason: inheritedFromQuantity } }));
  });

  test("gives the item a completion creates the doubt of the quantity change the same message made on the pending", async () => {
    const pending = { kind: "pending", ref: "Q1" as PendingRef, named: null } as const;
    const more = extracted("R1", "change_quantity", { target: pending, quantity: { value: 2, mode: "add", quote: current("2 más") } });
    const complete = extracted("R2", "complete_pending", { target: pending, values: [{ attributeWords: null, valueWords: current("M") }] });
    const h = harness({ message: textMessage("2 más en M"), target: poloTarget(), pendings: pendingSet(pointOf({ doubt: null, quantity: 1 as PositiveInteger })),
      script: { intent: requestsOf(intent("R1", "change_quantity", "2 más"), intent("R2", "complete_pending", "en M")), extraction: [more, complete] } });
    await succeeded(h.run());

    expect(h.store.pendings.pendings).toHaveLength(0);
    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", after: expect.objectContaining({ variantId: poloM.variantId, quantity: 3 }), decision: { kind: "doubtful", reason: { kind: "quantity_set", quantity: 3 } } }));
  });

  test("marks only the variant a completion created, not the other lines the message changes", async () => {
    const both = harness({ message: textMessage("el polo en M y una gorra"), target: poloTarget(), pendings: pendingSet(pointOf()), script: { intent: requestsOf(intent("R1", "add", "el polo en M"), intent("R2", "add", "una gorra")),
      extraction: [addPolo("el polo"), extracted("R2", "add", { target: { kind: "named", words: current("una gorra") } })], resolutions: [poloInM(), chosen("R2", productCap)] } });
    await succeeded(both.run());
    const rows = both.changeSaves[0]!.changes;

    expect(rows.find((row) => row.after?.variantId === cap.variantId)?.decision).toEqual({ kind: "applied" });
    expect(rows.find((row) => row.after?.variantId === poloM.variantId)?.decision).toMatchObject({ kind: "doubtful" });
  });

  test("gives no mark when the doubt was acknowledged", async () => {
    const h = harness({ ...completeWithM(null), pendings: pendingSet(pointOf({ acknowledgedAt: at })) });
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toContainEqual(expect.objectContaining({ kind: "added", decision: { kind: "applied" } }));
  });
});

describe("applyChatMessage: questions and noted prices", () => {
  test("adds the suggested question of an urgent decision as the questions outcome", async () => {
    const order = existingOrder([...poloOrder().items, ...existingOrder().items]);
    const target: ChatOrderTarget = { kind: "open", order, productIds: new Map([[poloL.variantId, productPolo], [cap.variantId, productCap]]) };
    const h = harness({ message: textMessage("quita uno"), target, script: { intent: requestsOf(intent("R1", "remove", "quita uno")), extraction: [extracted("R1", "remove")] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ kind: "applied", noticeDue: true, outcomes: expect.arrayContaining([{ kind: "questions", questions: [expect.objectContaining({ kind: "which_item_to_remove" })] }]) });
  });

  test("applies a price noted from context as «Con duda» with price_noted", async () => {
    const price = extracted("R1", "mention_price", { target: { kind: "item", ref: "I1" as ItemRef, named: null }, price: { amount: 30, currency: "order", basis: "unit", quote: current("a 30") } });
    const h = harness({ message: textMessage("a 30"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "mention_price", "a 30")), extraction: [price] } });
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "mentioned_price_set", decision: { kind: "doubtful", reason: { kind: "price_noted" } } }]);
  });
});

describe("applyChatMessage: link notice", () => {
  const sureAdd = () => ({ message: textMessage("dame una gorra"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "add", "una gorra")),
    extraction: [extracted("R1", "add", { target: { kind: "named", words: current("una gorra") } })], resolutions: [chosen("R1", productCap)] } });

  test("sends «Pedido #N cambió» once per cycle after a recorded link action", async () => {
    const armed = harness({ ...sureAdd(), armed: true });
    const applied = await succeeded(armed.run());

    expect(applied).toMatchObject({ noticeDue: true, outcomes: expect.arrayContaining([{ kind: "changed_after_link", orderId: id(9) }]) });
    expect(armed.store.linkNotices).toEqual([true]);
    // The next message finds the arming read false (the notice closed the cycle) and sends nothing for that reason.
    const second = await succeeded(harness({ ...sureAdd(), armed: false }).run());
    expect(second.kind === "applied" && second.outcomes.some(({ kind }) => kind === "changed_after_link")).toBe(false);
  });

  test("sends no «Pedido #N cambió» before any recorded link action", async () => {
    const h = harness({ ...sureAdd(), armed: false });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ noticeDue: false });
    expect(h.store.linkNotices).toEqual([false]);
  });

  test("appends the changed-after-link sentence to an urgent problem and closes the cycle", async () => {
    const h = harness({ message: textMessage("dame una gorra y cómo te pago"), target: poloTarget(), armed: true, script: { intent: requestsOf(intent("R1", "add", "una gorra"), intent("R2", "payment_request", "cómo te pago")),
      extraction: [extracted("R1", "add", { target: { kind: "named", words: current("una gorra") } }), extracted("R2", "payment_request")], resolutions: [chosen("R1", productCap)] } });
    await succeeded(h.run());

    expect(h.store.linkNotices).toEqual([true]);
  });

  test("sends «Pedido #N cambió» for a doubtful change and closes the cycle", async () => {
    const change = extracted("R1", "change_variant", { target: { kind: "context", basis: "only_item", ref: "I1" as ItemRef }, values: [{ attributeWords: null, valueWords: current("M") }] });
    const h = harness({ message: textMessage("la quiero en M"), target: poloTarget(), armed: true, script: { intent: requestsOf(intent("R1", "change_variant", "la quiero en M")), extraction: [change] } });
    const applied = await succeeded(h.run());

    expect(applied.kind === "applied" && applied.outcomes.some(({ kind }) => kind === "changed_after_link")).toBe(true);
    expect(h.store.linkNotices).toEqual([true]);
  });

  test("sends «Pedido #N cambió» for a message that only creates a «Por resolver» point of the open order", async () => {
    const poloNoValue = extracted("R1", "add", { target: { kind: "named", words: current("el polo") } });
    const h = harness({ message: textMessage("dame el polo"), target: poloTarget(), armed: true, script: { intent: requestsOf(intent("R1", "add", "el polo")), extraction: [poloNoValue],
      resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productPolo, values: [] }] } });
    const applied = await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toHaveLength(0);
    expect(h.changeSaves[0]!.pendingsAfter).toHaveLength(1);
    expect(applied).toMatchObject({ kind: "applied", pendingsAfter: 1, outcomes: expect.arrayContaining([{ kind: "changed_after_link", orderId: id(9) }]) });
    expect(h.store.linkNotices).toEqual([true]);
  });

  const confirmedTarget = (): ChatOrderTarget => {
    const order = { ...poloOrder(), checkoutConfirmedAt: hourBefore };
    return { kind: "open", order, productIds: new Map(order.items.map((item) => [item.variantId, productPolo])) };
  };

  test("marks the change of a confirmed order, and tells none for a «Por resolver» point alone", async () => {
    const grown = await succeeded(harness({ ...sureAdd(), target: confirmedTarget(), armed: false,
      overrides: { findChangeNoticeFacts: async () => ok({ personLinkAt: null, linkAt: null, reviewedAt: null, noticedAt: null }) } }).run());
    expect(grown.kind === "applied" && grown.outcomes).toContainEqual({ kind: "changed_after_link", orderId: id(9), afterCommitment: true });

    const poloNoValue = extracted("R1", "add", { target: { kind: "named", words: current("el polo") } });
    const point = await succeeded(harness({ message: textMessage("dame el polo"), target: confirmedTarget(), armed: true, script: { intent: requestsOf(intent("R1", "add", "el polo")),
      extraction: [poloNoValue], resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productPolo, values: [] }] } }).run());
    expect(point.kind === "applied" && point.outcomes.some(({ kind }) => kind === "changed_after_link")).toBe(false);
  });

  test("sends nothing for a message that changes neither the lines nor the points", async () => {
    const h = harness({ message: textMessage("hola"), target: poloTarget(), armed: true });
    const applied = await succeeded(h.run());

    expect(applied.kind === "applied" && applied.outcomes.some(({ kind }) => kind === "changed_after_link")).toBe(false);
    expect(h.store.linkNotices).toEqual([]);
  });
});

describe("applyChatMessage: trace and shadow", () => {
  test("saves the order even when the trace cannot be saved", async () => {
    const h = harness({ message: textMessage("hola"), overrides: { saveMessageTrace: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } });

    expect(await succeeded(h.run())).toMatchObject({ kind: "applied" });
    expect(h.store.outcomes.size).toBe(1);
  });

  test("saves the order even when the trace builder throws", async () => {
    const h = harness({ message: textMessage("hola"), overrides: { buildMessageTrace: () => { throw new Error("boom"); } } });

    expect(await succeeded(h.run())).toMatchObject({ kind: "applied" });
  });

  test("hands the shadow reader's kinds to the trace and never applies them", async () => {
    const shadow = { answer: "actions" as const, actionKinds: ["add"], usage: null, costUsd: null };
    const h = harness({ message: textMessage("hola"), shadow: Promise.resolve(shadow) });
    await succeeded(h.run());

    expect(h.traces[0]!.shadow).toEqual(shadow);
    expect(outcomeKinds(h.store)).toEqual(["no_intent"]);
  });

  test("bounds the wait for the shadow after commit", async () => {
    const h = harness({ message: textMessage("hola"), shadow: new Promise(() => undefined), limits: { shadowWaitMs: 20 } });
    const started = performance.now();
    await succeeded(h.run());

    expect(performance.now() - started).toBeLessThan(1000);
    expect(h.traces[0]!.shadow).toBeNull();
    expect(h.traces[0]!.shadowWaitMs).toBeGreaterThanOrEqual(15);
  });

  test("never calls the stages, the catalog or the model inside the transaction", async () => {
    const h = harness({ message: textMessage("dame el polo M"), script: { intent: requestsOf(intent("R1", "add", "el polo M")), extraction: [addPolo()], resolutions: [chosen("R1", productPolo)] } });
    await succeeded(h.run());
    const tx = h.calls.indexOf("transaction");

    for (const name of ["loadReadingContext", "findMentionCandidates", "findProductsForReading"]) expect(h.calls.lastIndexOf(name)).toBeLessThan(tx);
  });
});

describe("applyChatMessage: persistence", () => {
  test("rolls the order and the pendings back together when saving the outcome fails", async () => {
    const h = harness({ message: textMessage("dame el polo M"), script: { intent: requestsOf(intent("R1", "add", "el polo M")), extraction: [addPolo()], resolutions: [poloInM()] },
      overrides: { recordOutcome: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } });
    const result = await h.run();

    expect(result.success).toBe(false);
    expect(h.store.orders.size).toBe(0);
    expect(h.store.messages.size).toBe(0);
  });

  test("writes the pendings row only when the pendings or the memory changed", async () => {
    const h = harness({ message: textMessage("hola"), memory: { lastIncomingPhoto: null, lastRequestAt: null } });
    await succeeded(h.run());

    expect(h.pendingSaves).toHaveLength(0);
  });
});

describe("applyChatMessage: founder decision 5", () => {
  const intentJson = { outcome: "requests", noIntentReason: null, language: "es", addresses: [], requests: [{ kind: "add", quote: { message: "current", text: "el polo M" } }] };
  const extractionJson = { requests: [{ request: "R1", target: { kind: "named", ref: null, named: { message: "current", text: "el polo" }, basis: null },
    values: [{ attribute: null, value: { message: "current", text: "M" } }], quantity: null, price: null, changeVerb: null, tags: [] }] };
  const resolutionJson = { results: [{ request: "R1", kind: "chosen", products: ["P1"], values: [{ attribute: "Talla", value: "M", quote: "M" }] }] };

  test("configuring the extraction stage with the fake model leaves intent and resolution on their configured models and yields the same decisions", async () => {
    const openaiStages: string[] = [];
    const openai: StructuredModel = async (request) => {
      openaiStages.push(request.stage);
      return { success: true, data: { json: request.stage === "intent" ? intentJson : resolutionJson, usage: null } };
    };
    const fake = createFakeStructuredModel({ extraction: [{ json: extractionJson }] });
    const real = createReaderStages({ READER_EXTRACTION_PROVIDER: "fake" }, promptRegistry, { openai, fake });
    const h = harness({ message: textMessage("dame el polo M"), overrides: { stages: real } });
    const applied = await succeeded(h.run());

    const scripted = harness({ message: textMessage("dame el polo M"), script: { intent: requestsOf(intent("R1", "add", "el polo M")), extraction: [addPolo()], resolutions: [poloInM()] } });
    const baseline = await succeeded(scripted.run());
    expect(applied.kind === "applied" && applied.outcomes).toEqual(baseline.kind === "applied" ? baseline.outcomes : null);
    expect(applied).toMatchObject({ outcomes: [{ kind: "added", variantId: poloM.variantId }] });
    expect(fake.requests.map(({ stage }) => stage)).toEqual(["extraction"]);
    expect(openaiStages).toEqual(["intent", "resolution"]);
    expect(h.traces[0]!.records.map(({ call }) => `${call?.stage}:${call?.provider}`)).toEqual(["intent:openai", "extraction:fake", "resolution:openai"]);
  });
});

describe("applyChatMessage: a set quantity right after a photo that left a pending", () => {
  test("goes to the pending of the photo just sent, not to the only line the model chose", async () => {
    const aimed = extracted("R1", "change_quantity", { target: { kind: "item", ref: "I1" as ItemRef, named: null }, quantity: { value: 3, mode: "set", quote: current("sean 3") } });
    const photoPending = pointOf({ doubt: null, quantity: 1 as PositiveInteger, order: null });
    const h = harness({ message: textMessage("que sean 3"), target: poloTarget(), pendings: pendingSet(photoPending), memory: { lastIncomingPhoto: { left: { kind: "pending", pendingId: photoPending.id } }, lastRequestAt: null },
      script: { intent: requestsOf(intent("R1", "change_quantity", "sean 3")), extraction: [aimed] } });
    await succeeded(h.run());

    expect(h.store.pendings.pendings[0]).toMatchObject({ quantity: 3, doubt: { reason: { kind: "quantity_set", quantity: 3 } } });
    expect(h.changeSaves[0]?.changes ?? []).toHaveLength(0);
  });
});

describe("applyChatMessage: a text miss in a company without offered products", () => {
  const zapatillasMiss = (readiness?: CatalogSearchReadiness) => harness({ message: textMessage("quiero zapatillas"), readiness,
    script: { intent: requestsOf(intent("R1", "add", "quiero zapatillas")),
      extraction: [extracted("R1", "add", { target: { kind: "named", words: current("zapatillas") } })],
      resolutions: [{ request: "R1" as RequestRef, kind: "none" }] } });

  test("keeps a text miss silent in a company without active products", async () => {
    expect(await succeeded(zapatillasMiss("no_active_products").run())).toMatchObject({ outcomes: [{ kind: "not_identified", source: "text", silent: true }], noticeDue: false });
  });

  test("text misses stay silent when all products are hidden", async () => {
    expect(await succeeded(zapatillasMiss("all_products_hidden").run())).toMatchObject({ outcomes: [{ kind: "not_identified", source: "text", silent: true }], noticeDue: false });
  });

  test("tells the seller about a text miss in a company with products", async () => {
    expect(await succeeded(zapatillasMiss().run())).toMatchObject({ outcomes: [{ kind: "not_identified", source: "text", silent: false }], noticeDue: true });
  });
});


describe("applyChatMessage: volume prices", () => {
  const twelve = { value: 12, mode: "set" as const, quote: current("12") };
  const addTwelve = (): Options => ({ message: textMessage("ponme 12 polos M"), script: { intent: requestsOf(intent("R1", "add", "12 polos M")),
    extraction: [{ ...addPolo("polos"), quantity: twelve }], resolutions: [poloInM()] } });
  const pricingCalls = (h: ReturnType<typeof harness>) => h.calls.filter((call) => call === "findVariantPricing").length;

  test("reads pricing once, only for the touched lines, and not at all when no line is added or changes quantity", async () => {
    const seen: (readonly VariantId[])[] = [];
    const h = harness({ ...addTwelve(), target: poloTarget(), overrides: { findVariantPricing: async (ids) => { seen.push(ids); return ok(new Map(ids.map((variantId) => [variantId, pricingOf(variantId)]))); } } });
    await succeeded(h.run());
    expect(seen).toEqual([[poloM.variantId]]);

    const none = harness({ message: textMessage("hola, buenas tardes"), target: poloTarget() });
    await succeeded(none.run());
    expect(pricingCalls(none)).toBe(0);
    const mentioned = harness({ message: textMessage("a 7 soles"), target: poloTarget(), script: { intent: requestsOf(intent("R1", "mention_price", "a 7 soles")) } });
    await succeeded(mentioned.run());
    expect(pricingCalls(mentioned)).toBe(0);
  });

  test("prices a new chat order at the tier and applies the tier price to the stored order", async () => {
    const h = harness(addTwelve());
    const applied = await succeeded(h.run());

    const order = [...h.store.orders.values()][0]!;
    expect(order.items.map((item) => [item.quantity, item.unitPrice.amount, item.subtotal.amount])).toEqual([[12, 28, 336]]);
    expect(order.total).toEqual(money(336));
    expect(applied).toMatchObject({ kind: "applied", repricedLines: 1 });
  });

  test("message change snapshots carry the repriced unit price", async () => {
    const h = harness({ ...addTwelve(), target: poloTarget() });
    await succeeded(h.run());

    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "added", after: { quantity: 12, unitPrice: money(28) } }]);
  });

  test("the applied outcome counts the lines stored at a price different from their variant's sale price", async () => {
    const below = harness({ message: textMessage("ponme 9 polos M"), script: { intent: requestsOf(intent("R1", "add", "9 polos M")),
      extraction: [{ ...addPolo("polos"), quantity: { ...twelve, value: 9 } }], resolutions: [poloInM()] } });
    expect(await succeeded(below.run())).toMatchObject({ kind: "applied", repricedLines: 0 });
    expect(await succeeded(harness(addTwelve()).run())).toMatchObject({ kind: "applied", repricedLines: 1 });
  });

  test("a pending completed with «M» for 12 units becomes a line at the tier price", async () => {
    const pending = { ...pointOf({ doubt: null, quantity: 12 as PositiveInteger }) };
    const h = harness({ message: textMessage("en M"), target: poloTarget(), pendings: pendingSet(pending), script: { intent: requestsOf(intent("R1", "complete_pending", "en M")),
      extraction: [extracted("R1", "complete_pending", { target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [{ attributeWords: null, valueWords: current("M") }] })] } });
    await succeeded(h.run());

    const line = [...h.store.orders.values()][0]!.items.find((item) => item.variantId === poloM.variantId);
    expect([line?.quantity, line?.unitPrice, line?.subtotal]).toEqual([12, money(28), money(336)]);
  });

  test("a pending completion that creates the chat order prices every line of the new order", async () => {
    const pending = pointOf({ doubt: null, quantity: 12 as PositiveInteger, order: null });
    const h = harness({ message: textMessage("en M"), pendings: pendingSet(pending), script: { intent: requestsOf(intent("R1", "complete_pending", "en M")),
      extraction: [extracted("R1", "complete_pending", { target: { kind: "pending", ref: "Q1" as PendingRef, named: null }, values: [{ attributeWords: null, valueWords: current("M") }] })] } });
    const applied = await succeeded(h.run());

    expect(applied).toMatchObject({ createdOrder: true, repricedLines: 1 });
    expect([...h.store.orders.values()][0]!.items.map((item) => [item.quantity, item.unitPrice.amount])).toEqual([[12, 28]]);
  });

  test("a new line whose variant vanished before the lock fails with the retryable PERSISTENCE_UNAVAILABLE and writes nothing", async () => {
    const h = harness({ ...addTwelve(), target: poloTarget(), overrides: { findVariantPricing: async () => ok(new Map()) } });
    const result = await h.run();

    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(isRetryableChatMessageError((result as { error: ApplyChatMessageError }).error)).toBe(true);
    expect(h.calls).not.toContain("saveItemChanges");
    expect(h.calls).not.toContain("recordOutcome");
    expect(quantityOf(h.store, poloM.variantId)).toBeUndefined();
  });

  test("a failed pricing read fails the message with its error and writes nothing", async () => {
    const h = harness({ ...addTwelve(), overrides: { findVariantPricing: async () => err({ code: "INVALID_STORED_DATA" as const, message: "bad" }) } });
    expect(await h.run()).toMatchObject({ success: false });
    expect(h.calls).not.toContain("saveNewOrder");
  });
});

describe("applyChatMessage: discounts", () => {
  const polos20 = { id: id(71), name: "Polos 20", value: { kind: "percent" as const, percent: 20 } };
  const withPromotion: Options["overrides"] = { activePromotions: async () => ok(new Map([[productPolo, [polos20]]])) };
  const order30 = { value: { kind: "amount" as const, amount: money(30) }, reason: null, givenBy: { userId: "seller", name: "Seller" }, amount: money(30) };
  /** Polo L 35.00 and «Gorra» 25.00 with 30.00 off the order. */
  const discountedTarget = (): ChatOrderTarget => {
    const share = (amount: number, price: number) => ({ regularUnitPrice: money(price), promotion: null, manual: null, orderShare: money(amount) });
    const [polo] = poloOrder().items;
    const [capLine] = existingOrder().items;
    const order = { ...existingOrder([{ ...polo!, discounts: share(17.5, 35) }, { ...capLine!, discounts: share(12.5, 25) }]), itemsTotal: money(60), total: money(30), discounts: { order: order30, freeDelivery: null } };
    return { kind: "open", order, productIds: new Map([[poloL.variantId, productPolo], [cap.variantId, productCap]]) };
  };

  test("a message that orders a polo in promotion creates the order at the reduced price", async () => {
    const h = harness({ message: textMessage("quiero un polo M"), overrides: withPromotion,
      script: { intent: requestsOf(intent("R1", "add", "un polo M")), extraction: [addPolo("un polo")], resolutions: [poloInM()] } });
    await succeeded(h.run());

    expect([...h.store.orders.values()][0]).toMatchObject({ total: money(28), items: [{ unitPrice: money(28), discounts: { regularUnitPrice: money(35), promotion: polos20 } }] });
    expect(h.changeSaves[0]!.changes[0]!.after).toMatchObject({ unitPrice: money(28), regularUnitPrice: money(35), discounts: { promotion: polos20, manual: null } });
  });

  test("a message that only asks for a discount changes no price", async () => {
    const h = harness({ message: textMessage("¿me haces un descuento?"), target: poloTarget(), overrides: withPromotion });
    await succeeded(h.run());

    expect(h.calls).not.toContain("saveItemChanges");
    expect([...h.store.orders.values()][0]!.items[0]).toMatchObject({ unitPrice: money(35) });
  });

  test("a message that leaves nothing to charge is applied, marked «Con duda» and keeps the removed discounts", async () => {
    const reported: unknown[] = [];
    const h = harness({ message: textMessage("ya no quiero el polo"), target: discountedTarget(), overrides: { reportChatDiscountsRemoved: (event) => reported.push(event) },
      script: { intent: requestsOf(intent("R1", "remove", "ya no quiero el polo")), extraction: [extracted("R1", "remove", { target: { kind: "named", words: current("el polo") } })],
        resolutions: [{ request: "R1" as RequestRef, kind: "chosen", productId: productPolo, values: [] }] } });
    await succeeded(h.run());

    const order = h.store.orders.get(id(9))!;
    expect(order).toMatchObject({ total: money(25), items: [{ variantId: cap.variantId, unitPrice: money(25) }] });
    expect(order.discounts).toBeUndefined();
    expect(h.changeSaves[0]!.changes).toMatchObject([{ kind: "removed", decision: { kind: "doubtful", reason: { kind: "discounts_removed" } } }]);
    expect(h.changeSaves[0]!.discountsBefore).toEqual({ order: { value: order30.value, reason: null, givenBy: order30.givenBy }, lines: [], freeDelivery: null });
    expect(reported).toEqual([{ companyId, orderId: id(9), messageId, orderDiscount: true, lineCount: 0 }]);
  });

  test("a message that only notes a mentioned price neither settles the free delivery nor changes the total", async () => {
    const base = poloTarget();
    if (base.kind !== "open") throw new Error("Expected an open order");
    const delivery = { method: "home", pricing: { deliveryPayment: "prepaid", extraFee: null } } as unknown as OrderAggregate["delivery"];
    const order = { ...base.order, delivery, deliveryCost: money(10), deliveryCharge: money(10), itemsTotal: money(35), total: money(45) };
    const h = harness({ message: textMessage("el polo a 30"), target: { ...base, order },
      overrides: { activeFreeDeliveries: async () => ok([{ id: id(72), name: "Desde 30", minimum: money(30), zones: { kind: "all" as const } }]) },
      script: { intent: requestsOf(intent("R1", "mention_price", "a 30")),
        extraction: [extracted("R1", "mention_price", { target: { kind: "item", ref: "I1" as ItemRef, named: null }, price: { amount: 30, currency: "order", basis: "unit", quote: current("a 30") } })] } });
    await succeeded(h.run());

    expect(h.store.orders.get(id(9))).toMatchObject({ deliveryCharge: money(10), total: order.total, items: [{ mentionedPrice: { amount: money(30) } }] });
    expect(h.store.orders.get(id(9))!.discounts).toBeUndefined();
  });
});

describe("applyChatMessage: unrecognized products and choices of the seller", () => {
  const unknown = (request: string, words: string, quantity: number | null = null) => extracted(request, "add",
    { target: { kind: "named", words: current(words) }, quantity: quantity === null ? null : { value: quantity, mode: "set", quote: current(String(quantity)) } });
  const unrecognizedOf = (store: Store) => store.pendings.pendings.filter(({ subject }) => subject.kind === "unrecognized");
  const asked = (n: number, hoursAgo: number): ChatPending => ({ id: id(n) as ChatPendingId, subject: { kind: "unrecognized", source: "photo",
    asked: { id: id(n + 1) as AskId, pendingId: id(n) as ChatPendingId, at: new Date(at.getTime() - hoursAgo * 3_600_000) } }, known: {}, quantity: 1 as PositiveInteger, price: null, order: null,
    lastChangedAt: new Date(at.getTime() - hoursAgo * 3_600_000), sourceMessageId: id(900) as ChatMessageId, requestId: id(n) as ChatPendingId, doubt: null,
    pointSince: hourBefore, acknowledgedAt: null });

  test("a silent miss leaves no pending", async () => {
    const h = harness({ identification: { kind: "not_found", reason: "several_products", reading: null }, readiness: "no_indexed_products" as CatalogSearchReadiness });
    await succeeded(h.run());
    expect(h.store.pendings.pendings).toEqual([]);
  });

  test("a photo with several products leaves one and a text with two unknown products leaves two", async () => {
    const photo = harness({ identification: { kind: "not_found", reason: "several_products", reading: null } });
    await succeeded(photo.run());
    expect(unrecognizedOf(photo.store)).toHaveLength(1);

    const h = harness({ message: textMessage("una gorra rara y 3 medias"), script: { intent: requestsOf(intent("R1", "add", "una gorra rara"), intent("R2", "add", "3 medias")),
      extraction: [unknown("R1", "gorra rara"), unknown("R2", "medias", 3)], resolutions: [{ request: "R1" as RequestRef, kind: "none" }, { request: "R2" as RequestRef, kind: "none" }] } });
    const applied = await succeeded(h.run());
    expect(unrecognizedOf(h.store).map(({ quantity, subject }) => [quantity, subject.kind === "unrecognized" && subject.source])).toEqual([[1, "text"], [3, "text"]]);
    expect(applied).toMatchObject({ outcomes: [{ kind: "not_identified" }, { kind: "not_identified" }] });
  });

  test("a message takes the place of the last asked product only after the seller wrote", async () => {
    const order = (sellerWroteAt: Date | undefined) => harness({ pendings: pendingSet(asked(800, 3), asked(810, 2)), ...(sellerWroteAt ? { sellerWroteAt } : {}),
      message: textMessage("gorra"), script: { intent: requestsOf(intent("R1", "add", "gorra")), extraction: [extracted("R1", "add", { target: { kind: "named", words: current("gorra") } })],
        resolutions: [chosen("R1", productCap)] } });
    const silent = order(undefined);
    await succeeded(silent.run());
    expect(unrecognizedOf(silent.store).map(({ id: pendingId }) => pendingId)).toEqual([id(800), id(810)]);

    const written = order(hourBefore);
    await succeeded(written.run());
    expect(quantityOf(written.store, cap.variantId)).toBe(1);
    expect(unrecognizedOf(written.store).map(({ id: pendingId }) => pendingId)).toEqual([id(800)]);
  });

  test("an unrecognized product does not hold back the ready notice", async () => {
    const h = harness({ target: poloTarget(), pendings: pendingSet(asked(800, 2)), message: textMessage("listo"),
      script: { intent: requestsOf(intent("R1", "ready", "listo")), extraction: [extracted("R1", "ready")] } });
    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "ready" }] });
  });

  const choiceOfPoloM: LiveResolution = { id: id(850) as PendingResolutionId, orderId: id(9) as OrderId, createdAt: hourBefore, undoneAt: null, kind: "added", repeatedAt: null,
    item: { productId: productPolo, variantId: poloM.variantId, productName: "Polo básico", variantAttributes: { Talla: "M" }, quantity: 1 as PositiveInteger } };

  test("a size of a product the seller added changes nothing and notifies", async () => {
    const h = harness({ target: poloTarget(), choices: [{ ...choiceOfPoloM }], message: textMessage("M") });
    const applied = await succeeded(h.run());
    expect(applied).toMatchObject({ outcomes: [{ kind: "variant_only" }], noticeDue: true });
    expect(h.calls).not.toContain("saveItemChanges");
  });

  test("a late answer read as a request does not count as the buyer's last request", async () => {
    const lastRequestAt = new Date(at.getTime() - 3 * 3_600_000);
    const h = harness({ target: poloTarget(), choices: [choiceOfPoloM], message: textMessage("M"), memory: { lastIncomingPhoto: null, lastRequestAt },
      script: { intent: requestsOf(intent("R1", "add", "M")), extraction: [extracted("R1", "add", { target: { kind: "named", words: current("M") } })], resolutions: [chosen("R1", productPolo)] } });
    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "variant_only" }] });
    expect(h.store.memory.lastRequestAt).toEqual(lastRequestAt);
  });

  test("a new product after a choice follows today's rules", async () => {
    const h = harness({ target: poloTarget(), choices: [choiceOfPoloM], message: textMessage("una gorra"),
      script: { intent: requestsOf(intent("R1", "add", "gorra")), extraction: [extracted("R1", "add", { target: { kind: "named", words: current("gorra") } })], resolutions: [chosen("R1", productCap)] } });
    await succeeded(h.run());
    expect(quantityOf(h.store, cap.variantId)).toBe(1);
  });
});

const paidPoloOrder = (over: Partial<OrderAggregate> = {}): OrderAggregate => ({ ...poloOrder(), payments: [{ id: id(80) as never, orderId: id(9) as OrderId, status: "confirmed", amount: money(35), method: "digital_wallet", deductStockIfPartial: false,
  data: { confirmedAt: at, confirmedBy: { kind: "seller", userId: sellerId }, evidence: { kind: "manual" } } }], itemsTotal: money(35), total: money(35), ...over });
const openPolo = (order: OrderAggregate): ChatOrderTarget => ({ kind: "open", order, productIds: new Map(order.items.map((item) => [item.variantId, productPolo])) });
const underDispatch = (overrides: Partial<ApplyChatMessageDependencies> = {}) => ({ findOrderClosing: async () => ok("dispatch" as const), ...overrides });
const addCap = extracted("R2", "add", { target: { kind: "named", words: current("una gorra") } });
const capChosen = chosen("R2", productCap);
const onlyItem = { kind: "context", basis: "only_item", ref: "I1" as ItemRef } as const;
const removePolo = extracted("R1", "remove", { target: onlyItem });
const removal: Script = { intent: requestsOf(intent("R1", "remove", "quita el polo")), extraction: [removePolo] };

describe("applyChatMessage: an order that only takes additions", () => {
  test("a paid order takes a new product and more units of a line", async () => {
    const more = extracted("R1", "change_quantity", { target: onlyItem, quantity: { value: 3, mode: "set", quote: current("3") } });
    const h = harness({ message: textMessage("mejor 3 y una gorra"), target: openPolo(paidPoloOrder()), overrides: underDispatch(),
      script: { intent: requestsOf(intent("R1", "change_quantity", "mejor 3"), intent("R2", "add", "una gorra")), extraction: [more, addCap], resolutions: [capChosen] } });
    expect(await succeeded(h.run())).toMatchObject({ kind: "applied", closing: "dispatch", additionsOnly: true, createdOrder: false });
    expect(quantityOf(h.store, poloL.variantId)).toBe(3);
    expect(quantityOf(h.store, cap.variantId)).toBe(1);
  });

  const refusals: readonly [string, Script, string][] = [
    ["a removal", removal, "quita el polo"],
    ["a lower quantity", { intent: requestsOf(intent("R1", "change_quantity", "quita uno")), extraction: [extracted("R1", "change_quantity", { target: onlyItem, quantity: { value: 1, mode: "decrease", quote: current("uno") } })] }, "quita uno"],
    ["a variant change", { intent: requestsOf(intent("R1", "change_variant", "en M")), extraction: [extracted("R1", "change_variant", { target: onlyItem, values: [{ attributeWords: null, valueWords: current("M") }] })] }, "en M"],
    ["a price", { intent: requestsOf(intent("R1", "mention_price", "a 30")), extraction: [extracted("R1", "mention_price", { target: { kind: "item", ref: "I1" as ItemRef, named: null }, price: { amount: 30, currency: "order", basis: "unit", quote: current("a 30") } })] }, "a 30"],
  ];
  test.each(refusals)("a paid order refuses %s as order_closed", async (_name, script, text) => {
    const h = harness({ message: textMessage(text), target: openPolo(paidPoloOrder()), overrides: underDispatch(), script });
    expect(await succeeded(h.run())).toMatchObject({ outcomes: [{ kind: "order_closed" }], noticeDue: true });
    expect(h.changeSaves).toHaveLength(0);
    expect([...h.store.orders.values()][0]!.items).toEqual(poloOrder().items);
  });

  test("adding a cap and removing the polo in one message adds the cap and reports the polo", async () => {
    const h = harness({ message: textMessage("quita el polo y agrégame una gorra"), target: openPolo(paidPoloOrder()), overrides: underDispatch(),
      script: { intent: requestsOf(intent("R1", "remove", "quita el polo"), intent("R2", "add", "una gorra")), extraction: [removePolo, addCap], resolutions: [capChosen] } });
    expect((await succeeded(h.run())) as object).toMatchObject({ outcomes: expect.arrayContaining([expect.objectContaining({ kind: "added" }), expect.objectContaining({ kind: "order_closed" })]) });
    expect(quantityOf(h.store, poloL.variantId)).toBe(1);
    expect(quantityOf(h.store, cap.variantId)).toBe(1);
  });

  test("applyChatMessage settles the stock only when the order was already committed", async () => {
    for (const [order, times] of [[paidPoloOrder(), 1], [poloOrder(), 0]] as const) {
      const publishStockEvent = vi.fn(async () => ok({ kind: "not_due" } as never));
      const h = harness({ message: textMessage("una gorra"), target: openPolo(order), overrides: underDispatch({ publishStockEvent }),
        script: { intent: requestsOf(intent("R2", "add", "una gorra")), extraction: [addCap], resolutions: [capChosen] } });
      await succeeded(h.run());
      expect(publishStockEvent).toHaveBeenCalledTimes(times);
    }
  });

  test("applyChatMessage fails as retryable when the closing rule cannot be read", async () => {
    const h = harness({ message: textMessage("una gorra"), overrides: { findOrderClosing: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) } });
    const result = await h.run();
    expect(result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(!result.success && isRetryableChatMessageError(result.error)).toBe(true);
  });

  test("past the limit the oldest held pending ends with a recorded limit outcome before any live one", async () => {
    const heldOrder = id(90) as OrderId;
    const held = Array.from({ length: maxChatPendings }, (_, index) => pointOf({ id: id(800 + index) as ChatPendingId, requestId: id(800 + index) as ChatPendingId,
      order: { orderId: heldOrder, attachedAt: hourBefore }, lastChangedAt: new Date(at.getTime() - (maxChatPendings - index) * 1000) }));
    const h = harness({ message: textMessage("dame el polo"), pendings: pendingSet(...held),
      overrides: underDispatch({ findDocumentClosedOrderIds: async () => ok(new Set([heldOrder])) }),
      script: { intent: requestsOf(intent("R1", "add", "el polo")), extraction: [extracted("R1", "add", { target: { kind: "named", words: current("el polo") } })], resolutions: [chosen("R1", productPolo)] } });
    await succeeded(h.run());
    const outcomes = [...h.store.outcomes.values()].flat();
    expect(outcomes).toContainEqual({ kind: "pending_ended", pendingId: held[0]!.id, reason: "limit" });
    expect(h.store.pendings.pendings).toHaveLength(maxChatPendings);
    expect(h.store.pendings.pendings.map((pending) => pending.id)).not.toContain(held[0]!.id);
  });
});

test("a remembered «listo» stays while only held pendings remain", async () => {
  const heldOrder = id(90) as OrderId;
  const held = pointOf({ order: { orderId: heldOrder, attachedAt: hourBefore }, doubt: null });
  const h = harness({ message: textMessage("hola, buenas tardes"), pendings: { pendings: [held], readyRemembered: true },
    overrides: { findOrderClosing: async () => ok("dispatch" as const), findDocumentClosedOrderIds: async () => ok(new Set([heldOrder])) } });
  await succeeded(h.run());
  expect(h.store.pendings).toMatchObject({ readyRemembered: true, pendings: [{ id: held.id }] });
});

describe("applyChatMessage: a request for a factura", () => {
  const issuing = { findAutomaticIssueSince: async () => ok(new Date(0)) };
  const readsAs = (invoiceRequested: "yes" | "no"): Script => ({ intent: { kind: "no_intent", reason: "other", language: "es", addresses: [], invoiceRequested } });
  const long = `con factura ${"a".repeat(2001)}`;
  const search = emptyPhotoSearch("between");

  test("the orders are locked before the number is taken, and only when a factura is asked", async () => {
    const add: Script = { intent: { ...requestsOf(intent("R1", "add", "un polo")), invoiceRequested: "yes" }, extraction: [addPolo("un polo")], resolutions: [poloInM()] };
    const asked = harness({ message: textMessage("un polo M con factura"), script: add, overrides: issuing });
    await succeeded(asked.run());
    const plain = harness({ message: textMessage("un polo M"), script: { ...add, intent: { ...add.intent!, invoiceRequested: "no" } }, overrides: issuing });
    await succeeded(plain.run());

    expect(asked.calls.indexOf("lockInvoiceRequestOrders")).toBeGreaterThan(asked.calls.indexOf("lockContact"));
    expect(asked.calls.indexOf("lockInvoiceRequestOrders")).toBeLessThan(asked.calls.indexOf("findChatOrderTargetForUpdate"));
    expect(asked.calls.indexOf("lockInvoiceRequestOrders")).toBeLessThan(asked.calls.indexOf("allocateNumber"));
    expect(plain.calls).not.toContain("lockInvoiceRequestOrders");
    expect(plain.calls).not.toContain("saveInvoiceRequest");
  });

  test.each([
    ["the caption of a photo between two products", photoMessage({ caption: "quiero este, con factura" }), { kind: "between", productIds: [productPolo, productCap], search }],
    ["the caption of a screenshot of several products", photoMessage({ caption: "estos, con factura" }), { kind: "not_found", reason: "several_products", reading: null }],
    ["the caption of a photo of no product of the shop", photoMessage({ caption: "este con factura" }), { kind: "not_found", reason: "low_confidence" }],
    ["a text too long to read", textMessage(long), undefined],
    ["a caption too long to read", photoMessage({ caption: long }), undefined],
  ] as const)("a factura asked in a text the intent never reads is kept: %s", async (_name, message, identification) => {
    const h = harness({ message, identification: identification as ImageIdentification | undefined, overrides: issuing });

    await succeeded(h.run());

    expect(h.calls).toContain("saveInvoiceRequest");
    expect(h.stageLog).toEqual([]);
  });

  test("with automatic issue off the words of an unread text are not looked at", async () => {
    const looked = vi.fn(() => true);
    const h = harness({ message: textMessage(long), overrides: { mentionsInvoice: looked } });

    await succeeded(h.run());

    expect(looked).not.toHaveBeenCalled();
    expect(h.calls).not.toContain("saveInvoiceRequest");
  });

  test("a no of the intent rules over the words", async () => {
    const h = harness({ message: textMessage("sin factura, gracias"), script: readsAs("no"), overrides: issuing });

    await succeeded(h.run());

    expect(h.calls).not.toContain("saveInvoiceRequest");
  });
});
