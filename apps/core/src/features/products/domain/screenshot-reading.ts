import type { ProductId } from "@core/src/features/products/domain/product";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

/** A box inside the image in 0–1 coordinates, from the top left corner. */
export type CropBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/** What the locator answered about a screenshot. */
export type ProductLocation =
  | Readonly<{ kind: "located"; box: CropBox; tags: readonly TaxonomyId[] }>
  | Readonly<{ kind: "several" }>
  | Readonly<{ kind: "nothing_stands_out" }>
  | Readonly<{ kind: "not_product" }>;

export type CandidateSource = "image" | "tags_name" | "recent" | "asked";

/** Why one product reached the final choice. */
export type ScreenshotCandidate = Readonly<{
  productId: ProductId;
  sources: readonly [CandidateSource, ...CandidateSource[]];
  imageDistance: number | null;
  nameScore: number | null;
  tagMatches: number;
}>;

/** The chooser's answer as it came, before the confidence threshold. */
export type ScreenshotChoice =
  | Readonly<{ kind: "product"; productId: ProductId; confidence: MatchConfidence }>
  | Readonly<{ kind: "between"; productIds: readonly [ProductId, ProductId, ...ProductId[]] }>
  | Readonly<{ kind: "none" }>;

/** What the cascade reports to orders about one screenshot read. */
export type ScreenshotReading = Readonly<{
  /** Null when the locator gave no usable answer. */
  location: ProductLocation | null;
  candidates: readonly ScreenshotCandidate[];
  /** Null when the chooser was not called. */
  choice: ScreenshotChoice | null;
  calls: readonly ModelCallSummary[];
  durationMs: number;
}>;

/** A box inside the image: every side in 0–1 with a positive area. Anything else is an invalid locator answer. */
export function parseCropBox(raw: Readonly<{ x: number; y: number; width: number; height: number }>): CropBox | null {
  const { x, y, width, height } = raw;
  const finite = [x, y, width, height].every(Number.isFinite);
  const inside = x >= 0 && y >= 0 && x <= 1 && y <= 1 && x + width <= 1 + EDGE_TOLERANCE && y + height <= 1 + EDGE_TOLERANCE;
  if (!finite || !inside || width <= 0 || height <= 0) return null;
  return { x, y, width: Math.min(width, 1 - x), height: Math.min(height, 1 - y) };
}

/** A model's coordinates overshoot the edge by rounding; a box that overshoots by less than this is clamped, not rejected. */
const EDGE_TOLERANCE = 0.02;

/** The products of the recent photos of other chats come first, but only this many, so they never crowd out the search. */
export const MAX_RECENT_CANDIDATES = 2;
/** The places kept for the products of the asked looks while there are any. */
export const RESERVED_ASKED_CANDIDATES = 2;

export type CandidateInputs = Readonly<{
  /** Products other chats added by photo lately, newest first and already filtered to offered products. */
  recent: readonly ProductId[];
  /** The nearest products to the crop, closest first. */
  image: readonly Readonly<{ productId: ProductId; distance: number }>[];
  /** The tags and name search, best first. */
  tagsName: readonly Readonly<{ productId: ProductId; nameScore: number | null; tagIds: readonly TaxonomyId[] }>[];
  /** The products found by the looks the buyer asked, best first: up to two places are theirs. */
  asked?: readonly Readonly<{ productId: ProductId; nameScore: number | null; tagIds: readonly TaxonomyId[] }>[];
  limit: number;
}>;

/** The final candidates: at most two recent products, then image and tags+name alternating by rank (image first) up to `limit`, keeping up to two places for the products of the asked looks. Each keeps every source that brought it. */
export function assembleScreenshotCandidates({ recent, image, tagsName, asked = [], limit }: CandidateInputs): readonly ScreenshotCandidate[] {
  const sources = new Map<ProductId, CandidateSource[]>();
  const note = (productId: ProductId, source: CandidateSource) => {
    const known = sources.get(productId);
    if (!known) sources.set(productId, [source]);
    else if (!known.includes(source)) known.push(source);
  };
  recent.forEach((productId) => note(productId, "recent"));
  image.forEach(({ productId }) => note(productId, "image"));
  tagsName.forEach(({ productId }) => note(productId, "tags_name"));
  asked.forEach(({ productId }) => note(productId, "asked"));
  const order: ProductId[] = [];
  const take = (productId: ProductId, cap = limit) => { if (order.length < cap && !order.includes(productId)) order.push(productId); };
  const alternate = (cap: number) => {
    for (let rank = 0; rank < Math.max(image.length, tagsName.length) && order.length < cap; rank++) {
      if (image[rank]) take(image[rank]!.productId, cap);
      if (tagsName[rank]) take(tagsName[rank]!.productId, cap);
    }
  };
  recent.slice(0, MAX_RECENT_CANDIDATES).forEach((productId) => take(productId));
  const reserved = Math.min(RESERVED_ASKED_CANDIDATES, new Set(asked.map(({ productId }) => productId).filter((id) => !order.includes(id))).size);
  alternate(limit - reserved);
  asked.forEach(({ productId }) => take(productId));
  alternate(limit);
  return order.map((productId): ScreenshotCandidate => {
    const fromImage = image.find((candidate) => candidate.productId === productId);
    const fromTags = tagsName.find((candidate) => candidate.productId === productId) ?? asked.find((candidate) => candidate.productId === productId);
    return { productId, sources: sources.get(productId) as unknown as ScreenshotCandidate["sources"], imageDistance: fromImage?.distance ?? null,
      nameScore: fromTags?.nameScore ?? null, tagMatches: fromTags?.tagIds.length ?? 0 };
  });
}

export const MIN_DOUBT_PRODUCTS = 2;
export const MAX_DOUBT_PRODUCTS = 4;

export type ScreenshotAcceptance =
  | Readonly<{ kind: "found"; productId: ProductId; confidence: MatchConfidence }>
  | Readonly<{ kind: "between"; productIds: readonly [ProductId, ProductId, ...ProductId[]] }>
  | Readonly<{ kind: "rejected"; reason: "no_visual_match" | "low_confidence" }>;

/** What the chooser's answer means: a candidate at the minimum confidence is found, under it low confidence; a doubt is two to four distinct candidates; anything else is no match. */
export function acceptScreenshotChoice(choice: ScreenshotChoice, candidates: readonly ProductId[], minConfidence: MatchConfidence): ScreenshotAcceptance {
  if (choice.kind === "none") return { kind: "rejected", reason: "no_visual_match" };
  if (choice.kind === "product") {
    if (!candidates.includes(choice.productId)) return { kind: "rejected", reason: "no_visual_match" };
    return choice.confidence >= minConfidence ? { kind: "found", productId: choice.productId, confidence: choice.confidence } : { kind: "rejected", reason: "low_confidence" };
  }
  const distinct = [...new Set(choice.productIds)];
  const [first, second, ...rest] = distinct;
  if (distinct.length < MIN_DOUBT_PRODUCTS || distinct.length > MAX_DOUBT_PRODUCTS || !distinct.every((id) => candidates.includes(id))) return { kind: "rejected", reason: "no_visual_match" };
  return { kind: "between", productIds: [first!, second!, ...rest] };
}
