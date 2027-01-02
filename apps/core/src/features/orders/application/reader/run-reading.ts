import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { log } from "@core/src/shared/infrastructure/logger";
import type { MentionCandidates, MentionMatches, MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import type { TagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { Reception, ReceptionReading } from "@core/src/features/orders/domain/reception";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import { askedMentions, asksValues, sameModelChoices, sameModelMentions, withPhoto, type MessagePhoto } from "@core/src/features/orders/application/reader/reading-photo";
import type { ReadingContextData } from "@core/src/features/orders/application/reader/load-reading-context";
import type { ReaderStages, StageError, StageResult } from "@core/src/features/orders/application/reader/stages";
import { maxReaderActions } from "@core/src/features/orders/domain/chat-reading";
import { assembleCandidates, productsOfTarget, type MentionSearch } from "@core/src/features/orders/domain/reader/candidates";
import { listPickOf, pickedMentions, pickedResolutions, retargetPick, type ListPick } from "@core/src/features/orders/domain/reader/list-pick";
import { maskStageOutput, takingMaskOf, type StoredStageOutput, type TakingMask } from "@core/src/features/orders/domain/reader/masking";
import { droppedFields, dedupeRequests, verifyIntentQuotes, verifyQuotes, type QuoteDrop, type VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import { hasPhotoResult } from "@core/src/features/orders/domain/reader/readings";
import type { InvoiceRequestReading, AddressSpan, ExtractedRequest, IntentReading, ProductMention, ProductResolution, Quote, ReaderStage, Reading, ReadingInput, RequestIntent, RequestRef, StageCall } from "@core/src/features/orders/domain/reader/readings";
import type { StageInputSummary, TraceCandidateReason, TraceStage } from "@core/src/features/orders/domain/reader/trace";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }> | Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
/** A failed reading keeps what it did so far, for the trace of a message whose reading failed: its stage records and the intent when that stage succeeded. */
export type RunReadingError = (StageError | PersistenceError) & Readonly<{ records: readonly StageRecord[]; intent: IntentReading | null }>;

/** What the reading needs besides the stages: the catalog reads the resolution stage depends on. */
export type RunReadingDependencies = Readonly<{
  stages: ReaderStages;
  /** One statement for every mention of the message; a timeout is a result, not an error. */
  findMentionCandidates: (mentions: readonly MentionQuery[]) => Promise<Result<MentionCandidates, PersistenceError>>;
  findProductsForReading: (ids: readonly ProductId[]) => Promise<Result<readonly ProductForReading[], PersistenceError>>;
  /** The tags of the store's offered products; a timeout is an empty vocabulary, not an error. */
  findTagVocabulary: () => Promise<Result<TagVocabulary, PersistenceError>>;
  candidatesPerMention: number;
  /** A signal that also aborts with `extra` and keeps the reading's budget and log ids (`withAbort`). */
  withAbort: (reading: AbortSignal, extra: AbortSignal) => AbortSignal;
}>;

/** One chain's answer: the requests with their verified quotes and what the resolution chose for each mention. */
/** `absorbed` are the refs of the requests the dedupe removed because another request of the message says the same: they are answered, not lost. */
export type ChainResult = Readonly<{ requests: readonly VerifiedRequest[]; resolutions: readonly ProductResolution[]; absorbed?: readonly RequestRef[] }>;

export type StageRecord = Readonly<{ call: StageCall | null; stage: ReaderStage; input: StageInputSummary; output: StoredStageOutput | null; errorCode: string | null }>;

export type ReadingCatalog = Readonly<{
  products: readonly ProductForReading[];
  searchMs: number | null;
  matchCount: number | null;
  timedOut: boolean;
}>;

export type PrimaryReading = Readonly<{
  intent: IntentReading;
  /** The intents whose quote was found; the others were dropped. */
  intents: readonly RequestIntent[];
  /** The first request beyond `maxReaderActions`, which is cut: the message then reports `too_many_actions`. */
  overflow: RequestRef | null;
  droppedIntents: number;
  /** The caption of a product photo was read as a question: its read serves the catalog check only, and an add it leaves is «Con duda». */
  questionCaption?: true;
  /** What the intent stage answered, when this reading acts on something else (a caption's question read as a request). */
  said?: IntentReading;
  /** The refs of the dropped intents: requests of the message that no check will answer, which the decision reports instead of losing. */
  droppedRequests: readonly RequestRef[];
  /** What the quote verification took, for `reader_quote_dropped`: dropped intents and dropped data of the primary extraction. */
  quoteDrops: readonly QuoteDrop[];
  chain: ChainResult | null;
  catalog: ReadingCatalog;
}>;

export type ConfirmingChain = Readonly<{
  /** Resolves with the confirming chain, or null when it failed (its high-risk actions then stay doubtful). */
  result: Promise<ChainResult | null>;
  /** Aborts the chain once no action needs it; whatever it already spent stays in `records`. */
  abort: () => void;
}>;

export type StartedReading = Readonly<{
  primary: PrimaryReading;
  confirming: ConfirmingChain | null;
  /** Every stage call so far, in finishing order; the confirming chain keeps adding while it runs. */
  records: StageRecord[];
  /** What the message says about having the order; absent unless the intent stage was asked. */
  reception?: ReceptionReading;
  /** Whether a business document is asked for; absent unless the intent stage was asked. */
  invoiceRequested?: InvoiceRequestReading;
}>;

const highRiskKinds: ReadonlySet<RequestIntent["kind"]> = new Set(["remove", "change_quantity", "change_variant"]);

/**
 * A high-risk intent: a removal, or a quantity or variant change. An add that names no product cannot be told from the intent alone (its target is
 * known only after extraction); such an add is high risk in the checks and, with no confirming reading, stays doubtful.
 */
export const hasHighRiskIntent = (intents: readonly RequestIntent[]) => intents.some(({ kind }) => highRiskKinds.has(kind));

function inputSummary(input: ReadingInput, extra: Partial<StageInputSummary> = {}): StageInputSummary {
  return { refs: [...(input.photo?.products ?? []).map(({ ref }) => ref), ...input.context.map(({ ref }) => ref), ...input.items.map(({ ref }) => ref), ...input.pendings.map(({ ref }) => ref), ...(input.endedPendings ?? []).map(({ ref }) => ref)],
    productIds: [], productNames: [], candidateIds: [], candidateReasons: [], ...extra };
}

const foldWords = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/\s+/).filter(Boolean);

/** The quote of a name without the words of the request's own quantity quote («las 2 poleras» → «las poleras»): the quantity is not part of what names the product. Unchanged when nothing remains, when the quantity is not inside, or when it comes from another message than the name. Words with punctuation («2,») do not match, which leaves the name unchanged. */
export function withoutQuantity(words: Quote, quantity: Quote | null): Quote {
  if (!quantity || quantity.source !== words.source) return words;
  const tokens = words.text.split(/\s+/).filter(Boolean);
  const folded = tokens.map((token) => foldWords(token).join(""));
  const wanted = foldWords(quantity.text);
  if (wanted.length === 0) return words;
  const at = folded.findIndex((_, index) => wanted.every((word, offset) => folded[index + offset] === word));
  if (at < 0) return words;
  const left = [...tokens.slice(0, at), ...tokens.slice(at + wanted.length)];
  return left.length ? { ...words, text: left.join(" ") } : words;
}

/**
 * The mentions of a message: every request that names a product by words, and every other request that carries values for a product its target
 * fixes (a pending, an item, a photo): those get the product as their one candidate, so the buyer's values are mapped to the catalog on every path.
 * A request that points at an order line or a pending by quoting a name sends that quote too (`fixed`): the resolution says whether it names that product.
 */
export function mentionsOf(requests: readonly VerifiedRequest[], input: ReadingInput, photoProductIds: readonly ProductId[]): readonly ProductMention[] {
  return requests.flatMap(({ request }): ProductMention[] => {
    if (request.target.kind === "named") {
      return [{ request: request.request, words: request.target.words, values: request.values, ...(request.tags?.length ? { tagIds: request.tags } : {}),
        ...(request.price && request.price.currency === "order" ? { price: { amount: request.price.amount, units: request.quantity?.value ?? 1, basis: request.price.basis } } : {}) }];
    }
    const [first] = request.values;
    const candidateIds = first || (request.target.kind === "item" || request.target.kind === "pending") && request.target.named ? productsOfTarget(request, input, photoProductIds) : [];
    if (candidateIds.length === 0) return [];
    const { target } = request;
    const nameWords = (target.kind === "item" || target.kind === "pending") ? target.named : null;
    if (nameWords) return [{ request: request.request, words: withoutQuantity(nameWords, request.quantity?.quote ?? null), values: request.values, candidateIds, fixed: true }];
    return first ? [{ request: request.request, words: first.valueWords, values: request.values, candidateIds, valuesOnly: true }] : [];
  });
}

const sameMention = (a: ProductMention, b: ProductMention) => a.request === b.request && a.words.text.toLowerCase() === b.words.text.toLowerCase()
  && JSON.stringify(a.values.map(({ valueWords }) => valueWords.text.toLowerCase())) === JSON.stringify(b.values.map(({ valueWords }) => valueWords.text.toLowerCase()));

/** The products the checks read: loaded once, whatever the message mentions, because a photo's shown product and the order's lines are read without a mention. */
async function loadProducts(deps: RunReadingDependencies, ids: readonly ProductId[]): Promise<Result<readonly ProductForReading[], PersistenceError>> {
  const unique = [...new Set(ids)];
  return unique.length ? deps.findProductsForReading(unique) : ok([]);
}

type Searched = Readonly<{ mentions: readonly ProductMention[]; products: readonly ProductForReading[]; catalog: Omit<ReadingCatalog, "products">; reasons: readonly TraceCandidateReason[] }>;

/** Searches the named mentions in one statement and loads the candidate products, then gives each mention the ids it may be resolved to. A values-only mention keeps the products its target fixed. */
async function searchMentions(deps: RunReadingDependencies, mentions: readonly ProductMention[], input: ReadingInput, photoProductIds: readonly ProductId[],
  /** Products of the photo's search a named mention may also be, and the products read besides the mentions' own. */
  sameModelIds: readonly ProductId[] = [], photoIds: readonly ProductId[] = []): Promise<Result<Searched, PersistenceError>> {
  const named = mentions.filter(({ valuesOnly, fixed }) => !valuesOnly && !fixed);
  const found = named.length ? await deps.findMentionCandidates(named.map(({ words, tagIds }) => ({ words: words.text, tagIds: tagIds ?? [] }))) : null;
  if (found && !found.success) return found;
  const searched: MentionSearch[] = named.map(({ request }, index) => ({ request, productIds: found?.data.mentions[index]?.productIds ?? [], unavailableProductIds: found?.data.mentions[index]?.unavailableProductIds ?? [] }));
  const itemProductIds = input.items.flatMap(({ productId }) => (productId ? [productId] : []));
  const pendingProductIds = input.pendings.flatMap(({ productIds }) => productIds);
  const assembled = assembleCandidates({ searched, photoProductId: photoProductIds[0] ?? null, itemProductIds, pendingProductIds, perMention: deps.candidatesPerMention });
  const valuesOnlyIds = mentions.flatMap(({ candidateIds, valuesOnly, fixed }) => (valuesOnly || fixed ? candidateIds ?? [] : []));
  const loaded = await loadProducts(deps, [...assembled.productIds, ...photoProductIds, ...sameModelIds, ...photoIds, ...itemProductIds, ...pendingProductIds, ...valuesOnlyIds]);
  if (!loaded.success) return loaded;
  const reasons = reasonsOf(found?.data.mentions ?? [], new Set([...assembled.byMention.values()].flat()));
  return ok({ reasons, mentions: mentions.map((mention) => (mention.valuesOnly || mention.fixed ? mention : withCandidates(mention, [...new Set([...assembled.byMention.get(mention.request) ?? [], ...sameModelIds])], found?.data.mentions[named.indexOf(mention)]))), products: loaded.data,
    catalog: { searchMs: found?.data.durationMs ?? null, matchCount: found ? found.data.mentions.reduce((sum, entry) => sum + entry.matchCount, 0) : null, timedOut: found?.data.timedOut ?? false } });
}

/** The mention with its candidates, and which of them its name matched (the others came only by tags). */
function withCandidates(mention: ProductMention, candidateIds: readonly ProductId[], matches: MentionMatches | undefined): ProductMention {
  const byName = new Set((matches?.reasons ?? []).filter(({ nameScore }) => nameScore !== null).map(({ productId }) => productId));
  return { ...mention, candidateIds, nameMatchedIds: candidateIds.filter((id) => byName.has(id)) };
}

/** A store with no tags (or no read): the message is searched by name alone. The domain constant lives in products; orders application code may only import its type. */
const noVocabulary: TagVocabulary = { entries: [], timedOut: false };

/** The input with the store's tags, absent when it has none. */
export const withVocabulary = (input: ReadingInput, vocabulary: TagVocabulary): ReadingInput => (vocabulary.entries.length ? { ...input, tagVocabulary: vocabulary.entries } : input);

/** The store's tag vocabulary; a failed read is logged and gives an empty one, because the message can still be searched by name. */
async function readVocabulary(deps: RunReadingDependencies): Promise<TagVocabulary> {
  try {
    const read = await deps.findTagVocabulary();
    if (read.success) return read.data;
    log.warn({ event: "reader_tag_vocabulary_failed", code: read.error.code }, "reader_tag_vocabulary_failed");
  } catch (cause) {
    log.warn({ event: "reader_tag_vocabulary_failed", err: cause }, "reader_tag_vocabulary_failed");
  }
  return noVocabulary;
}

/** Why each text candidate that reached the resolution came, once per product (the first mention that found it): tag ids only. */
function reasonsOf(found: readonly MentionMatches[], candidates: ReadonlySet<ProductId>): readonly TraceCandidateReason[] {
  const seen = new Set<ProductId>();
  return found.flatMap(({ reasons }) => reasons).filter(({ productId }) => candidates.has(productId) && !seen.has(productId) && seen.add(productId))
    .map(({ productId, nameScore, tagIds }) => ({ productId, nameScore, tagIds: [...tagIds] }));
}

type Recorder = (stage: ReaderStage, result: Result<StageResult<unknown>, StageError>, input: StageInputSummary, output: StoredStageOutput | null) => void;

/**
 * The staged reading of one message, up to the checks: intent, extraction and resolution, with the confirming chain started together with the
 * primary extraction when an intent is high-risk. Model calls and the mention search are outside the transaction. A stage that fails is an error
 * (a retry decided by the handler); the confirming chain never fails the message: it only leaves its actions without a second opinion.
 */
export async function runReading(deps: RunReadingDependencies, context: ReadingContextData, photoProductIds: readonly ProductId[], signal: AbortSignal,
  started: Readonly<{ /** The store's tags when the caller already read them (a captioned photo reads them once for the cascade). Every stage and the search read it. */ vocabulary?: TagVocabulary;
    /** What the search of the message's photo answered; absent for a text. */ photo?: MessagePhoto;
    /** Only what the message is about is wanted: no request is extracted and no product resolved. */ intentOnly?: true }> = {}): Promise<Result<StartedReading, RunReadingError>> {
  const { stages } = deps;
  const photo = started.photo ?? null;
  const base = withPhoto(context.input, photo);
  // The store's tags are read before the intent, which reads from them what the shop sells; a text with nothing to read, or a read that fails, leaves the message searched by name.
  const vocabulary = started.vocabulary ?? (base.current.text === "" ? noVocabulary : await readVocabulary(deps));
  const input = withVocabulary(base, vocabulary);
  const records: StageRecord[] = [];
  const record: Recorder = (stage, result, summary, output) => {
    const call = result.success ? result.data.call : result.error.call;
    records.push({ call, stage, input: summary, output, errorCode: result.success ? null : result.error.code });
  };

  let read: IntentReading | null = null;
  /** Only «received» is read a second time; that reading failing leaves it unconfirmed and never fails the message. */
  async function readReception(answer: Reception): Promise<ReceptionReading> {
    if (answer !== "received") return { said: answer, confirmed: null };
    const confirmed = await stages.confirmReception(input, signal);
    record("reception", confirmed, inputSummary(base), confirmed.success ? maskStageOutput("reception", confirmed.data.value, []) : null);
    return { said: answer, confirmed: confirmed.success && confirmed.data.value === "received" };
  }
  const fail = (error: StageError | PersistenceError): Result<never, RunReadingError> => err({ ...error, records, intent: read });

  const intentResult = await stages.readIntent(input, "primary", signal);
  const addresses = intentResult.success ? intentResult.data.value.addresses : [];
  const taking = takingMaskOf(intentResult.success ? intentResult.data.value : null, context);
  record("intent", intentResult, inputSummary(base), intentResult.success ? maskStageOutput("intent", intentResult.data.value, addresses, taking) : null);
  if (!intentResult.success) return fail(intentResult.error);
  const empty: ReadingCatalog = { products: [], searchMs: null, matchCount: null, timedOut: false };
  const said = intentResult.data.value;
  read = said;
  /* Only a chat with an order that waits was asked; anything else in the answer is not a reception. */
  const reception = input.awaitsDelivery && said.reception ? await readReception(said.reception) : undefined;
  const heard = { ...(reception ? { reception } : {}), ...(input.asksInvoice && said.invoiceRequested ? { invoiceRequested: said.invoiceRequested } : {}) };
  // A caption of a product photo that the intent reads as a question may still carry values the shown product does not sell («¿la tienen en negro?»): the photo's
  // add is read for them. A reading the model returned unusable leaves that add unread (the shown product added with a doubt, as for any caption that cannot
  // be read); a transient failure is still an error the handler retries.
  const asPhotoAdd = said.kind === "no_intent" && said.reason === "question" && photoProductIds.length > 0;
  const intent: IntentReading = asPhotoAdd ? { kind: "requests", language: said.language, addresses: said.addresses,
    requests: [{ id: "R1" as RequestRef, kind: "add", quote: { source: "current", text: input.current.text } }] } : said;
  function photoIds(): readonly ProductId[] { return photo?.search.products.map(({ productId }) => productId) ?? []; }
  function sameModelIds(): readonly ProductId[] { return sameModelChoices(photo).map(({ product }) => product.productId); }
  /** The reading of the asked values alone: no request to extract, only the catalog's answer for each value. */
  async function askedOnly(intentRead: IntentReading, kept: Readonly<{ overflow: RequestRef | null; droppedIntents: number; droppedRequests: readonly RequestRef[]; quoteDrops: readonly QuoteDrop[] }>
    = { overflow: null, droppedIntents: 0, droppedRequests: [], quoteDrops: [] }): Promise<Result<StartedReading, RunReadingError>> {
    const searched = await searchMentions(deps, askedMentions(photo), input, photoProductIds, [], photoIds());
    if (!searched.success) return fail(searched.error);
    const resolved = searched.data.mentions.length ? await stages.chooseProducts(searched.data.mentions, searched.data.products, "primary", signal, hasPhotoResult(input)) : null;
    if (resolved) record("resolution", resolved, resolutionSummary(input, searched.data), resolved.success ? maskStageOutput("resolution", resolved.data.value, addresses, taking) : null);
    if (resolved && !resolved.success) return fail(resolved.error);
    return ok({ ...heard, primary: { intent: { kind: "requests", language: intentRead.language, addresses: intentRead.addresses, requests: [] }, said, intents: [], ...kept,
      chain: { requests: [], resolutions: resolved?.success ? resolved.data.value : [] }, catalog: { products: searched.data.products, ...searched.data.catalog } }, confirming: null, records });
  }
  const unread = (error: StageError | PersistenceError): Result<StartedReading, RunReadingError> => asPhotoAdd && error.code === "INVALID_AI_RESPONSE"
    ? ok({ ...heard, primary: { intent, intents: [], overflow: null, droppedIntents: 0, droppedRequests: [], quoteDrops: [], chain: null, catalog: empty, said }, confirming: null, records }) : fail(error);
  if (started.intentOnly) return ok({ ...heard, primary: { intent, intents: [], overflow: null, droppedIntents: 0, droppedRequests: [], quoteDrops: [], chain: null, catalog: empty }, confirming: null, records });
  // A value the caption asks and the product may not have is answered even when the intent leaves no request.
  if (intent.kind !== "requests" && asksValues(photo)) return askedOnly(intent);
  if (intent.kind !== "requests") return ok({ ...heard, primary: { intent, intents: [], overflow: null, droppedIntents: 0, droppedRequests: [], quoteDrops: [], chain: null, catalog: empty }, confirming: null, records });

  const overflow = intent.requests[maxReaderActions]?.id ?? null;
  const { kept, dropped } = verifyIntentQuotes(intent.requests.slice(0, maxReaderActions), input);
  const intents = kept;
  const droppedRequests = dropped.map(({ id }) => id);
  const intentDrops = dropped.map(({ kind }): QuoteDrop => ({ requestKind: kind, field: "intent" }));
  if (intents.length === 0 && asksValues(photo)) return askedOnly(intent, { overflow, droppedIntents: dropped.length, droppedRequests, quoteDrops: intentDrops });
  if (intents.length === 0) return ok({ ...heard, primary: { intent, intents, overflow, droppedIntents: dropped.length, droppedRequests, quoteDrops: intentDrops, chain: null, catalog: empty }, confirming: null, records });

  // The read of a question caption only checks the catalog (does the shown product sell the asked value?): an asked quantity («¿tienen 3?») or price is not an order.
  const extract = async (reading: Reading, extractSignal: AbortSignal) => {
    const result = await stages.extractRequests(input, intents, reading, extractSignal);
    return asPhotoAdd && result.success ? ok({ ...result.data, value: result.data.value.map((entry) => ({ ...entry, quantity: null, price: null })) }) : result;
  };
  const primaryExtraction = extract("primary", signal);
  const abort = new AbortController();
  const confirmSignal = deps.withAbort(signal, abort.signal);
  // An add can land on a line the order already has, where "one more" may be "set" or "only the price": with lines in the order it gets a second opinion.
  // A pending's quantity can be set or grown by an add or an answer with a number, so with pendings those get a second opinion too.
  const wantsConfirming = hasHighRiskIntent(intents) || (input.items.length > 0 && intents.some(({ kind }) => kind === "add"))
    || (input.pendings.length > 0 && intents.some(({ kind }) => kind === "add" || kind === "complete_pending"));
  // A stage without a confirming configuration reuses the primary result: the chain awaits it instead of calling the port again.
  const confirmingExtraction = wantsConfirming ? (stages.confirms.extraction ? extract("confirming", confirmSignal) : primaryExtraction) : null;

  const extracted = await primaryExtraction;
  const extractionSummary = inputSummary(input);
  record("extraction", extracted, extractionSummary, extracted.success ? maskStageOutput("extraction", extracted.data.value, addresses, taking) : null);
  if (!extracted.success) { abort.abort(); return unread(extracted.error); }

  const verified = verifyQuotes(extracted.data.value as readonly ExtractedRequest[], input);
  const extractionDrops = verified.flatMap(({ request }, index) => droppedFields((extracted.data.value as readonly ExtractedRequest[])[index]!, request).map((field): QuoteDrop => ({ requestKind: request.kind, field })));
  const { kept: unique, absorbed } = dedupeRequests(verified, input);
  const pick = listPickOf(intent, input, context.replyList ?? null);
  const requests = retargetPick(unique, pick);
  const mentions = pickedMentions([...askedMentions(photo), ...mentionsOf(requests, input, photoProductIds), ...sameModelMentions(requests, photo)], requests, pick);
  const known = [...photoProductIds, ...photoIds(), ...input.items.flatMap(({ productId }) => (productId ? [productId] : [])), ...input.pendings.flatMap(({ productIds }) => productIds), ...(pick ? [pick.productId] : [])];
  const noSearch = async (): Promise<Result<Searched, PersistenceError>> => {
    const loaded = await loadProducts(deps, known);
    return loaded.success ? ok({ mentions: [], reasons: [], products: loaded.data, catalog: { searchMs: null, matchCount: null, timedOut: false } }) : loaded;
  };
  const searched = mentions.length ? await searchMentions(deps, mentions, input, photoProductIds, sameModelIds(), photoIds()) : await noSearch();
  if (!searched.success) { abort.abort(); return unread(searched.error); }
  const resolved = searched.data.mentions.length ? await stages.chooseProducts(searched.data.mentions, searched.data.products, "primary", signal, hasPhotoResult(input)) : null;
  if (resolved) record("resolution", resolved, resolutionSummary(input, searched.data), resolved.success ? maskStageOutput("resolution", resolved.data.value, addresses, taking) : null);
  if (resolved && !resolved.success) { abort.abort(); return unread(resolved.error); }
  const resolutions = pickedResolutions(resolved?.success ? resolved.data.value : [], requests, pick);
  const chain: ChainResult = { requests, resolutions, absorbed };
  const primary: PrimaryReading = { intent, intents, overflow, droppedIntents: dropped.length, ...(asPhotoAdd ? { questionCaption: true as const, said } : {}), droppedRequests, quoteDrops: [...intentDrops, ...extractionDrops], chain, catalog: { products: searched.data.products, ...searched.data.catalog } };

  const confirming: ConfirmingChain | null = confirmingExtraction ? {
    abort: () => abort.abort(),
    result: confirmChain(deps, stages, input, confirmingExtraction, chain, searched.data, photoProductIds, photo, confirmSignal, addresses, taking, record, pick),
  } : null;
  return ok({ ...heard, primary, confirming, records });
}

function resolutionSummary(input: ReadingInput, searched: Searched): StageInputSummary {
  return inputSummary(input, { productIds: searched.products.map(({ productId }) => productId), productNames: searched.products.map(({ name }) => name),
    candidateIds: searched.mentions.flatMap(({ candidateIds }) => candidateIds ?? []), candidateReasons: searched.reasons });
}

/**
 * The confirming chain: its extraction (the stage's confirming configuration, or the primary result when it has none) and, for the mentions the
 * primary did not search, one more search and resolution. A mention the primary already resolved the same way reuses the primary resolution.
 */
async function confirmChain(deps: RunReadingDependencies, stages: ReaderStages, input: ReadingInput, extraction: Promise<Result<StageResult<readonly ExtractedRequest[]>, StageError>>,
  primary: ChainResult, primarySearch: Searched, photoProductIds: readonly ProductId[], photo: MessagePhoto | null, signal: AbortSignal, addresses: readonly AddressSpan[], taking: TakingMask, record: Recorder, pick: ListPick | null): Promise<ChainResult | null> {
  try {
    const extracted = await extraction;
    if (extracted.success && extracted.data.call.reading === "confirming") record("extraction", extracted, inputSummary(input), maskStageOutput("extraction", extracted.data.value, addresses, taking));
    else if (!extracted.success) { record("extraction", extracted, inputSummary(input), null); return null; }
    const { kept: unique, absorbed } = dedupeRequests(verifyQuotes(extracted.data.value as readonly ExtractedRequest[], input), input);
    const requests = retargetPick(unique, pick);
    const mentions = pickedMentions([...askedMentions(photo), ...mentionsOf(requests, input, photoProductIds), ...sameModelMentions(requests, photo)], requests, pick);
    const fresh = mentions.filter((mention) => !primarySearch.mentions.some((known) => sameMention(known, mention)));
    const reused = primary.resolutions.filter((resolution) => mentions.some((mention) => mention.request === resolution.request && !fresh.includes(mention)));
    if (fresh.length === 0) return { requests, resolutions: pickedResolutions(reused, requests, pick), absorbed };
    const searched = await searchMentions(deps, fresh, input, photoProductIds, sameModelChoices(photo).map(({ product }) => product.productId));
    if (!searched.success || signal.aborted) return null;
    const resolved = await stages.chooseProducts(searched.data.mentions, [...searched.data.products, ...primarySearch.products], "confirming", signal, hasPhotoResult(input));
    record("resolution", resolved, resolutionSummary(input, searched.data), resolved.success ? maskStageOutput("resolution", resolved.data.value, addresses, taking) : null);
    return resolved.success ? { requests, resolutions: pickedResolutions([...reused, ...resolved.data.value], requests, pick), absorbed } : null;
  } catch (cause) {
    log.warn({ event: "reader_confirming_chain_failed", err: cause }, "reader_confirming_chain_failed");
    return null;
  }
}

/** The stage records of a reading as the trace stores them; a stage that never ran leaves no record. */
export const traceStagesOf = (records: readonly StageRecord[]): readonly TraceStage[] =>
  records.flatMap(({ call, input, output, errorCode }) => (call ? [{ call, input, output, errorCode }] : []));

export type { RequestRef };
