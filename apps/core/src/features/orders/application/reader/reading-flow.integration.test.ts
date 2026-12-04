import { randomUUID } from "node:crypto";
import { afterEach, expect, test } from "vitest";
import { Prisma } from "@prisma/client";
import { err, ok } from "@shared/functional";
import { prisma, systemPrisma, withTenantIsolation, withinTransaction } from "@core/src/shared/infrastructure/persistance";
import type { ChatSourceMessage } from "@core/src/features/orders/application/chat-source-message";
import { applyChatMessage, type ApplyChatMessageDependencies } from "@core/src/features/orders/application/apply-chat-message";
import { allocateOrderNumber, findChatOrderTarget, findChatOrderTargetForUpdate, findChatOrdersOpenedSince, recordProcessedMessage, savePendingOrder } from "@core/src/features/orders/infrastructure/order-repository";
import { findOutcome, recordOutcome } from "@core/src/features/orders/infrastructure/chat-message-outcome-repository";
import { findChatMemory, findChatPendings, findChatPendingsForUpdate, saveChatPendings } from "@core/src/features/orders/infrastructure/chat-pending-repository";
import { findUnverdictedChanges, saveMessageChanges } from "@core/src/features/orders/infrastructure/message-change-repository";
import { findLinkNoticeArming } from "@core/src/features/orders/infrastructure/order-review-repository";
import { withAbort } from "@core/src/features/orders/infrastructure/reader/runtime/reading-deadline";
import { buildMessageTrace } from "@core/src/features/orders/application/reader/build-message-trace";
import type { ReaderStages, StageError } from "@core/src/features/orders/application/reader/stages";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderItemChangeId } from "@core/src/features/orders/domain/message-changes";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { CompanyId, ContactId, OrderId, OrderItemId, PositiveInteger, UserId } from "@core/src/features/orders/domain/order";
import type { MessageTrace } from "@core/src/features/orders/domain/reader/trace";
import type { ExtractedRequest, IntentReading, ProductResolution, ReadingInput, RequestKind, RequestRef, TargetReference } from "@core/src/features/orders/domain/reader/readings";
import { createReadingContextLoader, saveChatItemChanges } from "@core/src/features/orders/composition";
import { ensureCustomerForContact, lockContact } from "@core/src/features/contacts/infrastructure/contact-repository";
import type { CustomerId } from "@core/src/features/contacts/domain/contact";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import { findProductIdsOfVariants, findVariantPricing } from "@core/src/features/products";
import { products } from "@core/src/features/products/composition";
import type { ImageIdentification } from "@core/src/features/products/application/identify-products-in-image";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import { seedProduct } from "@core/src/features/products/infrastructure/product-seed";

/**
 * The chat message reader end to end: the use case with the real adapters over PostgreSQL, and only the three model stages scripted. Each test says what the
 * buyer wrote, what the stages read, and what the order, the pendings, the outcomes and the stored trace then hold.
 */

type Fixture = Awaited<ReturnType<typeof fixture>>;

let simulated: Date | null = null;
const clockNow = () => simulated ?? new Date();
const setNow = (iso: string) => { simulated = new Date(iso); };
const traces = new Map<string, Readonly<{ trace: MessageTrace; masks: readonly { messageId: string; text: string; expiresAt: Date }[] }>>();
afterEach(() => { simulated = null; traces.clear(); });

async function fixture() {
  const companyId = randomUUID();
  const sellerId = randomUUID();
  const contactId = randomUUID();
  const chatId = randomUUID();
  await withTenantIsolation(companyId, async () => {
    await prisma.company.create({ data: { id: companyId, name: "Reader flow", country: "PE" } });
    await systemPrisma.user.create({ data: { id: sellerId, name: "Seller", email: `${sellerId}@example.test`, companyId } });
    await prisma.contact.create({ data: { id: contactId, whatsappAccountId: "111@lid", whatsappLid: "222@lid" } });
    await prisma.chat.create({ data: { id: chatId, contactId } });
  });
  const polo = await withTenantIsolation(companyId, () => seedProduct({ name: "Polo básico", variants: ["M", "L"].flatMap((Talla) => ["Negro", "Blanco"].map((Color) => ({ attributes: { Talla, Color }, salePrice: 40 }))) }));
  const polera = await withTenantIsolation(companyId, () => seedProduct({ name: "Polera deportiva", variants: ["M", "L"].map((Talla) => ({ attributes: { Talla }, salePrice: 30 })) }));
  const gorra = await withTenantIsolation(companyId, () => seedProduct({ name: "Gorra", variants: [{ salePrice: 25 }] }));
  return { companyId, sellerId, contactId, chatId, polo, polera, gorra, async cleanup() {
    await withTenantIsolation(companyId, async () => {
      for (const table of ["messageMaskedText", "chatPendings", "chatMessageOutcome", "orderItemChange", "orderMessage", "payment", "orderItem", "order", "chatMessage", "chat", "contact", "customer", "productStock", "productVariant", "productOption", "product", "image"] as const) {
        const model = (prisma as unknown as Record<string, { deleteMany?: () => Promise<unknown> } | undefined>)[table];
        if (model?.deleteMany) await model.deleteMany();
      }
      await systemPrisma.user.deleteMany({ where: { companyId } });
      await prisma.company.delete({ where: { id: companyId } });
    });
  } };
}
const poloVariant = (f: Fixture, talla: string, color: string) => f.polo.variantIds[["M/Negro", "M/Blanco", "L/Negro", "L/Blanco"].indexOf(`${talla}/${color}`)]!;

const inTenant = <T,>(f: Fixture, work: () => Promise<T>) => withTenantIsolation(f.companyId, async () => await work());

type Sent = Readonly<{ text: string | null; caption?: string | null; direction?: "incoming" | "outgoing"; at?: Date; photo?: boolean }>;
/** Stores a chat message; an outgoing one is the seller's own. */
async function store(f: Fixture, sent: Sent) {
  const messageId = randomUUID() as ChatMessageId;
  const imageId = sent.photo ? randomUUID() : null;
  const at = sent.at ?? clockNow();
  await inTenant(f, async () => {
    if (imageId) await prisma.image.create({ data: { id: imageId, storageKey: `images/${imageId}` } });
    await prisma.chatMessage.create({ data: { id: messageId, chatId: f.chatId, externalId: `ext-${messageId}`, whatsappMessageId: `wa-${messageId}`, direction: sent.direction ?? "incoming",
      source: sent.direction === "outgoing" ? "seller" : "contact", type: imageId ? "image" : "text", imageId, text: sent.text, caption: sent.caption ?? null, uploadedByUserId: f.sellerId, sentAt: at, receivedAt: at } });
  });
  return messageId;
}

// ---- The scripted stages ----

type Script = Readonly<{ intent: IntentReading; extraction?: readonly ExtractedRequest[]; resolutions?: readonly ProductResolution[] }>;
/** The reader decides from the text of the message the stages receive. `confirm` is the confirming extraction, when the stage has one. */
type Reader = Readonly<{ primary: (text: string, input: ReadingInput) => Script; confirm?: (text: string, input: ReadingInput) => Script | StageError }>;
const fixed = (script: Script): Reader["primary"] => () => script;

const quote = (text: string) => ({ source: "current" as const, text });
const intents = (...entries: readonly (readonly [string, RequestKind, string])[]): IntentReading =>
  ({ kind: "requests", requests: entries.map(([id, kind, text]) => ({ id: id as RequestRef, kind, quote: quote(text) })), language: "es", addresses: [] });
const noIntent = (reason: "greeting" | "thanks" | "question" | "payment_report" | "other" = "other"): IntentReading => ({ kind: "no_intent", reason, language: "es", addresses: [] });
const unsure: IntentReading = { kind: "unsure", language: "es", addresses: [] };
const named = (words: string): TargetReference => ({ kind: "named", words: quote(words) });
const item = (ref: string, words: string | null = null): TargetReference => ({ kind: "item", ref: ref as never, named: words === null ? null : quote(words) });
const pending = (ref: string, words: string | null = null): TargetReference => ({ kind: "pending", ref: ref as never, named: words === null ? null : quote(words) });
const onlyItem: TargetReference = { kind: "context", basis: "only_item", ref: "I1" as never };
const photoSame: TargetReference = { kind: "photo_same_message" };
const photoJustSent: TargetReference = { kind: "photo_just_sent" };
const none: TargetReference = { kind: "none" };
const amount = (value: number, mode: "add" | "set" | "decrease", text: string) => ({ value, mode, quote: quote(text) });
const words = (...texts: string[]) => texts.map((text) => ({ attributeWords: null, valueWords: quote(text) }));
const price = (value: number, text: string) => ({ amount: value, currency: "order" as const, basis: "unit" as const, quote: quote(text) });
const extracted = (id: string, kind: RequestKind, over: Partial<ExtractedRequest>): ExtractedRequest =>
  ({ request: id as RequestRef, kind, target: none, values: [], quantity: null, price: null, changeVerb: null, ...over });
const chosen = (id: string, productId: string, values: readonly (readonly [string, string, string])[] = [], unmatched: readonly string[] = []): ProductResolution =>
  ({ request: id as RequestRef, kind: "chosen", productId: productId as ProductId, values: values.map(([attribute, value, text]) => ({ attribute, value, quote: quote(text) })),
    ...(unmatched.length ? { unmatched: unmatched.map(quote) } : {}) });
const between = (id: string, ...productIds: string[]): ProductResolution => ({ request: id as RequestRef, kind: "between", productIds: productIds as ProductId[] });
const unresolved = (id: string): ProductResolution => ({ request: id as RequestRef, kind: "none" });

const stageCall = (stage: "intent" | "extraction" | "resolution", reading: "primary" | "confirming", costUsd: number | null = null) =>
  ({ stage, reading, provider: "fake" as const, model: "fake", promptVersion: "v1", usage: null, costUsd, durationMs: 1, attempts: 1 as const });
const failure = (code: StageError["code"], stage: StageError["stage"]): StageError => ({ code, stage, call: null, message: code });
/** A confirming stage that fails: the chain gives no second opinion. */
const unconfirmed = () => failure("AI_PROVIDER_UNAVAILABLE", "extraction");
const alone = (script: Script): Reader => ({ primary: fixed(script), confirm: unconfirmed });
const isFailure = (value: Script | StageError): value is StageError => "code" in value;

type Seen = { inputs: ReadingInput[]; calls: string[] };
type StageFaults = Partial<Record<"intent" | "extraction" | "resolution", StageError>>;
function stagesFor(reader: Reader, seen: Seen, faults: StageFaults = {}): ReaderStages {
  return {
    readIntent: async (input, reading) => {
      seen.inputs.push(input);
      seen.calls.push(`intent:${reading}`);
      if (faults.intent) return err(faults.intent);
      return ok({ value: reader.primary(input.current.text, input).intent, call: stageCall("intent", reading, 0.001) });
    },
    extractRequests: async (input, asked, reading) => {
      const wanted = new Set(asked.map(({ id }) => id));
      const only = (value: readonly ExtractedRequest[]) => value.filter(({ request }) => wanted.has(request));
      seen.calls.push(`extraction:${reading}`);
      if (reading === "confirming" && reader.confirm) {
        const confirmed = reader.confirm(input.current.text, input);
        if (isFailure(confirmed)) return err(confirmed);
        return ok({ value: only(confirmed.extraction ?? []), call: stageCall("extraction", reading) });
      }
      if (faults.extraction) return err(faults.extraction);
      return ok({ value: only(reader.primary(input.current.text, input).extraction ?? []), call: stageCall("extraction", reading) });
    },
    chooseProducts: async (mentions, _candidates, reading) => {
      seen.calls.push(`resolution:${reading}`);
      if (faults.resolution) return err(faults.resolution);
      const script = reading === "confirming" && reader.confirm ? reader.confirm("", null as never) : null;
      const source = script && !isFailure(script) && script.resolutions ? script.resolutions : reader.primary(mentions[0]?.words.text ?? "", null as never).resolutions ?? [];
      const asked = new Set(mentions.map(({ request }) => request));
      return ok({ value: source.filter(({ request }) => asked.has(request)), call: stageCall("resolution", reading) });
    },
    confirms: { intent: false, extraction: reader.confirm !== undefined, resolution: false },
  };
}

type Run = Readonly<{ messageId: ChatMessageId; result: Awaited<ReturnType<typeof applyChatMessage>>; seen: Seen }>;
type Over = Partial<ApplyChatMessageDependencies> & Readonly<{ faults?: StageFaults; found?: Readonly<Record<string, readonly string[]>> }>;

/** The search finds, for a mention, the products listed under the words it contains. */
const searching = (found: Readonly<Record<string, readonly string[]>>) => async (mentions: readonly string[]) => ok({
  mentions: mentions.map((mention) => {
    const productIds = Object.entries(found).filter(([name]) => mention.toLowerCase().includes(name)).flatMap(([, ids]) => ids) as ProductId[];
    return { productIds, unavailableProductIds: [] as ProductId[], matchCount: productIds.length, wordsSearched: 1 };
  }),
  durationMs: 0, timedOut: false });

function dependencies(f: Fixture, reader: Reader, seen: Seen, over: Over): ApplyChatMessageDependencies {
  const companyId = f.companyId as CompanyId;
  const { faults, found, ...rest } = over;
  return {
    findOutcome,
    findSourceMessage: async (id) => {
      const row = await prisma.chatMessage.findFirst({ where: { id }, include: { chat: true } });
      return ok(row && { id: row.id as ChatMessageId, companyId, chatId: row.chatId as ChatId, contactId: row.chat.contactId as ContactId, direction: row.direction,
        uploadedByUserId: row.uploadedByUserId as UserId, imageId: row.imageId as ImageId | null, text: row.text, caption: row.caption, sentAt: row.sentAt, receivedAt: row.receivedAt } satisfies ChatSourceMessage);
    },
    findChatOrderTarget: (chatId) => findChatOrderTarget(chatId, findProductIdsOfVariants),
    findVariantPricing,
    findChatOrdersOpenedSince,
    findChatPendings,
    findChatPendingsForUpdate,
    findChatMemory,
    saveChatPendings,
    readImage: async (imageId) => ok({ bytes: new TextEncoder().encode(imageId), contentType: "image/jpeg" }),
    identifyProductsInImage: async () => ok({ kind: "not_product" } satisfies ImageIdentification),
    loadReadingContext: createReadingContextLoader(clockNow),
    findMentionCandidates: found ? searching(found) : (mentions) => products.findMentionCandidates(mentions),
    findProductsForReading: (productIds) => products.findProductsForReading(productIds),
    catalogSearchReadiness: async () => ok("no_searchable_photos"),
    stages: stagesFor(reader, seen, faults),
    readChatMessage: null,
    createDeadline: (_budget, _meta, jobSignal) => jobSignal,
    withAbort,
    transaction: (_company, work) => withinTransaction(work),
    lockContact,
    ensureCustomerForContact: async (contactId) => { const ensured = await ensureCustomerForContact(contactId); return ensured.success ? ok({ customerId: ensured.data.customerId as CustomerId }) : ensured; },
    findChatOrderTargetForUpdate: (chatId) => findChatOrderTargetForUpdate(chatId, findProductIdsOfVariants),
    allocateNumber: () => allocateOrderNumber(companyId),
    saveNewOrder: savePendingOrder,
    saveItemChanges: saveChatItemChanges,
    recordOrderMessage: recordProcessedMessage,
    findUnverdictedChanges,
    findLinkNoticeArming,
    saveMessageChanges,
    newChangeId: () => randomUUID() as OrderItemChangeId,
    recordOutcome,
    newOrderId: () => randomUUID() as OrderId,
    newItemId: () => randomUUID() as OrderItemId,
    newPendingId: () => randomUUID() as ChatPendingId,
    clock: () => clockNow(),
    buildMessageTrace,
    saveMessageTrace: async (trace, masks) => { traces.set(trace.messageId, { trace, masks }); return ok(null); },
    shadowReader: null,
    limits: { maxItemQuantity: 99 as PositiveInteger, pendingTtlMs: 7 * 86_400_000, maxReaderProducts: 24, maxReaderItems: 40, maxReaderTextChars: 2000,
      readingBudgetMs: 60_000, candidatesPerMention: 5, traceRetentionDays: 90, shadowWaitMs: 0 },
    ...rest,
  };
}

const NO_FIND: Readonly<Record<string, readonly string[]>> = {};
const run = async (f: Fixture, messageId: ChatMessageId, reader: Reader | Reader["primary"], over: Over = {}): Promise<Run> => {
  const seen: Seen = { inputs: [], calls: [] };
  const resolved: Reader = typeof reader === "function" ? { primary: reader } : reader;
  const result = await withTenantIsolation(f.companyId, () => applyChatMessage({ companyId: f.companyId as CompanyId, messageId }, dependencies(f, resolved, seen, { found: NO_FIND, ...over }), new AbortController().signal));
  return { messageId, result, seen };
};

/** The buyer writes `text`; the stages read what `reader` says. Throws when the use case fails. */
async function say(f: Fixture, text: string, reader: Reader | Reader["primary"], over: Over = {}) {
  const done = await run(f, await store(f, { text }), reader, over);
  if (!done.result.success) throw new Error(`${done.result.error.code}: ${done.result.error.message}`);
  return { ...done, applied: done.result.data };
}
type Said = Awaited<ReturnType<typeof say>>;

/** The buyer sends a photo identified as `productId` (QR label when `variantId` is given, visual otherwise) with an optional caption. */
async function photo(f: Fixture, shown: Readonly<{ productId: string; variantId?: string }> | "not_product", reader: Reader | Reader["primary"], caption: string | null = null, over: Over = {}) {
  const messageId = await store(f, { text: null, caption, photo: true });
  const identified: ImageIdentification = shown === "not_product" ? { kind: "not_product" }
    : shown.variantId ? { kind: "found", method: "qr", items: [{ variantId: shown.variantId, productId: shown.productId, qrCode: shown.variantId } as never], unknownCodes: [] }
    : { kind: "found", method: "visual", productId: shown.productId as ProductId, confidence: 0.95 as never, candidates: 1, topDistance: 0 } as never;
  const done = await run(f, messageId, reader, { identifyProductsInImage: async () => ok(identified), ...over });
  if (!done.result.success) throw new Error(`${done.result.error.code}: ${done.result.error.message}`);
  return { ...done, applied: done.result.data };
}

const mentioning = (f: Fixture) => ({ polo: [f.polo.productId], polera: [f.polera.productId], gorra: [f.gorra.productId] });
const kinds = (done: Said) => done.applied.kind === "applied" ? done.applied.outcomes.map(({ kind }) => kind) : [done.applied.kind];
const outcomesOf = (done: Said) => done.applied.kind === "applied" ? done.applied.outcomes : [];
const noticeDue = (done: Said) => done.applied.kind === "applied" && done.applied.noticeDue;
const orderOf = async (f: Fixture) => (await inTenant(f, () => prisma.order.findMany({ where: { chatId: f.chatId }, include: { items: true }, orderBy: { number: "asc" } })));
const linesOf = async (f: Fixture) => Object.fromEntries((await orderOf(f)).flatMap((order) => order.items.map((line) => [line.variantId, Number(line.quantity)] as const)));
const changesOf = (f: Fixture) => inTenant(f, () => prisma.orderItemChange.findMany({ orderBy: { seq: "asc" } }));
const pendingsOf = async (f: Fixture) => {
  const row = await inTenant(f, () => prisma.chatPendings.findUnique({ where: { companyId_chatId: { companyId: f.companyId, chatId: f.chatId } } }));
  return (row ? row.pendings : []) as { id: string; known: Record<string, string>; quantity: number; subject: { kind: string; productId?: string; candidates?: string[] }; doubt: { reason: { kind: string } } | null }[];
};
const traceOf = (done: Said) => traces.get(done.messageId)!.trace;
const decisionsOf = (done: Said) => traceOf(done).decisions.map(({ action, decision }) => [action.kind, decision]);
const doubtsOf = async (f: Fixture) => (await changesOf(f)).map((change) => [change.kind, change.decision, change.decision === "doubtful" ? (change.doubt as { kind: string }).kind : null]);
const hide = (f: Fixture, productId: string) => inTenant(f, () => prisma.product.update({ where: { id: productId }, data: { hidden: true } }));
const closeOrder = (f: Fixture, orderId: string) => inTenant(f, () => prisma.payment.create({ data: { id: randomUUID(), orderId, status: "confirmed", amount: new Prisma.Decimal("10"), currency: "PEN", method: "digital_wallet",
  data: { confirmedAt: clockNow().toISOString(), confirmedBy: { kind: "legacy" }, evidence: { kind: "manual" } } } }));

/** An order with one cap and one polo (M, Negro), as the buyer asked in two earlier messages. */
async function orderWithCapAndPolo(f: Fixture) {
  await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
  await say(f, "y un polo talla M negro", fixed({ intent: intents(["R1", "add", "y un polo talla M negro"]), extraction: [extracted("R1", "add", { target: named("polo"), values: words("M", "negro") })],
    resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"], ["Color", "Negro", "negro"]])] }), { found: mentioning(f) });
}

// ---- Adds by name ----

test("a named add of a one-variant product adds the stated quantity as a sure change and records the whole decision in the trace", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero 2 gorras", fixed({ intent: intents(["R1", "add", "quiero 2 gorras"]),
      extraction: [extracted("R1", "add", { target: named("gorras"), quantity: amount(2, "set", "2") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(noticeDue(done)).toBe(false);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 2 });
    expect(await doubtsOf(f)).toEqual([["added", "applied", null]]);
    expect(done.seen.calls).toEqual(["intent:primary", "extraction:primary", "resolution:primary"]);
    const trace = traceOf(done);
    expect(trace.decisions).toEqual([{ action: { kind: "add", request: "R1", item: null, pending: null, productId: f.gorra.productId, variantId: f.gorra.variantIds[0] },
      signals: { quotesComplete: true, targetNamed: "named", variantChangeVerb: "not_applicable", candidates: "single" }, risk: "low", agreement: "not_run", decision: "applied" }]);
    expect(trace.stages.map(({ call }) => [call.stage, call.reading])).toEqual([["intent", "primary"], ["extraction", "primary"], ["resolution", "primary"]]);
    expect(trace.quotes).toEqual([{ id: 0, text: "quiero 2 gorras" }]);
    expect(trace.costUsd).toBeCloseTo(0.001);
  } finally { await f.cleanup(); }
});

test("the values the resolution maps pick the variant of a named add", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "un polo talla M negro", fixed({ intent: intents(["R1", "add", "un polo talla M negro"]),
      extraction: [extracted("R1", "add", { target: named("polo"), values: words("M", "negro") })], resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"], ["Color", "Negro", "negro"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
  } finally { await f.cleanup(); }
});

test("a named add that leaves a value open keeps a pending, adds nothing and does not ask the seller yet", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "un polo talla M", fixed({ intent: intents(["R1", "add", "un polo talla M"]),
      extraction: [extracted("R1", "add", { target: named("polo"), values: words("M"), quantity: amount(3, "set", "un") })], resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["pending_created", "variant_missing"]);
    expect(await orderOf(f)).toHaveLength(0);
    const [only] = await pendingsOf(f);
    expect(only).toMatchObject({ known: { Talla: "M" }, quantity: 3, subject: { kind: "variant", productId: f.polo.productId } });
    expect(decisionsOf(done)).toEqual([["draft_pending", "pending"]]);
  } finally { await f.cleanup(); }
});

test("a value the product does not sell never becomes a line: it is reported as not available", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "un polo talla XXL", fixed({ intent: intents(["R1", "add", "un polo talla XXL"]),
      extraction: [extracted("R1", "add", { target: named("polo"), values: words("XXL") })], resolutions: [chosen("R1", f.polo.productId, [], ["XXL"])] }), { found: mentioning(f) });
    expect(kinds(done)).toContain("variant_not_available");
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("two values of one attribute in one add are never resolved: the buyer must say which gets each unit", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "un polo talla M o L", fixed({ intent: intents(["R1", "add", "un polo talla M o L"]),
      extraction: [extracted("R1", "add", { target: named("polo"), values: words("M", "L") })], resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"], ["Talla", "L", "L"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["variant_only"]);
    expect(noticeDue(done)).toBe(true);
    expect(await orderOf(f)).toHaveLength(0);
    expect(await pendingsOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a name no catalog product answers to reports the product as not identified and changes nothing", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero un sombrero", fixed({ intent: intents(["R1", "add", "quiero un sombrero"]),
      extraction: [extracted("R1", "add", { target: named("sombrero") })], resolutions: [unresolved("R1")] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "not_identified", source: "text" }]);
    expect(noticeDue(done)).toBe(true);
    expect(await orderOf(f)).toHaveLength(0);
    expect(decisionsOf(done)).toEqual([["report", "urgent"]]);
  } finally { await f.cleanup(); }
});

test("words that fit two products leave a doubtful pending between them and ask which one", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "una polera talla M", fixed({ intent: intents(["R1", "add", "una polera talla M"]),
      extraction: [extracted("R1", "add", { target: named("polera"), values: words("M"), price: price(28, "28") })], resolutions: [between("R1", f.polo.productId, f.polera.productId)] }), { found: { polera: [f.polo.productId, f.polera.productId] } });
    expect(kinds(done)).toContain("pending_created");
    const [only] = await pendingsOf(f);
    expect(only!.subject.kind).toBe("product");
    expect([...only!.subject.candidates!].sort()).toEqual([f.polo.productId, f.polera.productId].sort());
    expect(await orderOf(f)).toHaveLength(0);
    expect(traceOf(done).decisions[0]).toMatchObject({ signals: { candidates: "several", targetNamed: "named" }, decision: "pending" });
  } finally { await f.cleanup(); }
});

test("a quantity that is not a whole number is invalid and the seller is told", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero 2.5 gorras", fixed({ intent: intents(["R1", "add", "quiero 2.5 gorras"]),
      extraction: [extracted("R1", "add", { target: named("gorras"), quantity: amount(2.5, "set", "2.5") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "invalid_action", reason: "quantity_not_whole" }]);
    expect(noticeDue(done)).toBe(true);
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("an add of a hidden product reports it not available and adds nothing", async () => {
  const f = await fixture();
  try {
    await hide(f, f.gorra.productId);
    const done = await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]),
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "product_not_available", productId: f.gorra.productId, reason: "hidden" }]);
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("an add that states a price keeps the mentioned price on the line as a note", async () => {
  const f = await fixture();
  try {
    await say(f, "quiero una gorra a 20", fixed({ intent: intents(["R1", "add", "quiero una gorra a 20"]),
      extraction: [extracted("R1", "add", { target: named("gorra"), price: price(20, "20") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const [order] = await orderOf(f);
    expect(order!.items).toHaveLength(1);
    expect(Number(order!.items[0]!.unitPrice)).toBe(25);
    expect(Number(order!.items[0]!.mentionedPriceAmount)).toBe(20);
    expect(order!.items[0]!.mentionedPriceUnits).toBe(1);
  } finally { await f.cleanup(); }
});

test("a price said with an add folds into it: one line with the price, and no request is lost", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "una gorra a 20", fixed({ intent: intents(["R1", "add", "una gorra"], ["R2", "mention_price", "a 20"]),
      extraction: [extracted("R1", "add", { target: named("gorra") }), extracted("R2", "mention_price", { target: named("gorra"), price: price(20, "20") })],
      resolutions: [chosen("R1", f.gorra.productId), chosen("R2", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(traceOf(done).decisions).toHaveLength(1);
    const [order] = await orderOf(f);
    expect(Number(order!.items[0]!.mentionedPriceAmount)).toBe(20);
  } finally { await f.cleanup(); }
});

test("the same request extracted twice for one intent pair adds once", async () => {
  const f = await fixture();
  try {
    const request = (id: string) => extracted(id, "add", { target: named("gorras"), quantity: amount(2, "set", "2") });
    const done = await say(f, "quiero 2 gorras", fixed({ intent: intents(["R1", "add", "quiero 2 gorras"], ["R2", "add", "2 gorras"]),
      extraction: [request("R1"), request("R2")], resolutions: [chosen("R1", f.gorra.productId), chosen("R2", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 2 });
  } finally { await f.cleanup(); }
});

test("an add on a line the order already has is doubtful alone, sure when the confirming reading agrees and doubtful again when it disagrees", async () => {
  const f = await fixture();
  try {
    const again = (quantity: number): Script => ({ intent: intents(["R1", "add", "otra gorra"]), extraction: [extracted("R1", "add", { target: named("gorra"), quantity: amount(quantity, "set", "otra") })],
      resolutions: [chosen("R1", f.gorra.productId)] });
    await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });

    const noStage = await say(f, "otra gorra", fixed(again(1)), { found: mentioning(f) });
    expect(traceOf(noStage).decisions[0]).toMatchObject({ risk: "high", agreement: "agree", decision: "applied" });
    expect(noStage.seen.calls).not.toContain("extraction:confirming");

    const lonely = await say(f, "otra gorra", alone(again(1)), { found: mentioning(f) });
    expect(decisionsOf(lonely)).toEqual([["add", "doubtful"]]);
    expect(traceOf(lonely).decisions[0]).toMatchObject({ risk: "high", agreement: "not_run" });

    const agreeing = await say(f, "otra gorra", { primary: fixed(again(1)), confirm: () => again(1) }, { found: mentioning(f) });
    expect(agreeing.seen.calls).toContain("extraction:confirming");
    expect(traceOf(agreeing).decisions[0]).toMatchObject({ risk: "high", agreement: "agree", decision: "applied" });

    const disagreeing = await say(f, "otra gorra", { primary: fixed(again(1)), confirm: () => again(4) }, { found: mentioning(f) });
    expect(traceOf(disagreeing).decisions[0]).toMatchObject({ risk: "high", agreement: "disagree", decision: "doubtful" });

    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 5 });
    expect((await doubtsOf(f)).map(([, decision, doubt]) => [decision, doubt])).toEqual([["applied", null], ["applied", null], ["doubtful", "added_by_reference"], ["applied", null], ["doubtful", "added_by_reference"]]);
  } finally { await f.cleanup(); }
});

test("a failed confirming reading never fails the message: the high-risk add stays doubtful and the failure is in the trace", async () => {
  const f = await fixture();
  try {
    const again: Script = { intent: intents(["R1", "add", "otra gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] };
    await say(f, "quiero una gorra", fixed({ ...again, intent: intents(["R1", "add", "quiero una gorra"]) }), { found: mentioning(f) });
    const done = await say(f, "otra gorra", alone(again), { found: mentioning(f) });
    expect(traceOf(done).decisions[0]).toMatchObject({ agreement: "not_run", decision: "doubtful" });
    expect(traceOf(done).stages.filter(({ errorCode }) => errorCode !== null)).toEqual([]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 2 });
  } finally { await f.cleanup(); }
});

test("more requests than the limit apply the first ten and report too many actions for the rest", async () => {
  const f = await fixture();
  try {
    const numbers = ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once"];
    const text = `${numbers.join(" ")} gorras`;
    const done = await say(f, text, fixed({ intent: intents(...numbers.map((number, index) => [`R${index + 1}`, "add", number] as const)),
      extraction: numbers.map((number, index) => extracted(`R${index + 1}`, "add", { target: named("gorras"), quantity: amount(1, "set", number) })),
      resolutions: numbers.map((_, index) => chosen(`R${index + 1}`, f.gorra.productId)) }), { found: mentioning(f) });
    expect(kinds(done).filter((kind) => kind === "added")).toHaveLength(10);
    expect(outcomesOf(done)).toContainEqual({ kind: "invalid_action", orderId: null, reason: "too_many_actions" });
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 10 });
    expect(noticeDue(done)).toBe(true);
  } finally { await f.cleanup(); }
});

// ---- Changes to the lines of the order ----

test("a removal by name takes the line out with a doubt, and is sure only when the confirming reading agrees", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const removing: Script = { intent: intents(["R1", "remove", "quita la gorra"]), extraction: [extracted("R1", "remove", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] };
    const lonely = await say(f, "quita la gorra", { primary: fixed(removing), confirm: unconfirmed }, { found: mentioning(f) });
    expect(kinds(lonely)).toEqual(["removed"]);
    expect(outcomesOf(lonely)).toMatchObject([{ kind: "removed", variantId: f.gorra.variantIds[0], namedItem: true }]);
    expect(traceOf(lonely).decisions[0]).toMatchObject({ risk: "high", agreement: "not_run", decision: "doubtful", signals: { targetNamed: "named" } });
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect((await doubtsOf(f)).at(-1)).toEqual(["removed", "doubtful", "removed"]);

    await say(f, "una gorra", fixed({ intent: intents(["R1", "add", "una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const agreed = await say(f, "quita la gorra", { primary: fixed(removing), confirm: () => removing }, { found: mentioning(f) });
    expect(traceOf(agreed).decisions[0]).toMatchObject({ agreement: "agree", decision: "applied" });
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
  } finally { await f.cleanup(); }
});

test("removing an item with no order, or from an order a payment closed, is urgent and changes nothing", async () => {
  const f = await fixture();
  try {
    const removing: Script = { intent: intents(["R1", "remove", "quita la gorra"]), extraction: [extracted("R1", "remove", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] };
    const without = await say(f, "quita la gorra", fixed(removing), { found: mentioning(f) });
    expect(kinds(without)).toEqual(["no_open_order"]);
    expect(noticeDue(without)).toBe(true);

    await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const [order] = await orderOf(f);
    await closeOrder(f, order!.id);
    const closed = await say(f, "quita la gorra", fixed(removing), { found: mentioning(f) });
    expect(kinds(closed)).toEqual(["order_closed"]);
    expect(noticeDue(closed)).toBe(true);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1 });
  } finally { await f.cleanup(); }
});

test("a quantity set on a named line changes it with a doubt; a quantity of zero removes the line and a decrease below one does too", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const setting = (value: number, mode: "set" | "add" | "decrease", text: string): Script => ({ intent: intents(["R1", "change_quantity", text]),
      extraction: [extracted("R1", "change_quantity", { target: named("gorra"), quantity: amount(value, mode, String(value)) })], resolutions: [chosen("R1", f.gorra.productId)] });
    const capVariant = f.gorra.variantIds[0]!;

    const set = await say(f, "que sean 5 gorras", alone(setting(5, "set", "que sean 5 gorras")), { found: mentioning(f) });
    expect(outcomesOf(set)).toMatchObject([{ kind: "quantity_changed", variantId: capVariant, quantity: 5, namedItem: true }]);
    expect((await doubtsOf(f)).at(-1)).toEqual(["quantity_changed", "doubtful", "quantity_set"]);

    const more = await say(f, "3 gorras más", alone(setting(3, "add", "3 gorras más")), { found: mentioning(f) });
    expect(kinds(more)).toEqual(["quantity_changed"]);
    expect((await linesOf(f))[capVariant]).toBe(8);
    expect((await doubtsOf(f)).at(-1)).toEqual(["quantity_changed", "doubtful", "added_by_reference"]);

    const lower = await say(f, "quita 2 gorras", alone(setting(2, "decrease", "quita 2 gorras")), { found: mentioning(f) });
    expect(kinds(lower)).toEqual(["quantity_lowered"]);
    expect((await linesOf(f))[capVariant]).toBe(6);
    expect((await doubtsOf(f)).at(-1)).toEqual(["quantity_changed", "doubtful", "quantity_set"]);

    const zero = await say(f, "0 gorras", alone(setting(0, "set", "0 gorras")), { found: mentioning(f) });
    expect(kinds(zero)).toEqual(["removed"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect((await doubtsOf(f)).at(-1)).toEqual(["removed", "doubtful", "removed"]);
  } finally { await f.cleanup(); }
});

test("a decrease that takes every unit of a line removes it with a doubt", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const done = await say(f, "quita 1 gorra", alone({ intent: intents(["R1", "remove", "quita 1 gorra"]),
      extraction: [extracted("R1", "remove", { target: named("gorra"), quantity: amount(1, "decrease", "1") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["removed"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect((await doubtsOf(f)).at(-1)).toEqual(["removed", "doubtful", "removed"]);
  } finally { await f.cleanup(); }
});

test("a quantity change that is not whole, or below zero, is invalid and the line stays", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const done = await say(f, "que sean 1.5 gorras", fixed({ intent: intents(["R1", "change_quantity", "que sean 1.5 gorras"]),
      extraction: [extracted("R1", "change_quantity", { target: named("gorra"), quantity: amount(1.5, "set", "1.5") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "invalid_action", reason: "quantity_not_whole" }]);
    expect((await linesOf(f))[f.gorra.variantIds[0]!]).toBe(1);
  } finally { await f.cleanup(); }
});

test("raising a hidden item by a named quantity is refused and lowering it is not", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    await hide(f, f.gorra.productId);
    const change = (value: number, mode: "set" | "add" | "decrease"): Script => ({ intent: intents(["R1", "change_quantity", "gorras"]),
      extraction: [extracted("R1", "change_quantity", { target: named("gorra"), quantity: amount(value, mode, "gorras") })], resolutions: [chosen("R1", f.gorra.productId)] });
    const raised = await say(f, "gorras", fixed(change(5, "set")), { found: mentioning(f) });
    expect(outcomesOf(raised)).toMatchObject([{ kind: "product_not_available", productId: f.gorra.productId, reason: "hidden" }]);
    expect((await linesOf(f))[f.gorra.variantIds[0]!]).toBe(1);
  } finally { await f.cleanup(); }
});

test("a variant change by name moves the line to the sold variant and is doubtful until a confirming reading agrees", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const changing = (verb: boolean): Script => ({ intent: intents(["R1", "change_variant", "cambia el polo a talla L"]),
      extraction: [extracted("R1", "change_variant", { target: item("I2", "polo"), values: words("L"), changeVerb: verb ? quote("cambia") : null })],
      resolutions: [chosen("R1", f.polo.productId, [["Talla", "L", "L"]])] });

    const lonely = await say(f, "cambia el polo a talla L", alone(changing(true)), { found: mentioning(f) });
    expect(outcomesOf(lonely)).toMatchObject([{ kind: "variant_changed", fromVariantId: poloVariant(f, "M", "Negro"), toVariantId: poloVariant(f, "L", "Negro"), namedItem: true }]);
    expect(traceOf(lonely).decisions[0]).toMatchObject({ risk: "high", agreement: "not_run", decision: "doubtful", signals: { variantChangeVerb: "present", targetNamed: "named" } });
    expect((await doubtsOf(f)).map((row) => row[2])).toContain("variant_changed");
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "L", "Negro")]: 1 });

    const back: Script = { intent: intents(["R1", "change_variant", "cambia el polo a talla M"]), extraction: [extracted("R1", "change_variant", { target: item("I2", "polo"), values: words("M"), changeVerb: quote("cambia") })],
      resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"]])] };
    const agreed = await say(f, "cambia el polo a talla M", { primary: fixed(back), confirm: () => back }, { found: mentioning(f) });
    expect(traceOf(agreed).decisions[0]).toMatchObject({ agreement: "agree", decision: "applied", signals: { variantChangeVerb: "present" } });
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "M", "Negro")]: 1 });

    const noVerb = (): Script => ({ intent: intents(["R1", "change_variant", "cambia el polo a talla L"]), extraction: [extracted("R1", "change_variant", { target: item("I2", "polo"), values: words("L"), changeVerb: null })], resolutions: [chosen("R1", f.polo.productId, [["Talla", "L", "L"]])] });
    // Without the change verb the action is never sure, so the confirming reading is not even waited for.
    const silent = await say(f, "cambia el polo a talla L", { primary: fixed(noVerb()), confirm: () => noVerb() }, { found: mentioning(f) });
    expect(traceOf(silent).decisions[0]).toMatchObject({ agreement: "not_run", decision: "doubtful", signals: { variantChangeVerb: "absent" } });
  } finally { await f.cleanup(); }
});

test("a variant the product does not sell is reported with its question and the line stays", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const done = await say(f, "cambia el polo a talla XXL", fixed({ intent: intents(["R1", "change_variant", "cambia el polo a talla XXL"]),
      extraction: [extracted("R1", "change_variant", { target: item("I2", "polo"), values: words("XXL"), changeVerb: quote("cambia") })], resolutions: [chosen("R1", f.polo.productId, [], ["XXL"])] }), { found: mentioning(f) });
    expect(kinds(done)).toContain("variant_not_available");
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "M", "Negro")]: 1 });
  } finally { await f.cleanup(); }
});

test("a variant that names no line moves the only line that offers the value, with a doubt", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const change = () => fixed({ intent: intents(["R1", "change_variant", "mejor en blanco"]), extraction: [extracted("R1", "change_variant", { target: none, values: words("blanco") })] });
    const done = await say(f, "mejor en blanco", change(), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["variant_changed"]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "M", "Blanco")]: 1 });
    expect((await doubtsOf(f)).map((row) => row[2])).toContain("variant_changed");
    const same = await say(f, "mejor en blanco", change(), { found: mentioning(f) });
    expect(kinds(same)).toEqual(["reader_doubt"]);
  } finally { await f.cleanup(); }
});

test("a price said for a named line is kept as a note on the line; a price in another currency is not allowed", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const mention = (stated: ReturnType<typeof price>): Script => ({ intent: intents(["R1", "mention_price", "la gorra a 20"]),
      extraction: [extracted("R1", "mention_price", { target: named("gorra"), price: stated })], resolutions: [chosen("R1", f.gorra.productId)] });
    const noted = await say(f, "la gorra a 20", fixed(mention(price(20, "20"))), { found: mentioning(f) });
    expect(outcomesOf(noted)).toMatchObject([{ kind: "mentioned_price_set", variantId: f.gorra.variantIds[0] }]);
    const [order] = await orderOf(f);
    expect(order!.items.map((line) => line.mentionedPriceAmount && Number(line.mentionedPriceAmount))).toContain(20);
    expect((await doubtsOf(f)).at(-1)).toEqual(["mentioned_price_set", "applied", null]);

    const dollars = await say(f, "la gorra a 20", fixed(mention({ ...price(20, "20"), currency: "other" as never })), { found: mentioning(f) });
    expect(kinds(dollars)).toEqual(["request_not_allowed"]);
  } finally { await f.cleanup(); }
});

test("a removal that points at no line of an order with several fitting lines asks which one and changes nothing", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const done = await say(f, "quita ese", fixed({ intent: intents(["R1", "remove", "quita ese"]), extraction: [extracted("R1", "remove", { target: onlyItem })] }), { found: mentioning(f) });
    expect(kinds(done)).toContain("unclear_item");
    expect(noticeDue(done)).toBe(true);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "M", "Negro")]: 1 });
  } finally { await f.cleanup(); }
});

test("a removal that names a line the order lacks is unclear and says which product was named", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const done = await say(f, "quita la polera", fixed({ intent: intents(["R1", "remove", "quita la polera"]), extraction: [extracted("R1", "remove", { target: named("polera") })],
      resolutions: [chosen("R1", f.polera.productId)] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "unclear_item", namedItem: true, namedProductId: f.polera.productId }]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1, [poloVariant(f, "M", "Negro")]: 1 });
  } finally { await f.cleanup(); }
});

test("a quantity for a named product the order does not have adds it with the quantity and a doubt", async () => {
  const f = await fixture();
  try {
    await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const done = await say(f, "que sean 3 polos talla M negro", fixed({ intent: intents(["R1", "change_quantity", "que sean 3 polos talla M negro"]),
      extraction: [extracted("R1", "change_quantity", { target: named("polos"), values: words("M", "negro"), quantity: amount(3, "set", "3") })],
      resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"], ["Color", "Negro", "negro"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect((await linesOf(f))[poloVariant(f, "M", "Negro")]).toBe(3);
    expect((await doubtsOf(f)).at(-1)).toEqual(["added", "doubtful", "added_by_reference"]);
  } finally { await f.cleanup(); }
});

// ---- Words that ask for nothing to change ----

test("a ready message, a payment request and a request that is not allowed are reported and change no line", async () => {
  const f = await fixture();
  try {
    await orderWithCapAndPolo(f);
    const [order] = await orderOf(f);
    const lines = await linesOf(f);
    const ready = await say(f, "ya está todo", fixed({ intent: intents(["R1", "ready", "ya está todo"]), extraction: [extracted("R1", "ready", {})] }));
    expect(outcomesOf(ready)).toMatchObject([{ kind: "ready", orderId: order!.id }]);
    const pay = await say(f, "dame tu yape", fixed({ intent: intents(["R1", "payment_request", "dame tu yape"]), extraction: [extracted("R1", "payment_request", {})] }));
    expect(outcomesOf(pay)).toMatchObject([{ kind: "payment_requested", order: { kind: "open", orderId: order!.id } }]);
    expect(noticeDue(pay)).toBe(true);
    const refused = await say(f, "hazme un descuento", fixed({ intent: intents(["R1", "not_allowed", "hazme un descuento"]), extraction: [extracted("R1", "not_allowed", {})] }));
    expect(outcomesOf(refused)).toMatchObject([{ kind: "request_not_allowed" }]);
    expect(noticeDue(refused)).toBe(true);
    expect(await linesOf(f)).toEqual(lines);
  } finally { await f.cleanup(); }
});

test("a message with no intent is silent and an unsure reading is reported as a doubt for the seller", async () => {
  const f = await fixture();
  try {
    const quiet = await say(f, "gracias", fixed({ intent: noIntent("thanks") }));
    expect(outcomesOf(quiet)).toMatchObject([{ kind: "no_intent" }]);
    expect(noticeDue(quiet)).toBe(false);
    expect(quiet.seen.calls).toEqual(["intent:primary"]);
    expect(traceOf(quiet).decisions).toEqual([]);

    const unclear = await say(f, "mmm", fixed({ intent: unsure }));
    expect(outcomesOf(unclear)).toMatchObject([{ kind: "reader_doubt" }]);
    expect(noticeDue(unclear)).toBe(true);
    expect(unclear.seen.calls).toEqual(["intent:primary"]);
  } finally { await f.cleanup(); }
});

test("a text longer than the reader accepts is reported and no stage runs", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "a".repeat(2001), fixed({ intent: noIntent() }));
    expect(outcomesOf(done)).toMatchObject([{ kind: "invalid_action", reason: "text_too_long" }]);
    expect(done.seen.calls).toEqual([]);
  } finally { await f.cleanup(); }
});

test("an intent whose words are not in the message is dropped and the seller is told the request could not be read", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"], ["R2", "remove", "quita la polera"]),
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added", "reader_doubt"]);
    expect(noticeDue(done)).toBe(true);
    expect(decisionsOf(done)).toEqual([["add", "applied"], ["report", "urgent"]]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1 });
  } finally { await f.cleanup(); }
});

test("an intent the extraction never answered is reported instead of lost", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero una gorra y una polera", fixed({ intent: intents(["R1", "add", "quiero una gorra"], ["R2", "add", "una polera"]),
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added", "reader_doubt"]);
    expect(noticeDue(done)).toBe(true);
  } finally { await f.cleanup(); }
});

test("a quote that is not in the message leaves the add without its quantity and not sure", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]),
      extraction: [extracted("R1", "add", { target: named("gorra"), quantity: amount(7, "set", "siete") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1 });
    expect(traceOf(done).decisions[0]).toMatchObject({ signals: { quotesComplete: false }, decision: "doubtful" });
  } finally { await f.cleanup(); }
});

// ---- Pendings ----

/** A polo with its Color still open: the chat keeps a pending that asks for it. */
async function pendingPolo(f: Fixture, quantity: number | null = null) {
  return say(f, "un polo talla M", fixed({ intent: intents(["R1", "add", "un polo talla M"]),
    extraction: [extracted("R1", "add", { target: named("polo"), values: words("M"), quantity: quantity === null ? null : amount(quantity, "set", "un") })],
    resolutions: [chosen("R1", f.polo.productId, [["Talla", "M", "M"]])] }), { found: mentioning(f) });
}

test("an answer that completes a pending adds the line and clears it; a doubtful quantity on the pending is inherited by the line", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    const quantity = await say(f, "que sean 2", fixed({ intent: intents(["R1", "change_quantity", "que sean 2"]), extraction: [extracted("R1", "change_quantity", { target: pending("Q1"), quantity: amount(2, "set", "2") })] }));
    expect(kinds(quantity)).toEqual(["pending_updated"]);
    expect((await pendingsOf(f))[0]).toMatchObject({ quantity: 2, doubt: { reason: { kind: "quantity_set" } } });

    const done = await say(f, "negro", fixed({ intent: intents(["R1", "complete_pending", "negro"]), extraction: [extracted("R1", "complete_pending", { target: pending("Q1"), values: words("negro") })],
      resolutions: [chosen("R1", f.polo.productId, [["Color", "Negro", "negro"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toContain("pending_completed");
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 2 });
    expect(await pendingsOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("declining a named pending ends it; with nothing to end the decline is silent", async () => {
  const f = await fixture();
  try {
    const none = await say(f, "no quiero nada", fixed({ intent: intents(["R1", "decline", "no quiero nada"]), extraction: [extracted("R1", "decline", {})] }));
    expect(outcomesOf(none)).toMatchObject([{ kind: "no_intent" }]);
    expect(noticeDue(none)).toBe(false);

    await pendingPolo(f);
    const done = await say(f, "no quiero el polo", fixed({ intent: intents(["R1", "decline", "no quiero el polo"]), extraction: [extracted("R1", "decline", { target: named("polo") })],
      resolutions: [chosen("R1", f.polo.productId)] }), { found: mentioning(f) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "pending_ended", reason: "declined" }]);
    expect(await pendingsOf(f)).toHaveLength(0);
    expect(traceOf(done).decisions[0]).toMatchObject({ action: { kind: "decline_pending", pending: "Q1" }, decision: "pending", signals: { targetNamed: "named" } });
  } finally { await f.cleanup(); }
});

test("a decline that names no pending ends the only one with a doubt, and asks when it could be a line of the order", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    const only = await say(f, "no, ese no", fixed({ intent: intents(["R1", "decline", "no, ese no"]), extraction: [extracted("R1", "decline", { target: none })] }));
    expect(outcomesOf(only)).toMatchObject([{ kind: "pending_ended", reason: "declined" }]);
    expect(traceOf(only).decisions[0]).toMatchObject({ decision: "doubtful", signals: { targetNamed: "context" } });

    await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const unclear = await say(f, "no, ese no", fixed({ intent: intents(["R1", "decline", "no, ese no"]), extraction: [extracted("R1", "decline", { target: none })] }));
    expect(kinds(unclear)).toEqual(["unclear_item"]);
    await pendingPolo(f);
    const several = await say(f, "no, ese no", fixed({ intent: intents(["R1", "decline", "no, ese no"]), extraction: [extracted("R1", "decline", { target: none })] }));
    expect(kinds(several)).toEqual(["pending_ended"]);
  } finally { await f.cleanup(); }
});

test("a quantity with no name while the chat has two pendings asks which one and changes neither", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    await say(f, "una polera", fixed({ intent: intents(["R1", "add", "una polera"]), extraction: [extracted("R1", "add", { target: named("polera") })], resolutions: [chosen("R1", f.polera.productId)] }), { found: mentioning(f) });
    expect(await pendingsOf(f)).toHaveLength(2);
    const done = await say(f, "que sean 3", fixed({ intent: intents(["R1", "change_quantity", "que sean 3"]), extraction: [extracted("R1", "change_quantity", { target: pending("Q1"), quantity: amount(3, "set", "3") })] }));
    expect(kinds(done)).toContain("unnamed_add");
    expect(outcomesOf(done).find(({ kind }) => kind === "questions")).toMatchObject({ questions: [{ kind: "another_of_which" }] });
    expect((await pendingsOf(f)).map(({ quantity }) => quantity)).toEqual([1, 1]);
  } finally { await f.cleanup(); }
});

test("values that two pendings would take, with no name, ask the seller instead of completing one", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    await say(f, "una polera", fixed({ intent: intents(["R1", "add", "una polera"]), extraction: [extracted("R1", "add", { target: named("polera") })], resolutions: [chosen("R1", f.polera.productId)] }), { found: mentioning(f) });
    const done = await say(f, "talla M", fixed({ intent: intents(["R1", "complete_pending", "talla M"]), extraction: [extracted("R1", "complete_pending", { target: pending("Q1"), values: words("M") })] }));
    expect(kinds(done)).toContain("variant_for_several_pendings");
    expect(await orderOf(f)).toHaveLength(0);
    expect(await pendingsOf(f)).toHaveLength(2);
  } finally { await f.cleanup(); }
});

test("a request on a pending that ended before the message is never applied", async () => {
  const f = await fixture();
  try {
    setNow("2026-10-01T10:00:00Z");
    await pendingPolo(f);
    setNow("2026-10-10T10:00:00Z");
    const done = await say(f, "negro", fixed({ intent: intents(["R1", "complete_pending", "negro"]), extraction: [extracted("R1", "complete_pending", { target: pending("Q1"), values: words("negro") })] }));
    expect(done.seen.inputs[0]!.pendings).toEqual([]);
    expect(kinds(done)).not.toContain("pending_completed");
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a message that asks for a quantity and completes a pending in the same words counts the quantity once", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    const done = await say(f, "negro, 3", fixed({ intent: intents(["R1", "complete_pending", "negro"], ["R2", "change_quantity", "3"]),
      extraction: [extracted("R1", "complete_pending", { target: pending("Q1", "polo"), values: words("negro") }), extracted("R2", "change_quantity", { target: pending("Q1"), quantity: amount(3, "set", "3") })],
      resolutions: [chosen("R1", f.polo.productId, [["Color", "Negro", "negro"]])] }), { found: mentioning(f) });
    expect(kinds(done)).toContain("pending_completed");
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 3 });
    expect(traceOf(done).decisions).toHaveLength(1);
  } finally { await f.cleanup(); }
});

// ---- Photos ----

test("a photo with a caption that asks for a value of the shown product adds that variant", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, { productId: f.polo.productId }, fixed({ intent: intents(["R1", "add", "M negro"]),
      extraction: [extracted("R1", "add", { target: photoSame, values: words("M", "negro") })], resolutions: [] }), "M negro", { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect(traceOf(done).decisions[0]).toMatchObject({ signals: { targetNamed: "photo_same_message" }, decision: "applied" });
    expect(traceOf(done).photo).toMatchObject({ method: "visual", result: "matched", productId: f.polo.productId });
  } finally { await f.cleanup(); }
});

test("a caption whose words no product answers is about the shown product, but only as sure as the context", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, { productId: f.polo.productId }, fixed({ intent: intents(["R1", "add", "este en M negro"]),
      extraction: [extracted("R1", "add", { target: named("este"), values: words("M", "negro") })], resolutions: [unresolved("R1")] }), "este en M negro", { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect(traceOf(done).decisions[0]).toMatchObject({ signals: { targetNamed: "context" }, decision: "doubtful" });
  } finally { await f.cleanup(); }
});

test("a caption that names another product than the photo shows adds nothing", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, { productId: f.polo.productId }, fixed({ intent: intents(["R1", "add", "quiero una gorra"]),
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), "quiero una gorra", { found: mentioning(f) });
    expect(outcomesOf(done)[0]).toMatchObject({ kind: "invalid_action", reason: "not_the_shown_product" });
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a caption that is a question about the shown product adds it with a doubt and ignores the asked quantity", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, { productId: f.polo.productId }, fixed({ intent: noIntent("question"),
      extraction: [extracted("R1", "add", { target: photoSame, values: words("M", "negro"), quantity: amount(5, "set", "5"), price: price(10, "10") })] }), "¿la tienen en M negro? 5 a 10", { found: mentioning(f) });
    expect(kinds(done)).toEqual(["added"]);
    expect(await linesOf(f)).toEqual({ [poloVariant(f, "M", "Negro")]: 1 });
    expect((await doubtsOf(f)).at(-1)).toEqual(["added", "doubtful", "caption_unread"]);
    const [order] = await orderOf(f);
    expect(order!.items[0]!.mentionedPriceAmount).toBeNull();
  } finally { await f.cleanup(); }
});

test("a question caption that cannot be read still adds the shown product with a doubt", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, { productId: f.gorra.productId }, fixed({ intent: noIntent("question") }), "¿tienen en negro?", { faults: { extraction: failure("INVALID_AI_RESPONSE", "extraction") }, found: mentioning(f) });
    expect(kinds(done)).toEqual(["added", "caption_not_applied"]);
    expect((await doubtsOf(f)).at(-1)).toEqual(["added", "doubtful", "caption_unread"]);
  } finally { await f.cleanup(); }
});

test("a caption read as unsure adds the shown product with a doubt and a caption read as no intent adds it sure", async () => {
  const f = await fixture();
  try {
    const unsureCaption = await photo(f, { productId: f.gorra.productId }, fixed({ intent: unsure }), "mmm");
    expect(kinds(unsureCaption)).toEqual(["added", "caption_not_applied"]);
    expect((await doubtsOf(f)).at(-1)).toEqual(["added", "doubtful", "caption_unread"]);
    const thanks = await photo(f, { productId: f.gorra.productId }, fixed({ intent: noIntent("thanks") }), "gracias");
    expect(kinds(thanks)).toEqual(["added"]);
    expect((await doubtsOf(f)).at(-1)).toEqual(["quantity_changed", "applied", null]);
  } finally { await f.cleanup(); }
});

test("a photo that is not a product with a request in its caption reports the image instead of applying the request", async () => {
  const f = await fixture();
  try {
    const done = await photo(f, "not_product", fixed({ intent: intents(["R1", "add", "quiero una gorra"]),
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), "quiero una gorra", { found: mentioning(f) });
    expect(kinds(done)).toEqual(["image_with_request"]);
    expect(noticeDue(done)).toBe(true);
    expect(await orderOf(f)).toHaveLength(0);
    expect(decisionsOf(done)).toEqual([["report", "urgent"]]);
  } finally { await f.cleanup(); }
});

test("a quantity said right after a photo sets the quantity of what the photo added", async () => {
  const f = await fixture();
  try {
    await photo(f, { productId: f.gorra.productId, variantId: f.gorra.variantIds[0]! }, fixed({ intent: noIntent() }));
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 1 });
    const done = await say(f, "son 3", alone({ intent: intents(["R1", "change_quantity", "son 3"]), extraction: [extracted("R1", "change_quantity", { target: photoJustSent, quantity: amount(3, "set", "3") })] }));
    expect(kinds(done)).toEqual(["quantity_changed"]);
    expect(await linesOf(f)).toEqual({ [f.gorra.variantIds[0]!]: 3 });
    expect(traceOf(done).decisions[0]).toMatchObject({ action: { kind: "set_photo_item_quantity" }, signals: { targetNamed: "photo_just_sent_set" }, risk: "high", decision: "doubtful" });

    const other = await say(f, "son 4", fixed({ intent: intents(["R1", "change_quantity", "son 4"]), extraction: [extracted("R1", "change_quantity", { target: onlyItem, quantity: amount(4, "set", "4") })] }));
    expect(kinds(other)).toEqual(["quantity_changed"]);
  } finally { await f.cleanup(); }
});

test("a photo of a product with an open variant leaves a pending and a later quantity grows it", async () => {
  const f = await fixture();
  try {
    await photo(f, { productId: f.polo.productId }, fixed({ intent: noIntent() }));
    expect(await pendingsOf(f)).toHaveLength(1);
    const done = await say(f, "son 4", fixed({ intent: intents(["R1", "change_quantity", "son 4"]), extraction: [extracted("R1", "change_quantity", { target: photoJustSent, quantity: amount(4, "set", "4") })] }));
    expect(kinds(done)).toEqual(["pending_updated"]);
    expect((await pendingsOf(f))[0]).toMatchObject({ quantity: 4, doubt: null });
  } finally { await f.cleanup(); }
});

// ---- What the stages are given ----

test("the stages read the recent messages of both directions with their refs, the order lines, the pendings and the shop currency", async () => {
  const f = await fixture();
  try {
    await pendingPolo(f);
    await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const now = clockNow().getTime();
    await store(f, { text: "hola, ¿qué te interesa?", direction: "outgoing", at: new Date(now - 3_600_000) });
    await store(f, { text: "mensaje muy viejo", at: new Date(now - 49 * 3_600_000) });
    const done = await say(f, "gracias", fixed({ intent: noIntent("thanks") }));
    const input = done.seen.inputs[0]!;
    expect(input.current).toMatchObject({ messageId: done.messageId, kind: "text", text: "gracias" });
    expect(input.currency).toBe("PEN");
    expect(input.context.map(({ ref, direction, text }) => [ref, direction, text])).toEqual([
      ["M1", "outgoing", "hola, ¿qué te interesa?"], ["M2", "incoming", "un polo talla M"], ["M3", "incoming", "quiero una gorra"]]);
    expect(input.items.map(({ ref, productName, quantity, productId }) => [ref, productName, quantity, productId])).toEqual([["I1", "Gorra", 1, f.gorra.productId]]);
    expect(input.pendings).toMatchObject([{ ref: "Q1", productIds: [f.polo.productId], known: { Talla: "M" }, quantity: 1, doubtful: false, productNames: ["Polo básico"],
      missing: [{ name: "Color", values: ["Negro", "Blanco"] }] }]);
    expect(traceOf(done).contextMessageIds).toHaveLength(3);
    expect(traceOf(done).stages[0]!.input.refs).toEqual(expect.arrayContaining(["M1", "M2", "M3", "I1", "Q1"]));
  } finally { await f.cleanup(); }
});

test("a stored mask marks its context message as masked and a text the stages saw unmasked is masked and stored with the trace", async () => {
  const f = await fixture();
  try {
    const old = await store(f, { text: "mi dirección es Av. Lima 123" });
    await inTenant(f, () => prisma.messageMaskedText.create({ data: { messageId: old, text: "mi dirección es [dirección]", expiresAt: new Date(Date.now() + 86_400_000) } }));
    const fresh = await store(f, { text: "llámame al 987654321" });
    const done = await say(f, "te escribo desde Av. Arequipa 55", fixed({ intent: { ...noIntent(), addresses: [{ message: "current", text: "Av. Arequipa 55" }, { message: "M2" as never, text: "987654321" }] } }));
    expect(done.seen.inputs[0]!.context.map(({ ref, masked }) => [ref, masked])).toEqual([["M1", true], ["M2", false]]);
    const { trace, masks } = traces.get(done.messageId)!;
    expect(trace.textState).toBe("masked");
    expect(masks.map(({ messageId, text }) => [messageId, text])).toEqual(expect.arrayContaining([[done.messageId, expect.not.stringContaining("Arequipa")], [fresh, expect.not.stringContaining("987654321")]]));
    expect(masks.find(({ messageId }) => messageId === old)).toBeUndefined();
  } finally { await f.cleanup(); }
});

test("a quote in the trace is masked and cut to eighty characters", async () => {
  const f = await fixture();
  try {
    const long = `quiero una gorra ${"y ".repeat(60)}al jirón Callao 456`;
    const done = await say(f, long, fixed({ intent: { ...intents(["R1", "add", long]), addresses: [{ message: "current", text: "jirón Callao 456" }] },
      extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] }), { found: mentioning(f) });
    const [first] = traceOf(done).quotes;
    expect(first!.text.length).toBeLessThanOrEqual(80);
    expect(first!.text.startsWith("quiero una gorra")).toBe(true);
    expect(traceOf(done).expiresAt.getTime() - traceOf(done).messageReceivedAt.getTime()).toBe(90 * 86_400_000);
  } finally { await f.cleanup(); }
});

// ---- When a stage fails ----

test("a failing intent stage fails the message as retryable, writes nothing and keeps a trace that withholds the text", async () => {
  const f = await fixture();
  try {
    const messageId = await store(f, { text: "quiero una gorra" });
    const done = await run(f, messageId, fixed({ intent: noIntent() }), { faults: { intent: failure("AI_PROVIDER_UNAVAILABLE", "intent") } });
    expect(done.result).toMatchObject({ success: false, error: { code: "AI_PROVIDER_UNAVAILABLE" } });
    expect(await orderOf(f)).toHaveLength(0);
    expect(await inTenant(f, () => prisma.chatMessageOutcome.count())).toBe(0);
    const { trace, masks } = traces.get(messageId)!;
    expect(trace).toMatchObject({ textState: "withheld", decidedAt: null });
    expect(masks).toEqual([]);
  } finally { await f.cleanup(); }
});

test("a failing extraction or resolution stage fails the message and the trace keeps what the earlier stages did", async () => {
  const f = await fixture();
  try {
    const add: Script = { intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [chosen("R1", f.gorra.productId)] };
    const extraction = await store(f, { text: "quiero una gorra" });
    const first = await run(f, extraction, fixed(add), { faults: { extraction: failure("DEADLINE_EXCEEDED", "extraction") }, found: mentioning(f) });
    expect(first.result).toMatchObject({ success: false, error: { code: "DEADLINE_EXCEEDED" } });
    expect(traces.get(extraction)!.trace.stages.map(({ call, errorCode }) => [call.stage, errorCode])).toEqual([["intent", null]]);

    const resolution = await store(f, { text: "quiero una gorra" });
    const second = await run(f, resolution, fixed(add), { faults: { resolution: failure("INVALID_AI_RESPONSE", "resolution") }, found: mentioning(f) });
    expect(second.result).toMatchObject({ success: false, error: { code: "INVALID_AI_RESPONSE" } });
    expect(traces.get(resolution)!.trace.textState).toBe("masked");
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a failing mention search is a retryable persistence failure and nothing is written", async () => {
  const f = await fixture();
  try {
    const messageId = await store(f, { text: "quiero una gorra" });
    const done = await run(f, messageId, fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })] }),
      { findMentionCandidates: async () => err({ code: "PERSISTENCE_UNAVAILABLE" as const, message: "down" }) });
    expect(done.result).toMatchObject({ success: false, error: { code: "PERSISTENCE_UNAVAILABLE" } });
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});

test("a search that timed out leaves the mention without products and reports it as not identified", async () => {
  const f = await fixture();
  try {
    const done = await say(f, "quiero una gorra", fixed({ intent: intents(["R1", "add", "quiero una gorra"]), extraction: [extracted("R1", "add", { target: named("gorra") })], resolutions: [unresolved("R1")] }),
      { findMentionCandidates: async (mentions) => ok({ mentions: mentions.map(() => ({ productIds: [], unavailableProductIds: [], matchCount: 0, wordsSearched: 1 })), durationMs: 5, timedOut: true }) });
    expect(outcomesOf(done)).toMatchObject([{ kind: "not_identified", source: "text" }]);
    expect(await orderOf(f)).toHaveLength(0);
  } finally { await f.cleanup(); }
});
