import { err, ok } from "@shared/functional";
import { log } from "@core/src/shared/infrastructure/logger";
import type { Result } from "@shared/result";
import type { ImageReadError } from "@core/src/shared/images";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import {
  emptyPhotoSearch, parsePhotoDescription, verifyAskedValues, MAX_SEARCH_PRODUCTS, SAME_MODEL_MIN_PROBABILITY,
  type AskedValue, type PhotoSearch, type PhotoSearchProduct, type RecentText,
} from "@core/src/features/products/domain/photo-search";
import {
  acceptScreenshotChoice, assembleScreenshotCandidates,
  type CandidateSource, type CropBox, type ScreenshotAcceptance, type ProductLocation, type ScreenshotCandidate, type ScreenshotChoice, type ScreenshotReading,
} from "@core/src/features/products/domain/screenshot-reading";
import type { MentionCandidates, MentionQuery } from "@core/src/features/products/application/find-mention-candidates";
import type { TagVocabularyEntry } from "@core/src/features/products/domain/product-tags";
import type { TagVocabulary } from "@core/src/features/products/application/find-tag-vocabulary";
import type { ReadQrCodes } from "@core/src/shared/images/infrastructure/qr-code-reader";
import type { EmbedImage } from "@core/src/features/products/application/index-product-photos";
import {
  selectProductCode,
  type CatalogItem, type ChooserUsage, type EmbeddingModel, type EmbeddingVector, type ImageBytes, type MatchConfidence, type VariantQrCode, type VisualCandidate,
} from "@core/src/features/products/domain/image-identification";

/** A sellable variant read from its QR code, with the product it belongs to. */
export type IdentifiedItem = CatalogItem & Readonly<{ productId: ProductId }>;

/** What the cascade is asked about one image. The caption says where to look, the recent products and the vocabulary help it find the product. */
export type IdentifyInput = Readonly<{
  image: ImageBytes;
  caption: string | null;
  /** Products another chat of the company added by photo in the last minutes; they never choose by themselves. */
  recentProductIds: readonly ProductId[];
  /** The store's tags, read once by orders and shared with the caption's reading. */
  vocabulary: TagVocabulary;
  /** The recent chat, oldest first; the locator reads its last messages to know what the buyer asks. */
  recentMessages: readonly RecentText[];
  /** Also ask whether the photo is a payment screenshot; only for a message read with automatic replies on. */
  asksPayment?: true;
}>;

export type PaymentScreenshot = "yes" | "no" | "unsure";

// A visual hit names only the product: the variant is chosen later by the single variant authority (`resolveVariant`).
export type ImageIdentification = IdentificationAnswer & Readonly<{ search: PhotoSearch;
  /** Read only of a photo of another matter, when asked. */
  paymentScreenshot?: PaymentScreenshot }>;

type IdentificationAnswer =
  | Readonly<{ kind: "found"; method: "qr"; items: readonly IdentifiedItem[]; unknownCodes: readonly VariantQrCode[] }>
  // `usage` is what the chooser's model call used; absent when the provider reports none. It is also reported on a miss or a non-product once the chooser ran.
  | Readonly<{ kind: "found"; method: "visual"; productId: ProductId; confidence: MatchConfidence; candidates: number; usage?: ChooserUsage; reading?: ScreenshotReading } & VisualDistances>
  // The screenshot pipeline's doubt: two to four products the final choice could not tell apart.
  | Readonly<{ kind: "between"; productIds: readonly [ProductId, ProductId, ...ProductId[]]; reading?: ScreenshotReading }>
  | Readonly<{ kind: "not_found"; reason: IdentificationMissReason; usage?: ChooserUsage; reading?: ScreenshotReading | null } & Partial<VisualDistances>>
  // Non-product QR codes only, or a photo that does not show a product: no purchase intent.
  | Readonly<{ kind: "not_product"; usage?: ChooserUsage; reading?: ScreenshotReading | null } & Partial<VisualDistances>>;

// Cosine distances only for logs: measure hits vs non-product images before choosing a threshold.
export type VisualDistances = Readonly<{ topDistance: number; chosenDistance?: number; chosenPhotoPosition?: number }>;

export type IdentificationMissReason =
  | "unreadable_image"          // QR step could not decode the image; visual is not attempted
  | "unknown_qr_codes"          // product QR present but no sellable variant (other company, deleted)
  | "visual_search_disabled"
  | "no_indexed_products"
  | "no_visual_match"           // model answered none
  | "low_confidence"
  | "several_products"          // the locator saw several products, or none standing out: hand off to the seller
  | "invalid_answer";           // the locator's answer was invalid after its retry

export type IdentifyProductsError = Readonly<{
  code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "QR_READER_UNAVAILABLE"
    | "EMBEDDER_UNAVAILABLE" | "INVALID_EMBEDDING" | "PRODUCT_LOCATOR_UNAVAILABLE" | "PRODUCT_MATCHER_UNAVAILABLE";
  message: string;
}>;

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;

type LocatorFailure = Readonly<{ code: "PRODUCT_LOCATOR_UNAVAILABLE" | "INVALID_LOCATOR_RESPONSE"; call: ModelCallSummary | null; message: string }>;
type MatcherFailure = Readonly<{ code: "PRODUCT_MATCHER_UNAVAILABLE" | "INVALID_MATCHER_RESPONSE"; call: ModelCallSummary | null; message: string }>;

/** What the locator says of the photo besides where the product is, as it answered: the application cleans and verifies it. */
export type PhotoNotes = Readonly<{ seen: string; askedValues: readonly AskedValue[]; otherMatter: boolean; paymentScreenshot?: PaymentScreenshot }>;

export type LocateProduct = (input: Readonly<{ image: ImageBytes; caption: string | null; vocabulary: readonly TagVocabularyEntry[]; recentMessages: readonly RecentText[]; asksPayment?: true }>, signal?: AbortSignal) =>
  Promise<Result<Readonly<{ location: ProductLocation; notes: PhotoNotes; call: ModelCallSummary }>, LocatorFailure>>;

/** The chooser's answer about one candidate: how probably it is the photo's model apart from the options of the asked values, and which of those values its photo shows. */
export type CandidateModel = Readonly<{ productId: ProductId; probability: MatchConfidence; shows: readonly number[] }>;

/** `crop` is the located product; `brightened` is its copy with the contrast stretched when the crop is dim. */
export type ChooseProduct = (input: Readonly<{ crop: ImageBytes; brightened: ImageBytes | null; whole: ImageBytes; caption: string | null;
  askedValues: readonly AskedValue[];
  candidates: readonly Readonly<{ productId: ProductId; image: ImageBytes }>[] }>, signal?: AbortSignal) =>
  Promise<Result<Readonly<{ choice: ScreenshotChoice; sameModels: readonly CandidateModel[]; call: ModelCallSummary }>, MatcherFailure>>;

export type VisualSearch = Readonly<{
  model: EmbeddingModel;
  /** The nearest products to the crop's embedding. */
  imageCandidates: number;
  /** The cap of the candidates the final choice sees. */
  finalCandidates: number;
  minConfidence: MatchConfidence;
  /** How much of the recent chat the locator reads: the last messages, each cut to this many characters. */
  contextMessages: number;
  contextChars: number;
  embedImage: EmbedImage;
  /** A dark or washed-out photo with its contrast stretched, or null for a clear one. */
  brightenDimPhoto: (image: ImageBytes) => Promise<ImageBytes | null>;
  /** The photo band of a post or chat screenshot, or null for any other image; the locator then looks inside it, not at the app screen around it. */
  cropPostPhoto: (image: ImageBytes) => Promise<ImageBytes | null>;
  cropImage: (image: ImageBytes, box: CropBox) => Promise<Result<ImageBytes, Readonly<{ code: "INVALID_BOX"; message: string }>>>;
  hasIndexedProducts: (model: EmbeddingModel) => Promise<Result<boolean, PersistenceError>>;
  findNearestProductImages: (vector: EmbeddingVector, model: EmbeddingModel, limit: number) =>
    Promise<Result<readonly VisualCandidate[], PersistenceError>>;
  /** The company of the running work, for the log. */
  companyId: () => string;
  findMentionCandidates: (mentions: readonly MentionQuery[]) => Promise<Result<MentionCandidates, PersistenceError>>;
  /** The first photo of each of these products that is offered; the others are missing from the map. */
  findFirstPhotos: (ids: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, ImageId>, PersistenceError>>;
  readImage: (imageId: ImageId) => Promise<Result<ImageBytes, ImageReadError>>;
  locateProduct: LocateProduct;
  chooseProduct: ChooseProduct;
}>;

export type IdentifyProductsDependencies = Readonly<{
  readQrCodes: ReadQrCodes;
  findVariantsByCodes: (codes: readonly VariantQrCode[]) => Promise<Result<readonly (IdentifiedItem & { qrCode: VariantQrCode })[], PersistenceError>>;
  visual: VisualSearch | null; // null = not configured
}>;

type Identified = Result<ImageIdentification, IdentifyProductsError>;
const notFound = (reason: IdentificationMissReason, extra: Readonly<{ reading?: ScreenshotReading; usage?: ChooserUsage }> = {}, search: PhotoSearch = emptyPhotoSearch("not_found")): Identified =>
  ok({ kind: "not_found", reason, ...extra, search });

/** Cascade: printed QR first; the screenshot pipeline only when the image carries no QR code at all. */
export async function identifyProductsInImage(input: IdentifyInput, deps: IdentifyProductsDependencies, signal?: AbortSignal): Promise<Identified> {
  const { image } = input;
  const decoded = await deps.readQrCodes(image);
  // Una imagen ilegible se omite: reintentar no cambia el resultado.
  if (!decoded.success) return decoded.error.code === "QR_READER_UNAVAILABLE" ? err({ code: decoded.error.code, message: decoded.error.message }) : notFound("unreadable_image");
  const selection = selectProductCode(decoded.data);
  if (selection.kind === "skip" && selection.reason === "unrecognized_qr_code") return ok({ kind: "not_product", search: emptyPhotoSearch("not_product") }); // wallet QR codes, URLs; visual is not attempted
  if (selection.kind === "skip") return deps.visual ? readScreenshot(input, deps.visual, signal) : notFound("visual_search_disabled");
  const variants = await deps.findVariantsByCodes(selection.codes);
  if (!variants.success) return variants;
  if (!variants.data.length) return notFound("unknown_qr_codes");
  const known = new Set<string>(variants.data.map((variant) => variant.qrCode));
  return ok({ kind: "found", method: "qr", items: variants.data, unknownCodes: selection.codes.filter((code) => !known.has(code)), search: qrSearch(variants.data) });
}

const qrSearch = (items: readonly IdentifiedItem[]): PhotoSearch => ({ ...emptyPhotoSearch("found"),
  products: [...new Set(items.map(({ productId }) => productId))].slice(0, MAX_SEARCH_PRODUCTS).map((productId) => ({ productId, role: "shown" as const, confidence: null, shows: [] })) });

const sumUsage = (calls: readonly ModelCallSummary[]): ChooserUsage | undefined => {
  const used = calls.flatMap(({ usage }) => usage ? [usage] : []);
  return used.length ? { inputTokens: used.reduce((sum, { inputTokens }) => sum + inputTokens, 0), outputTokens: used.reduce((sum, { outputTokens }) => sum + outputTokens, 0) } : undefined;
};

/** Locate the product, cut it out, gather candidates from the image, the tags and name, and the recent photos, then let the chooser decide. */
async function readScreenshot(input: IdentifyInput, visual: VisualSearch, signal?: AbortSignal): Promise<Identified> {
  const started = performance.now();
  const run: ScreenshotRun = { calls: [], gated: false, unverifiedValues: 0 };
  const identified = await readScreenshotSteps(input, visual, run, started, signal);
  // One entry per screenshot that went past the gates and got an answer; a provider outage is an error that the message retries, and logs nothing here.
  if (identified.success && run.gated) logScreenshotRead(visual.companyId(), identified.data, run, Math.round(performance.now() - started));
  return identified;
}

/** What the steps leave for the log: the model calls so far, and whether the gates (visual search configured, some product indexed) let the screenshot in. */
type ScreenshotRun = { calls: ModelCallSummary[]; gated: boolean; unverifiedValues: number };

function logScreenshotRead(companyId: string, identified: ImageIdentification, { calls, unverifiedValues }: ScreenshotRun, durationMs: number) {
  const { search } = identified;
  const reading = identified.kind === "found" && identified.method === "qr" ? null : identified.reading ?? null;
  const costs = calls.map(({ costUsd }) => costUsd);
  const sources = (source: CandidateSource) => reading?.candidates.filter((candidate) => candidate.sources.includes(source)).length ?? 0;
  log.info({ event: "product_visual_match_completed", companyId, result: identified.kind, reason: identified.kind === "not_found" ? identified.reason : undefined,
    location: reading?.location?.kind ?? null, candidates: reading?.candidates.length ?? 0, imageCandidates: sources("image"), tagNameCandidates: sources("tags_name"), recentCandidates: sources("recent"), askedCandidates: sources("asked"),
    described: search.seen !== null, askedValues: search.askedValues.length, unverifiedValues, sameModelProducts: search.products.filter(({ role }) => role === "same_model").length, otherMatter: search.otherMatter,
    choice: reading?.choice?.kind ?? null, confidence: reading?.choice?.kind === "product" ? reading.choice.confidence : undefined,
    topDistance: "topDistance" in identified ? identified.topDistance : undefined, modelCalls: calls.length,
    costUsd: costs.length && costs.every((cost): cost is number => cost !== null) ? costs.reduce((sum, cost) => sum + cost, 0) : null, durationMs }, "product_visual_match_completed");
}

async function readScreenshotSteps(input: IdentifyInput, visual: VisualSearch, run: ScreenshotRun, started: number, signal?: AbortSignal): Promise<Identified> {
  // Cheap check first: without indexed products, every model call would be wasted.
  const indexed = await visual.hasIndexedProducts(visual.model);
  if (!indexed.success) return indexed;
  if (!indexed.data) return notFound("no_indexed_products");
  run.gated = true;
  const { calls } = run;
  const reading = (location: ProductLocation | null, candidates: readonly ScreenshotCandidate[] = [], choice: ScreenshotChoice | null = null): ScreenshotReading =>
    ({ location, candidates, choice, calls: [...calls], durationMs: Math.round(performance.now() - started) });

  // A screenshot of a post or chat is cut to its photo first, so the app screen around it neither distracts the locator nor pulls other products into the search.
  const working = await visual.cropPostPhoto(input.image) ?? input.image;
  const recentMessages = input.recentMessages.slice(-visual.contextMessages).map(({ from, text }) => ({ from, text: text.slice(0, visual.contextChars) }));
  const located = await visual.locateProduct({ image: working, caption: input.caption, vocabulary: input.vocabulary.entries, recentMessages, ...(input.asksPayment ? { asksPayment: true as const } : {}) }, signal);
  if (!located.success) {
    if (located.error.call) calls.push(located.error.call);
    if (located.error.code === "PRODUCT_LOCATOR_UNAVAILABLE") return err({ code: located.error.code, message: located.error.message });
    log.warn({ event: "product_locator_invalid_answer", errorCode: located.error.code }, "product_locator_invalid_answer");
    // The reading without a location keeps the failed call, so the case and the trace show the failure and its cost.
    return notFound("invalid_answer", { reading: reading(null), ...usageOf(calls) });
  }
  calls.push(located.data.call);
  const { location, notes } = located.data;
  const askedValues = verifyAskedValues(notes.askedValues, input.caption);
  run.unverifiedValues = Math.max(0, notes.askedValues.length - askedValues.length);
  const searched = (result: PhotoSearch["result"], products: readonly PhotoSearchProduct[] = []): PhotoSearch =>
    ({ result, seen: parsePhotoDescription(notes.seen), askedValues, products, otherMatter: result === "not_product" && notes.otherMatter });
  if (location.kind === "not_product") {
    const { paymentScreenshot } = notes;
    return ok({ kind: "not_product", reading: reading(location), ...usageOf(calls), search: searched("not_product"), ...(notes.otherMatter && paymentScreenshot ? { paymentScreenshot } : {}) });
  }
  if (location.kind !== "located") return notFound("several_products", { reading: reading(location), ...usageOf(calls) }, searched("several"));
  const miss = (reason: IdentificationMissReason, extra: Parameters<typeof notFound>[1], products: readonly PhotoSearchProduct[] = []) => notFound(reason, extra, searched("not_found", products));

  const cropped = await visual.cropImage(working, location.box);
  if (!cropped.success) {
    log.warn({ event: "product_crop_invalid_box", companyId: visual.companyId(), errorCode: cropped.error.code }, "product_crop_invalid_box");
    return miss("invalid_answer", { reading: reading(location), ...usageOf(calls) });
  }
  const brightened = await visual.brightenDimPhoto(cropped.data);
  const [vector, mentions] = await Promise.all([
    visual.embedImage(brightened ?? cropped.data),
    // The caption, then each value the photo does not show, so a product with it reaches the choice. The tags only widen it when the photo contradicts the value.
    visual.findMentionCandidates([{ words: input.caption ?? "", tagIds: location.tags }, ...askedValues.filter(({ inPhoto }) => inPhoto !== "yes").map(({ value, inPhoto }) => ({ words: value, tagIds: inPhoto === "no" ? location.tags : [] }))]),
  ]);
  if (!vector.success) return vector;
  if (!mentions.success) return mentions;
  const nearest = await visual.findNearestProductImages(vector.data, visual.model, visual.imageCandidates);
  if (!nearest.success) return nearest;
  const tagsName = mentions.data.mentions[0]?.reasons ?? [];
  const asked = interleave(mentions.data.mentions.slice(1).map(({ reasons }) => reasons));
  const photos = await visual.findFirstPhotos([...new Set([...input.recentProductIds, ...[...tagsName, ...asked].map(({ productId }) => productId)])]);
  if (!photos.success) return photos;
  // A recent product that is no longer offered has no first photo and drops out here.
  const candidates = assembleScreenshotCandidates({ recent: input.recentProductIds.filter((id) => photos.data.has(id)), image: nearest.data, tagsName, asked, limit: visual.finalCandidates });
  const photoOf = (productId: ProductId) => nearest.data.find((candidate) => candidate.productId === productId)?.imageId ?? photos.data.get(productId);
  const read = await Promise.all(candidates.map(async (candidate) => {
    const imageId = photoOf(candidate.productId);
    return { candidate, image: imageId ? await visual.readImage(imageId) : null };
  }));
  const failed = read.find(({ image }) => image && !image.success && image.error.code !== "IMAGE_NOT_FOUND");
  if (failed?.image && !failed.image.success) return err({ code: failed.image.error.code as "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE", message: failed.image.error.message });
  // A photo deleted after indexing, or a product without one, only drops that candidate.
  const available = read.flatMap(({ candidate, image }) => image?.success ? [{ candidate, image: image.data }] : []);
  if (!available.length) return miss("no_indexed_products", { reading: reading(location), ...usageOf(calls) });
  const shown = available.map(({ candidate }) => candidate);

  const chosen = await visual.chooseProduct({ crop: cropped.data, brightened, whole: input.image, caption: input.caption, askedValues,
    candidates: available.map(({ candidate, image }) => ({ productId: candidate.productId, image })) }, signal);
  if (!chosen.success) {
    if (chosen.error.call) calls.push(chosen.error.call);
    if (chosen.error.code === "PRODUCT_MATCHER_UNAVAILABLE") return err({ code: chosen.error.code, message: chosen.error.message });
    log.warn({ event: "product_chooser_invalid_answer", errorCode: chosen.error.code }, "product_chooser_invalid_answer");
    // A failed choice is no answer of none: it stays apart from a real miss in the log, the trace and the case.
    return miss("invalid_answer", { reading: reading(location, shown), ...usageOf(calls) });
  }
  calls.push(chosen.data.call);
  const { choice, sameModels } = chosen.data;
  const finalReading = reading(location, shown, choice);
  const accepted = acceptScreenshotChoice(choice, shown.map(({ productId }) => productId), visual.minConfidence);
  const distances = distancesOf(nearest.data, choice.kind === "product" ? choice.productId : null);
  const usage = usageOf(calls);
  const products = searchProducts(accepted, sameModels, shown);
  if (accepted.kind === "between") return ok({ kind: "between", productIds: accepted.productIds, reading: finalReading, search: searched("between", products) });
  if (accepted.kind === "rejected") return miss(accepted.reason, { reading: finalReading, ...distances, ...usage }, products);
  return ok({ kind: "found", method: "visual", productId: accepted.productId, confidence: accepted.confidence, candidates: shown.length, reading: finalReading, ...distances, ...usage, search: searched("found", products) });
}

/** The accepted product, then the other candidates that may be the same model (or that the doubt is between), most probable first. */
function searchProducts(accepted: ScreenshotAcceptance, sameModels: readonly CandidateModel[], shown: readonly ScreenshotCandidate[]): readonly PhotoSearchProduct[] {
  const answerOf = (productId: ProductId) => sameModels.find((model) => model.productId === productId);
  const doubtful: readonly ProductId[] = accepted.kind === "between" ? accepted.productIds : [];
  const others = shown.map(({ productId }) => productId)
    .filter((id) => !(accepted.kind === "found" && id === accepted.productId) && (doubtful.includes(id) || (answerOf(id)?.probability ?? 0) >= SAME_MODEL_MIN_PROBABILITY))
    .map((productId): PhotoSearchProduct => ({ productId, role: "same_model", confidence: answerOf(productId)?.probability ?? (0 as MatchConfidence), shows: answerOf(productId)?.shows ?? [] }))
    .sort((left, right) => right.confidence! - left.confidence!);
  const found: PhotoSearchProduct[] = accepted.kind === "found" ? [{ productId: accepted.productId, role: "shown", confidence: accepted.confidence, shows: answerOf(accepted.productId)?.shows ?? [] }] : [];
  return [...found, ...others].slice(0, MAX_SEARCH_PRODUCTS);
}

/** The lists of the asked values taken in turn by rank, so a second value is not crowded out by the first. */
function interleave<T>(lists: readonly (readonly T[])[]): readonly T[] {
  return Array.from({ length: Math.max(0, ...lists.map(({ length }) => length)) }, (_, rank) => lists.flatMap((list) => list[rank] ? [list[rank]!] : [])).flat();
}

const usageOf = (calls: readonly ModelCallSummary[]) => { const usage = sumUsage(calls); return usage ? { usage } : {}; };

/** The farthest cosine distance: the crop had no image candidate (a product reached the choice by its tags, name or recent photo only). */
const NO_IMAGE_CANDIDATE_DISTANCE = 2;

/** The distances the logs compare hits and misses by: the crop's closest image candidate and the chosen product's photo. */
function distancesOf(nearest: readonly VisualCandidate[], chosenId: ProductId | null): VisualDistances {
  const chosen = nearest.find(({ productId }) => productId === chosenId);
  return { topDistance: nearest.length ? Math.min(...nearest.map(({ distance }) => distance)) : NO_IMAGE_CANDIDATE_DISTANCE, ...(chosen && { chosenDistance: chosen.distance, chosenPhotoPosition: chosen.position }) };
}
