import type { ProductId } from "@core/src/features/products/domain/product";
import type { MatchConfidence } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { TaxonomyId } from "@core/src/features/products/domain/product-tags";

/** A box inside the image in 0–1 coordinates, from the top left corner; the rules that validate it come with the locator. */
export type CropBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/** What the locator answered about a screenshot. */
export type ProductLocation =
  | Readonly<{ kind: "located"; box: CropBox; tags: readonly TaxonomyId[] }>
  | Readonly<{ kind: "several" }>
  | Readonly<{ kind: "nothing_stands_out" }>
  | Readonly<{ kind: "not_product" }>;

export type CandidateSource = "image" | "tags_name" | "recent";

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
  location: ProductLocation;
  candidates: readonly ScreenshotCandidate[];
  /** Null when the chooser was not called. */
  choice: ScreenshotChoice | null;
  calls: readonly ModelCallSummary[];
  durationMs: number;
}>;
