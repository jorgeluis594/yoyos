# Catalog tags and screenshot identification: technical design

**Status:** draft with open questions (one, section 17). Based on [etiquetar-el-catalogo-con-ia-e-identific.md](etiquetar-el-catalogo-con-ia-e-identific.md). Base: branch `etiquetar-el-catalogo-con-ia-e-identific` at `6a03b0c3`.

## 1. Technical goal

Products gets hidden tags (one taxonomy category plus attribute values) chosen by a model from a closed, versioned Spanish taxonomy kept in the repository. It tags in a background job after a product save that changes the name or the photos, plus once in a batch for every existing product. The reader's extraction stage translates buyer words into the store's own tags, and the catalog search adds tag matches to name similarity. The photo cascade replaces its visual step with locate → crop → candidates (image, tags and name, recent photos of other chats) → final choice, and returns one product, a doubt between 2 to 4, or a hand-off. Orders turns that answer into the existing outcomes and pendings, and keeps each screenshot read as a case for 90 days. Seller verdicts and pending completions label the cases, and an audited CLI reports counts.

```text
product save (web, mobile, assistant)
  └─ after commit: product_appearance_changed ─▶ tag-product job (products)
        name + photos ─▶ taxonomy levels (model) ─▶ ProductTagging + ProductTag (compare-and-set on the source hash)

message_created ─▶ apply-chat-message (orders)
  text:  extraction (+ store tag vocabulary) ─▶ findMentionCandidates(words + tags) ─▶ resolution (candidates with tag labels)
  photo: QR ─▶ locate (model) ─▶ crop ─▶ candidates: image(crop) ∪ tags+name ∪ recent photo products of other chats
             ─▶ final choice (model) ─▶ found | between | not_found(several_products, …) | not_product
         ─▶ transaction (outcomes, pendings, items) ─▶ after commit: trace + ScreenshotCase (best effort)
  later: undo / review / edit / order completion (verdicts on OrderItemChange) and pending completion ─▶ case labels
```

## 2. Decisions

| Topic | Decision |
| --- | --- |
| Scope | Core only. No web screen, mobile screen or shared contract changes. Suggested question texts are rendered by core, so the new hand-off question needs no mobile release. |
| Feature ownership | `products` owns the taxonomy, the tags, tagging, the tag-aware search, the store vocabulary and the photo cascade. `orders` owns the reader stages, outcomes, pendings, the screenshot case, its labels, retention and report. Dependency stays orders → products. |
| Taxonomy source | A Spanish subset of the public product taxonomy whose release is pinned in `scripts/build-product-taxonomy.ts` (MIT, license copied next to the generated file). The script writes `apps/core/src/features/products/infrastructure/product-tagging/taxonomy-es.<version>.json`. The file is committed and loaded once at startup with a strict Zod schema. Nobody edits it in the app. |
| Subset | Every vertical except those no social seller sells: vehicles and parts, business and industrial, software, gift cards, bundles, religious and ceremonial, mature. The script lists the excluded verticals by id. |
| Tag identity | A tag is a taxonomy id (`TaxonomyId`): a category id or an attribute value id. Labels are read from the taxonomy file and never stored in the database. |
| What a product stores | A `ProductTagging` row: taxonomy version, outcome `tagged` or `other`, category id, source hash and time. Plus one `ProductTag` row per category on the path (the chosen category and its ancestors below the vertical) and per attribute value. «Otro» stores no `ProductTag` rows. |
| Levels | The use case descends the taxonomy from the root. At each level it offers the children of the current node with their full path labels. When the descendants of a node fit in `PRODUCT_TAGGER_MAX_OPTIONS` (300, adjustable), it offers all of them flattened in one call. Then one call picks the values of the chosen category's attributes. Typical cost: 3 calls per product. «Otro» is offered at every category level. |
| Tagger input | The product name and its first `PRODUCT_TAGGER_PHOTOS` (3, adjustable) current photos in position order, resized like the chooser's (1024 px). No description, variants or prices. |
| When it runs | `createProduct`, `saveProduct` (and so the assistant edit, which calls it) publish `product_appearance_changed { companyId, productId }` after commit: on create always, on save when the name changed or the ordered photo list changed. Price, stock, variants, categories, hiding and status do not publish. |
| Latest save wins | The job computes `sourceHash = sha256(name + "\n" + photo image ids in position order)` from the current product. It skips when the stored tagging has that hash and the current taxonomy version. It writes in a transaction that re-reads the product `FOR SHARE` and discards the result when the hash changed meanwhile. No version column is added to `Product`. |
| Batch | `pnpm --dir apps/core products:tag` publishes the event for every product of every company (hidden and inactive included) whose tagging is missing, has another source hash or another taxonomy version. It runs once at release, and again to recover lost publications or after a taxonomy version change. |
| Store vocabulary | `findTagVocabulary` returns the category and value tags that at least one offered product of the company has. It is capped at `READER_TAG_VOCABULARY_MAX` (300, adjustable) by product count, and bounded by `READER_TAG_VOCABULARY_TIMEOUT_MS` (300 ms). A timeout gives an empty vocabulary: the message is searched by name, as today. |
| Text search score | Per mention: the sum of per-word trigram similarity (as today) plus `TEXT_TAG_MATCH_WEIGHT` (0.5, adjustable) × the number of mention tags the product has. A product with tag matches and no name match is a candidate. A product with a name match is never dropped for its tags. The existing coverage rule still applies to name-only matches. One statement, the same 1 s budget. |
| Extraction | New prompt versions `extraction-v2` and `extraction_confirm-v2` receive the vocabulary as refs `T1…` (valid for one reading) and return `tags` per request. Refs outside the vocabulary are dropped by the parser. No extra model call. |
| Resolution | `resolution-v2` sees each candidate's tag labels next to its name and values. |
| Screenshot pipeline | Replaces the visual step of the cascade: the gates stay (visual search configured and some indexed product). Then locate, crop, candidates, final choice. The post-photo row cut is removed from the photo path, because the locator's box replaces it. Dim brightening stays, applied to the crop. |
| Locate | One vision call (`PRODUCT_LOCATOR_MODEL`, default `gpt-6-luna`) with the whole image, the caption of the same message and the store vocabulary. It answers `located` (a box in 0–1 coordinates and tags from the vocabulary), `several`, `nothing_stands_out` or `not_product`. Instructions: the caption says where to look; without a caption, take the held product, otherwise the centered one. |
| Crop | `sharp` crops the box with an 8% margin on each side, clamped to the image. A box narrower than 32 px on either side, after the margin, is an invalid answer. |
| Candidates | Up to `PRODUCT_MATCH_FINAL_CANDIDATES` (6, adjustable). First the recent products, newest first, at most 2. Then image and tags+name alternate by rank (image first) until full. Image: the `PRODUCT_MATCH_CANDIDATES` (5) nearest offered products to the crop's embedding. Tags+name: `findMentionCandidates` with the caption as words (empty when there is no caption) and the located tags. A product keeps every source that brought it. |
| Recent boost | Orders reads the product ids that a photo (`qr` or `visual` identification) added or left as `variant_missing` in another chat of the company within `READER_RECENT_PHOTO_MINUTES` (15, adjustable), from `ChatMessageOutcome`. Products filters them to offered products. They join the candidates and never choose by themselves. |
| Candidate photo | The image candidates show their closest photo, as today. Tag, name and recent candidates show their first current photo. A candidate without any photo is dropped. Product names are not sent to the vision models. |
| Final choice | The existing chooser port, changed in place. It receives the crop (and its brightened copy when the crop is dim), the whole image, the caption and one labelled photo per candidate. It answers `product` with a confidence, `between` 2 to 4 labels, or `none`. Accepted at `PRODUCT_MATCH_MIN_CONFIDENCE` (0.8) or more. A label outside the candidates, a `between` with fewer than 2 or more than 4 distinct labels, or an answer still invalid after one in-call retry is `none`. |
| Invalid locate answer | An answer still invalid after one in-call retry is `not_found` with reason `invalid_answer` («Producto no reconocido»). It is not a `failed` message. |
| Doubt pending | A `between` creates a «Por resolver» pending on the 2 to 4 products (subject `product`, problem `not_clear`, quantity 1) through the existing pending transitions. Its caption is not read (open question 1). |
| Hand-off | `several` and `nothing_stands_out` give `not_identified` (photo) with `photoMiss: "several_products"` and the suggested question `photo_which_product`. |
| Screenshot case | Lives in `orders` (table `ScreenshotCase`, PK company and message). It is written after commit next to the trace, best effort. It references the message's image and caption instead of copying them, stores the crop as its box, and keeps candidates with their sources and scores, the choice, the confidence, the pending it created, cost and time. `expiresAt` is 90 days after the message. |
| Case labels | Derived, not stored, for kept and corrected: the verdict of the case message's `added` change row. `kept`, `quantity_changed` and `not_reviewed` (order completed) count as kept; `removed` and `undone` count as corrected; no verdict means no label. Two stored facts complete them. `resolvedProductId` is written in the reader transaction that completes the case's pending. `correctedProductId` is written by `writeItemsEdit` when an edit or review adds exactly one new product to an order with a corrected case that has no right product yet. The existing verdict rules (the first verdict stays, `undone` replaces the others while the order is open) give «a later label replaces an earlier one». |
| Case access | `trace:read` prints the message's case with its trace, under the same token and the same `MessageTraceRead` audit row. `cases:report --since --until [--company <uuid>]` prints counts only, through a `SECURITY DEFINER` aggregate, with the trace readers' token. |
| Retention | `delete-expired-screenshot-cases`, hourly, same pattern as traces (`SCREENSHOT_CASE_RETENTION_DAYS` 90, `SCREENSHOT_CASE_DELETE_BATCH` 500). |
| Costs | Each tagging, locate and choose call reports usage and cost through `src/shared/infrastructure/model-prices.ts`. An unpriced model fails startup. Photo cost goes into `TracePhoto.usage` and `costUsd` (today `null`). |
| Defaults | Every new model step defaults to `gpt-6-luna` through the existing OpenAI client (`OPENAI_API_KEY`), with `store: false`. Without the key, tagging and the screenshot pipeline are disabled, as visual search is today. |
| Not in this version | Several products per screenshot, live product lists, text vectors, showing or editing tags, bot replies to the buyer, option completeness, and texts from other messages as locator input. See the product draft, «Out of this version». |

## 3. Verified current state

| Piece | Location | State |
| --- | --- | --- |
| Photo cascade | `apps/core/src/features/products/application/identify-products-in-image.ts` | QR, then visual: embed the whole image (or the post photo or brightened copy), K nearest, chooser with `shows_product`. Returns `found` / `not_found` / `not_product`. Reused: the QR step and the gates. Changed: the visual step. |
| Chooser | `products/infrastructure/product-matching/product-chooser.ts`, `openai-product-chooser.ts`, `product-chooser.contract.ts` | Provider-neutral prompt and schema, OpenAI adapter, contract suite. Changed in place. |
| Embedder | `products/infrastructure/product-matching/local-image-embedder.ts` (SigLIP 2), `image-embeddings.ts` | Reused to embed the crop and search the nearest photos. |
| Dim and post-photo helpers | `product-matching/dim-photo.ts`, `post-photo.ts` | Dim: reused on the crop. Post-photo: no longer called by the cascade and deleted. |
| Mention search | `products/application/find-mention-candidates.ts`, `infrastructure/text-candidates.ts` | One statement per message, name coverage and trigram rank, 1 s budget. Changed: tags per mention. |
| Products for the reader | `products/application/find-products-for-reading.ts`, `infrastructure/reading-products.ts`, `domain/reading-product.ts` | Name, sellable, attributes, variants. Changed: tag labels. |
| Product writes | `products/application/create.ts`, `save-product.ts`, `edit-product-for-assistant.ts` (calls `saveProduct`), `create-for-assistant.ts` | `product_photos_added` after commit when photos are added. Changed: also `product_appearance_changed`. |
| Events | `products/application/events.ts`, `src/composition/event-handlers.ts` | `product_photos_added` → `index-product-photos`. Added: `product_appearance_changed` → `tag-product`. |
| Batch pattern | `apps/core/scripts/index-product-images.ts` | Lists companies through users, publishes per product under tenant isolation. Followed by `products:tag`. |
| Reader stages | `orders/application/reader/stages.ts`, `run-reading.ts`, `infrastructure/reader/stages/{extraction,resolution}/` | Ports `extractRequests`, `chooseProducts`; versions with pinned model-text files. Changed: new versions. |
| Photo path in the reader | `orders/application/apply-chat-message.ts` (`applyPhoto`, `productsOf`, `photoTrace`, `missPlan`) | Maps the cascade to outcomes. Changed: `between`, the hand-off and cost. |
| Outcomes | `orders/domain/chat-message-outcome.ts` | `not_identified { source, identification, silent }`, `not_clear { productIds }`. Changed: `photoMiss`. |
| Suggested questions | `orders/domain/suggested-question.ts`, `presentation/suggested-question-texts.ts` | Structured kinds, texts rendered by core. Added: `photo_which_product`. |
| Pendings | `orders/domain/pending-transitions.ts`, `chat-reading.ts` (`draft_pending` with subject `product`) | Product-doubt pendings already exist for texts. Reused for screenshots. |
| Verdicts | `OrderItemChange.verdict`, `orders/infrastructure/message-change-repository.ts`, `domain/message-changes.ts` | `kept`, `quantity_changed`, `removed`, `undone`, `not_reviewed`. Reused as case labels. |
| Items edit | `orders/application/edit-order.ts` (`writeItemsEdit`), `confirm-order-review.ts` | Single write path for edit and review corrections. Changed: right product of a corrected case. |
| Trace, retention, CLI | `MessageTrace`, `delete-expired-message-traces.ts`, `presentation/trace-cli.ts`, `verdicts-cli.ts`, `src/composition/scheduled-jobs.ts` | Patterns followed for the case, its retention and report. |
| `ChatMessageOutcome` | `prisma/schema.prisma` | PK `(companyId, messageId)`, `createdAt`, no index on time. Added: `(companyId, createdAt)`. |
| Evaluation | `apps/core/evals` (`interpretation.eval.ts`, `identification-image.eval.ts`, `lib/metrics.ts`) | No mention-recall metric exists. Added. |
| Chat message lifetime | — | Assumption: no flow deletes chat messages or their images within 90 days, so a case can reference them. Verified at implementation (section 15). |

## 4. Gaps this design closes

1. No tag, taxonomy or tagging exists (§6, §7, T0, T1).
2. Nothing reacts to a name change or a photo removal or reorder (§9, T1).
3. The text search only compares letters of names (§5.3, T0, T2).
4. The reading stages know no store vocabulary and show no tags (§5.4, T2).
5. The visual step compares the whole screenshot and returns at most one product, with no doubt (§5.5, T3).
6. No result for «between products» or «several products» from a photo (§5.6, T3).
7. No recent-photo signal across chats of the store (§5.5, T3).
8. No record of screenshot reads, labels, retention or report (§5.7–5.9, T4).
9. Photo model cost is not recorded in the trace (§13, T3).
10. The evaluation does not measure mention recall (§14, T2).

## 5. Use cases

### 5.1 `tagProduct` (new, products)

`application/tag-product.ts`. Handler of `product_appearance_changed`.

```ts
export type TagProductInput = Readonly<{ productId: ProductId }>;
export type TagProductError =
  | Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "TAGGER_UNAVAILABLE" | "INVALID_TAGGER_RESPONSE" | "INVALID_STORED_DATA"; message: string }>;
export type TagProductOutcome = Readonly<{ kind: "tagged" | "other" | "unchanged" | "superseded" | "product_gone"; calls: readonly ModelCallSummary[] }>;
export type TagProductDependencies = Readonly<{
  taxonomy: Taxonomy;
  readTaggingSource: (id: ProductId) => Promise<Result<TaggingSource | null, PersistenceError | InvalidStoredData>>; // name, photo ids, stored tagging
  readImage: (id: ImageId) => Promise<Result<ImageBytes, ImageReadError>>;
  chooseTaxonomyNode: ChooseTaxonomyNode;
  chooseAttributeValues: ChooseAttributeValues;
  saveTagging: (tagging: ProductTagging) => Promise<Result<"saved" | "superseded" | "product_gone", PersistenceError>>; // compare-and-set on sourceHash
  maxOptions: number;
  photosPerProduct: number;
}>;
export async function tagProduct(input: TagProductInput, access: Readonly<{ companyId: CompanyId }>, deps: TagProductDependencies, signal: AbortSignal): Promise<Result<TagProductOutcome, TagProductError>>
```

Flow:
1. Read the source. A missing product gives `product_gone`.
2. Compute `sourceHash` (pure). If it equals the stored one and the taxonomy version is current, return `unchanged`.
3. Read the first `photosPerProduct` photos. A photo that is not found is skipped. A storage failure is retryable.
4. Descend: `optionsAt(taxonomy, node, maxOptions)` (pure) gives the options for the level. `chooseTaxonomyNode` returns an id or `other`. `parseNodeChoice` (pure) rejects an id outside the options. It repeats until a leaf, or the flattened descendants, are chosen.
5. `chooseAttributeValues` with the category's attributes and their values. `parseAttributeChoice` (pure) keeps only the offered values.
6. `buildProductTagging` (pure) gives `tagged { categoryId, path, values }` or `other`.
7. `saveTagging` (§11). `superseded` and `product_gone` are successes.

Port types:

```ts
export type TaggingSubject = Readonly<{ name: string; photos: readonly ImageBytes[] }>;
export type TaxonomyOption = Readonly<{ id: TaxonomyId; label: string }>; // label = full path in Spanish
export type ChooseTaxonomyNode = (subject: TaggingSubject, options: readonly TaxonomyOption[], signal: AbortSignal)
  => Promise<Result<Readonly<{ choice: TaxonomyId | "other"; call: ModelCallSummary }>, TaggerError>>;
export type ChooseAttributeValues = (subject: TaggingSubject, category: TaxonomyOption, attributes: readonly TaxonomyAttribute[], signal: AbortSignal)
  => Promise<Result<Readonly<{ values: readonly Readonly<{ attributeId: TaxonomyId; valueIds: readonly TaxonomyId[] }>[]; call: ModelCallSummary }>, TaggerError>>;
export type TaggerError = Readonly<{ code: "TAGGER_UNAVAILABLE" | "INVALID_TAGGER_RESPONSE"; call: ModelCallSummary | null; message: string }>;
```

`TAGGER_UNAVAILABLE` (timeout, 5xx, rate limit) is retryable. `INVALID_TAGGER_RESPONSE` after one in-call retry is permanent. The product stays untagged and is found as today.

### 5.2 Publishing `product_appearance_changed` (changed: `createProduct`, `saveProduct`)

- `createProduct`: after commit, `publishProductAppearanceChanged(productId)` always, next to `product_photos_added`.
- `saveProduct`: `saveInTransaction` returns `appearanceChanged = (change.product.name !== undefined && change.product.name !== current.name) || (change.photos !== undefined && !samePhotos(change.photos, current.photoIds))`. `samePhotos` exists in `domain/photos.ts` and compares order. After commit it publishes when `appearanceChanged`.
- A failed publication is logged (`product_appearance_changed_publish_failed`) and does not fail the save. `products:tag` recovers it.

### 5.3 `findMentionCandidates` (changed, products) and `findTagVocabulary` (new, products)

```ts
export type MentionQuery = Readonly<{ words: string; tagIds: readonly TaxonomyId[] }>;
export async function findMentionCandidates(mentions: readonly MentionQuery[], deps: FindMentionCandidatesDependencies): Promise<Result<MentionCandidates, PersistenceError>>
// MentionMatches gains: tagMatchCount: number (products that entered only by tags)

export type TagVocabularyEntry = Readonly<{ id: TaxonomyId; kind: "category" | "value"; label: string; attribute: string | null }>;
export type TagVocabulary = Readonly<{ entries: readonly TagVocabularyEntry[]; timedOut: boolean }>;
export async function findTagVocabulary(access: Readonly<{ companyId: CompanyId }>, deps: Readonly<{ taxonomy: Taxonomy; readOfferedTagCounts: (limit: number) => Promise<Result<Readonly<{ rows: readonly Readonly<{ id: string; products: number }>[]; timedOut: boolean }>, PersistenceError>>; limit: number }>): Promise<Result<TagVocabulary, PersistenceError>>
```

- The search statement adds, per mention, `tagMatches = count(ProductTag where taxonomyId = any(mention tags))` over offered products. A product qualifies by name coverage (as today) or by `tagMatches ≥ 1`. Rank: `nameScore + weight × tagMatches`, then the shorter name, then the id. Unavailable twins are unchanged and come only from name matches.
- Vocabulary: ids are mapped to labels through the taxonomy. An id missing from the loaded version is dropped and logged once per read (`product_tag_vocabulary_unknown_ids`, count).
- `findProductsForReading`: `ProductForReading` gains `tags: readonly string[]`, the labels of the category path and the values (`"Ropa › Vestidos"`, `"Color: rojo"`). Hidden products keep `[]`, like their attributes.

### 5.4 Reader text path (changed, orders)

- `runReading` loads `deps.findTagVocabulary()` in parallel with the intent stage when the message is a text or a readable caption. The vocabulary goes into `ReadingInput.tagVocabulary` (absent when empty).
- `ExtractedRequest` gains `tags: readonly TaxonomyId[]`. The extraction parser maps `T` refs to ids and drops unknown refs (counted in `reader_tags_dropped`).
- `ProductMention` gains `tagIds`. `searchMentions` passes `{ words, tagIds }`. Values-only and fixed mentions are unchanged.
- Resolution receives candidates with `tags`. Checks, certainty and decision are unchanged: a product found by tags is applied by the same signals as a name match.

### 5.5 `identifyProductsInImage` (changed, products)

```ts
export type IdentifyInput = Readonly<{ image: ImageBytes; caption: string | null; recentProductIds: readonly ProductId[] }>;
export type ImageIdentification =
  | Readonly<{ kind: "found"; method: "qr"; items: readonly IdentifiedItem[]; unknownCodes: readonly VariantQrCode[] }>
  | Readonly<{ kind: "found"; method: "visual"; productId: ProductId; confidence: MatchConfidence; reading: ScreenshotReading }>
  | Readonly<{ kind: "between"; productIds: readonly [ProductId, ProductId, ...ProductId[]]; reading: ScreenshotReading }>
  | Readonly<{ kind: "not_found"; reason: IdentificationMissReason; reading: ScreenshotReading | null }>
  | Readonly<{ kind: "not_product"; reading: ScreenshotReading | null }>;
export type IdentificationMissReason = "unreadable_image" | "unknown_qr_codes" | "visual_search_disabled" | "no_indexed_products"
  | "several_products" | "no_visual_match" | "low_confidence" | "invalid_answer";
export type IdentifyProductsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "QR_READER_UNAVAILABLE"
  | "EMBEDDER_UNAVAILABLE" | "INVALID_EMBEDDING" | "PRODUCT_LOCATOR_UNAVAILABLE" | "PRODUCT_MATCHER_UNAVAILABLE"; message: string }>;
export type VisualSearch = Readonly<{
  model: EmbeddingModel; imageCandidates: number; finalCandidates: number; minConfidence: MatchConfidence;
  embedImage: EmbedImage; brightenDimPhoto: (image: ImageBytes) => Promise<ImageBytes | null>;
  cropImage: (image: ImageBytes, box: CropBox) => Promise<Result<ImageBytes, Readonly<{ code: "INVALID_BOX"; message: string }>>>;
  hasIndexedProducts: (model: EmbeddingModel) => Promise<Result<boolean, PersistenceError>>;
  findTagVocabulary: () => Promise<Result<TagVocabulary, PersistenceError>>;
  findNearestProductImages: (vector: EmbeddingVector, model: EmbeddingModel, limit: number) => Promise<Result<readonly VisualCandidate[], PersistenceError>>;
  findMentionCandidates: (mentions: readonly MentionQuery[]) => Promise<Result<MentionCandidates, PersistenceError>>;
  findFirstPhotos: (ids: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, ImageId>, PersistenceError>>; // offered products only
  readImage: (imageId: ImageId) => Promise<Result<ImageBytes, ImageReadError>>;
  locateProduct: LocateProduct;
  chooseProduct: ChooseProduct;
}>;
```

Flow after the unchanged QR step and gates:
1. The vocabulary (empty on timeout), then `locateProduct({ image, caption, vocabulary })`. `not_product` gives `not_product`. `several` and `nothing_stands_out` give `not_found(several_products)`. An invalid answer gives `not_found(invalid_answer)`.
2. `cropImage(image, box)`. `INVALID_BOX` gives `not_found(invalid_answer)`. `brightenDimPhoto(crop)`.
3. In parallel: embed the crop, then the nearest `imageCandidates`; `findMentionCandidates([{ words: caption ?? "", tagIds: located.tags }])` (its sellable product ids); `findFirstPhotos(recentProductIds)`.
4. `assembleScreenshotCandidates` (pure) gives the ordered list with sources, capped at `finalCandidates`. Each candidate's photo is the closest photo for image candidates and the first photo otherwise. Candidates whose photo cannot be read (`IMAGE_NOT_FOUND`) are dropped. No candidate gives `not_found(no_indexed_products)`.
5. `chooseProduct`, then `acceptScreenshotChoice` (pure, §6) gives `found`, `between` or `not_found(no_visual_match | low_confidence)`.
6. Every return after the locate call carries the `ScreenshotReading`.

```ts
export type LocateProduct = (input: Readonly<{ image: ImageBytes; caption: string | null; vocabulary: readonly TagVocabularyEntry[] }>, signal?: AbortSignal)
  => Promise<Result<Readonly<{ location: ProductLocation; call: ModelCallSummary }>, Readonly<{ code: "PRODUCT_LOCATOR_UNAVAILABLE" | "INVALID_LOCATOR_RESPONSE"; call: ModelCallSummary | null; message: string }>>>;
export type ChooseProduct = (input: Readonly<{ crop: ImageBytes; brightened: ImageBytes | null; whole: ImageBytes; caption: string | null;
  candidates: readonly Readonly<{ productId: ProductId; image: ImageBytes }>[] }>, signal?: AbortSignal)
  => Promise<Result<Readonly<{ choice: ScreenshotChoice; call: ModelCallSummary }>, Readonly<{ code: "PRODUCT_MATCHER_UNAVAILABLE" | "INVALID_MATCHER_RESPONSE"; call: ModelCallSummary | null; message: string }>>>;
```

`INVALID_MATCHER_RESPONSE` from the chooser, after its in-call retry, becomes the choice `none` in the cascade (`not_found(no_visual_match)`), not an error. `INVALID_LOCATOR_RESPONSE` becomes `not_found(invalid_answer)`. Both are logged.

### 5.6 Reader photo path (changed, orders, `applyPhoto`)

- Input to the cascade: `{ image, caption: readable caption or null, recentProductIds }`. `recentProductIds` comes from `findRecentPhotoProducts(chatId, since)` (orders infrastructure, §7) with `since = clock − READER_RECENT_PHOTO_MINUTES`.
- `found` visual: unchanged path (fixed answer without a caption, staged reading with one). `identification.method` stays `visual` with its confidence.
- `between`: a plan whose decision creates the pending `{ subject: { kind: "product", candidates }, known: {}, quantity: 1, problem: "not_clear", identification: null }` through `pending-transitions.ts`. Outcomes: `pending_created` and `not_clear { productIds }`. One urgent notice and the existing `which_product` question. The caption is not read.
- `not_found(several_products)`: `not_identified { source: "photo", identification: null, silent, photoMiss: "several_products" }`, with the question `photo_which_product`. Silence follows `missPlan` (catalog readiness) as today.
- `not_found(invalid_answer)` and the other reasons: today's `missPlan`.
- `photoTrace` fills `usage` and `costUsd` from `reading.calls`.
- After commit, the `ScreenshotReading` is handed to `saveScreenshotCase` (§5.7), together with the created pending id and the order id of the item the photo added, if any.

### 5.7 `saveScreenshotCase` (new, orders, best effort after commit)

`application/save-screenshot-case.ts`. Input: `{ messageId, chatId, orderId | null, pendingId | null, messageAt, reading, decision }`. Here `decision` is `chosen | between | none | several | not_product` (pure `caseDecisionOf(identification)`). Insert `ON CONFLICT DO NOTHING` (a re-run after a crash keeps the first case). A failure is logged (`screenshot_case_save_failed`) and never fails the message. `expiresAt = messageAt + SCREENSHOT_CASE_RETENTION_DAYS`.

### 5.8 Case facts written by orders (changed: reader transaction, `writeItemsEdit`)

- Reader transaction: when the decided actions complete a pending (`pending_completed` with an added item), one set-based `UPDATE ScreenshotCase SET resolvedProductId = $product WHERE pendingId = $pending AND resolvedProductId IS NULL`. A pending split into several items takes the first item's product.
- `writeItemsEdit`: the products of new lines in this edit that the order did not have before (pure `addedProductIds(before, after)`). When exactly one, one statement: `UPDATE ScreenshotCase c SET correctedProductId = $p WHERE c.orderId = $order AND c.correctedProductId IS NULL AND c.decision = 'chosen' AND EXISTS (change row of c.messageId, kind added, verdict in ('removed','undone'))`. It runs after the verdicts of the same edit are set.

Both run under the order lock already held. They touch no stock or totals.

### 5.9 `reportScreenshotCases` (new, orders) and `deleteExpiredScreenshotCases` (new, orders)

- Report: input `{ since, until, companyId | null }` (until exclusive, at most 366 days). `screenshot_case_counts` returns rows `(decision, verdict, resolved: boolean, cases, costUsdSum, durationMsSum)`. `summarizeScreenshotCases` (pure) maps them to: screenshots read; sure picks with kept, corrected and unlabelled; doubts with resolved; hand-offs (none, several); not product; mean cost and mean time. Errors: `INVALID_PERIOD`, `PERSISTENCE_UNAVAILABLE`, `REPORT_TIMEOUT`.
- Retention: the same structure as `delete-expired-message-traces`, with `companies_with_expired_screenshot_cases(cutoff)`.

## 6. Domain and typing

| Type | Where | Why |
| --- | --- | --- |
| `TaxonomyId` (brand) + `parseTaxonomyId(taxonomy, raw)` | `products/domain/product-tags.ts` | An id is valid only if the loaded taxonomy has it. A plain string would let model output or stored rows carry unknown ids. |
| `Taxonomy` (`version`, `nodes: Map<TaxonomyId, { label, path, parent, children, attributes }>`, `attributes: Map<TaxonomyId, { label, values: TaxonomyOption[] }>`) | same | The tree the levels descend. No existing type models it. |
| `ProductTagging = { kind: "tagged"; categoryId; path: TaxonomyId[]; values: { attributeId; valueIds }[]; sourceHash; taxonomyVersion } \| { kind: "other"; sourceHash; taxonomyVersion }` | same | A discriminated union instead of a nullable category. |
| `optionsAt`, `parseNodeChoice`, `parseAttributeChoice`, `buildProductTagging`, `tagSourceHash` | same | Pure level and validation rules. |
| `CropBox = { x; y; width; height }` (0–1, `parseCropBox` checks bounds and positive size) | `products/domain/screenshot-reading.ts` | A model answer with rules. |
| `ProductLocation = { kind: "located"; box: CropBox; tags: TaxonomyId[] } \| { kind: "several" } \| { kind: "nothing_stands_out" } \| { kind: "not_product" }` | same | The four locate answers. |
| `ScreenshotCandidate = { productId; sources: NonEmpty<"image" \| "tags_name" \| "recent">; imageDistance: number \| null; nameScore: number \| null; tagMatches: number }` | same | «Why each came», for the case. |
| `ScreenshotChoice = { kind: "product"; productId; confidence } \| { kind: "between"; productIds } \| { kind: "none" }` | same | Replaces `VisualChoice` (its `shows_product` moves to the locator). |
| `ScreenshotReading = { location; candidates; choice: ScreenshotChoice \| null; calls: ModelCallSummary[]; durationMs }` | same | What the cascade reports to orders. |
| `assembleScreenshotCandidates`, `acceptScreenshotChoice` | same | Pure. Accept rules: a product inside the candidates at `minConfidence` or more → found; under it → `low_confidence`; `between` with 2 to 4 distinct candidate ids → between; otherwise → `no_visual_match`. |
| `ModelCallSummary = { step: "tag_level" \| "tag_values" \| "locate" \| "choose"; model; usage; costUsd; durationMs; attempts }` | `products/domain/model-call.ts` | The cost and time of the products model steps, without the provider name. |
| `ChatMessageOutcome.not_identified.photoMiss: "several_products" \| null` | `orders/domain/chat-message-outcome.ts` | The question must differ for a hand-off. Contracts change in place (no production data). |
| `SuggestedQuestion { kind: "photo_which_product" }` | `orders/domain/suggested-question.ts` | New text, es and pt, rendered by core. |
| `ScreenshotCaseDecision = "chosen" \| "between" \| "none" \| "several" \| "not_product"` | `orders/domain/screenshot-case.ts` | Stored per case; the report groups by it. |
| `caseLabel(decision, verdict, resolvedProductId)` and `summarizeScreenshotCases` | same | The single rule mapping verdicts to labels. |

| Layer | Types and authority |
| --- | --- |
| Domain (products) | Taxonomy, tags, crop box, location, candidates, choice, and every acceptance rule. |
| Application (products) | `tagProduct`, the cascade, the vocabulary and the search. Ports by intention: `chooseTaxonomyNode`, `chooseAttributeValues`, `locateProduct`, `chooseProduct`. |
| Infrastructure (products) | The taxonomy loader (Zod), the tagger, locator and chooser adapters (OpenAI and fake), `sharp` crop, SQL. |
| Domain and application (orders) | Outcome mapping, pending creation, case decision, labels and report summary. |

## 7. Persistence

Migration `<timestamp>_product_tags` (T0):

```sql
CREATE TYPE "ProductTaggingOutcome" AS ENUM ('tagged', 'other');
CREATE TYPE "ProductTagKind" AS ENUM ('category', 'value');
CREATE TABLE "ProductTagging" (
  "companyId" uuid NOT NULL DEFAULT (NULLIF(current_setting('app.company_id', true), ''))::uuid REFERENCES "Company"(id),
  "productId" uuid NOT NULL,
  "taxonomyVersion" text NOT NULL,
  "outcome" "ProductTaggingOutcome" NOT NULL,
  "categoryId" text,
  "sourceHash" text NOT NULL,
  "taggedAt" timestamptz(3) NOT NULL,
  PRIMARY KEY ("companyId", "productId"),
  FOREIGN KEY ("companyId", "productId") REFERENCES "Product"("companyId", id) ON DELETE CASCADE,
  CONSTRAINT "ProductTagging_category_matches_outcome" CHECK (("outcome" = 'other') = ("categoryId" IS NULL))
);
CREATE TABLE "ProductTag" (
  "companyId" uuid NOT NULL DEFAULT (NULLIF(current_setting('app.company_id', true), ''))::uuid,
  "productId" uuid NOT NULL,
  "taxonomyId" text NOT NULL,
  "kind" "ProductTagKind" NOT NULL,
  PRIMARY KEY ("companyId", "productId", "taxonomyId"),
  FOREIGN KEY ("companyId", "productId") REFERENCES "ProductTagging"("companyId", "productId") ON DELETE CASCADE
);
CREATE INDEX "ProductTag_companyId_taxonomyId_idx" ON "ProductTag" ("companyId", "taxonomyId");
-- ENABLE + FORCE ROW LEVEL SECURITY and the company-isolation policy on both tables; grants to the app role as the other tenant tables.
```

Both tables are new and empty: no concurrent build is needed. No `CHECK` on taxonomy id values: ids are validated in code against the loaded version. Rows of an older version are replaced by the batch.

Migration `<timestamp>_chat_message_outcome_created_index` (T3): `CREATE INDEX CONCURRENTLY IF NOT EXISTS "ChatMessageOutcome_companyId_createdAt_idx" ON "ChatMessageOutcome" ("companyId", "createdAt")` alone in its file (re-runnable, existing table).

`findRecentPhotoProducts` (orders infrastructure): under the company's RLS, `ChatMessageOutcome` rows with `createdAt >= since` joined to `ChatMessage` with `chatId <> $chat`. Each row's outcomes are parsed with the existing strict schema. It keeps `added` and `variant_missing` outcomes whose `identification.method` is `qr` or `visual`, newest first, distinct product ids, at most 10. Parsing happens in code, not in a JSON operator, so the outcome schema stays the single authority.

Migration `<timestamp>_screenshot_cases` (T4):

```sql
CREATE TYPE "ScreenshotCaseDecision" AS ENUM ('chosen', 'between', 'none', 'several', 'not_product');
CREATE TABLE "ScreenshotCase" (
  "companyId" uuid NOT NULL DEFAULT (NULLIF(current_setting('app.company_id', true), ''))::uuid,
  "messageId" uuid NOT NULL,
  "chatId" uuid NOT NULL,
  "orderId" uuid,                 -- no FK: historical reference, like outcomes
  "pendingId" uuid,
  "decision" "ScreenshotCaseDecision" NOT NULL,
  "chosenProductId" uuid,         -- no FK: a deleted product leaves the case readable
  "confidence" numeric(4,3),
  "box" jsonb,
  "locatedTags" text[] NOT NULL DEFAULT '{}',
  "candidates" jsonb NOT NULL,
  "calls" jsonb NOT NULL,
  "costUsd" numeric(12,8),
  "durationMs" integer NOT NULL,
  "taxonomyVersion" text NOT NULL,
  "resolvedProductId" uuid,
  "correctedProductId" uuid,
  "messageAt" timestamptz(3) NOT NULL,
  "expiresAt" timestamptz(3) NOT NULL,
  "createdAt" timestamptz(3) NOT NULL DEFAULT now(),
  PRIMARY KEY ("companyId", "messageId"),
  FOREIGN KEY ("companyId", "messageId") REFERENCES "ChatMessage"("companyId", id) ON DELETE CASCADE,
  CONSTRAINT "ScreenshotCase_chosen_has_product" CHECK (("decision" = 'chosen') = ("chosenProductId" IS NOT NULL))
);
CREATE INDEX ON "ScreenshotCase" ("companyId", "expiresAt");
CREATE INDEX ON "ScreenshotCase" ("companyId", "orderId") WHERE "orderId" IS NOT NULL;
CREATE INDEX ON "ScreenshotCase" ("companyId", "pendingId") WHERE "pendingId" IS NOT NULL;
CREATE INDEX ON "ScreenshotCase" ("companyId", "messageAt");
-- ENABLE + FORCE RLS, company policy.
-- SECURITY DEFINER functions owned by the migration role, PUBLIC revoked, EXECUTE to the app role:
--   companies_with_expired_screenshot_cases(cutoff timestamptz) RETURNS SETOF uuid
--   screenshot_case_counts(since timestamptz, until timestamptz, company uuid) RETURNS TABLE(decision, verdict, resolved boolean, cases bigint, cost_usd numeric, duration_ms bigint)
--     joins OrderItemChange (same company, messageId, kind 'added') for the verdict; returns no ids or texts.
```

`candidates`, `calls` and `box` are parsed with strict Zod schemas on write and read. Invalid stored data is `INVALID_STORED_DATA`.

No development data is converted: there are no customers in production, so the batch tags every product.

## 8. Contracts between applications

None change. Web and mobile receive notices, points and suggested questions as today. The question text for `photo_which_product` is rendered by core (`suggested-question-texts.ts`). Tags never leave core: they are not in any response schema, the public catalog or the assistant tools.

## 9. Events and cross-feature integration

| Event | Payload | Publisher (after commit) | Handler (queue) | Policy |
| --- | --- | --- | --- | --- |
| `product_appearance_changed` | `{ companyId, productId }`, parsed with `z.strictObject` in `products/infrastructure/event-payloads.ts` | `createProduct`, `saveProduct` (products composition) | `tag-product` (products composition, registered in `src/composition/event-handlers.ts`) | No ordering key. Concurrency 2 per worker. 5 retries from 30 s, exponential, capped at 600 s. `expireInSeconds` 180. Each model call bounded by `PRODUCT_TAGGER_TIMEOUT_MS` (20 s) combined with the job signal. Retryable: `PERSISTENCE_UNAVAILABLE`, `IMAGE_STORAGE_UNAVAILABLE`, `TAGGER_UNAVAILABLE`. Permanent: `INVALID_TAGGER_RESPONSE`, `INVALID_STORED_DATA`. |

Cross-feature capabilities, all through `products/composition.ts`:

| Capability | Consumer | Use |
| --- | --- | --- |
| `findMentionCandidates(MentionQuery[])` | orders reader | Text search with tags |
| `findTagVocabulary()` | orders reader | Extraction vocabulary |
| `findProductsForReading` (+ `tags`) | orders reader | Resolution input |
| `identifyProductsInImage({ image, caption, recentProductIds })` | orders reader | Photo cascade |

Orders never reads `ProductTag` or `ProductTagging`. Products never reads `ChatMessageOutcome`: recent product ids enter as input.

| Failure window | What happens | Effect for the user |
| --- | --- | --- |
| Publication fails after the save commits | Logged; `products:tag` publishes it later | The product is found by name and image until tagged |
| The job crashes after the model calls, before the write | The retry repeats the calls (paid). The hash check skips work already saved | None |
| Two saves in a row | Two jobs. The older one writes only if its hash is still current, otherwise `superseded` | Tags follow the latest save |
| A tagging fails permanently | Logged as an error; the product stays untagged until its next appearance change or the batch | Found as today |
| The case insert fails after the reader commits | Logged; no retry | The order change stands; the report misses one case |
| A crash between the reader commit and the case insert | The re-run is `already_processed` and writes no case | Same |

## 10. Mobile

No change.

## 11. Transactions and concurrency

Saving tags (`saveTagging`, products infrastructure), one tenant transaction:
1. `SELECT name FROM "Product" WHERE id = $1 FOR SHARE` and the ordered photo ids. No row → `product_gone`.
2. Recompute `tagSourceHash`. If it differs from the tagged one → `superseded`, no write.
3. `INSERT … ON CONFLICT ("companyId","productId") DO UPDATE` on `ProductTagging`. `DELETE FROM "ProductTag" WHERE productId = $1`, then insert the new rows.
4. Commit.

`FOR SHARE` blocks a concurrent `saveProduct` (`FOR UPDATE` on the same row) only for the few milliseconds of the write, so the hash cannot change between the check and the write. Two jobs for the same product with the same hash both write identical rows: the last commit wins and is equal. Re-delivery of a job is idempotent through the hash skip.

Reader transaction (existing, `apply-chat-message`): the order and pendings locks already held cover the `resolvedProductId` statement, which touches only `ScreenshotCase` rows of the chat's pendings. `writeItemsEdit` runs under the order lock, so a concurrent reader transaction on the same order waits. The `correctedProductId` statement reads verdicts set earlier in the same transaction. The case insert happens after commit and outside any lock. A label statement that finds no case updates nothing, so a missing case never fails a seller action.

## 12. Code organization

| File | Change | Task |
| --- | --- | --- |
| `apps/core/scripts/build-product-taxonomy.ts` (+ test) | New: downloads the pinned release, filters verticals, writes the Spanish JSON and the license | T0 |
| `products/infrastructure/product-tagging/taxonomy-es.<version>.json`, `LICENSE-taxonomy`, `taxonomy.ts` (loader + Zod) | New | T0 |
| `products/domain/product-tags.ts` (+ test) | New: taxonomy types, ids, levels, tagging rules | T0 |
| `prisma/schema.prisma`, `prisma/migrations/<ts>_product_tags/` | New tables | T0 |
| `products/infrastructure/text-candidates.ts`, `application/find-mention-candidates.ts` | Tags per mention, tag score | T0 |
| `products/application/find-tag-vocabulary.ts`, `infrastructure/tag-vocabulary.ts` | New | T0 |
| `products/domain/reading-product.ts`, `infrastructure/reading-products.ts` | `tags` labels | T0 |
| `products/composition.ts` | Taxonomy load; vocabulary and search wiring | T0, T1, T3 |
| `products/application/tag-product.ts` (+ test) | New use case and ports | T1 |
| `products/infrastructure/product-tagging/product-tagger.ts`, `openai-product-tagger.ts`, `fake-product-tagger.ts`, `product-tagger.contract.ts` | New adapters (prompt, JSON schema, parser) | T1 |
| `products/infrastructure/product-tagging/tagging-repository.ts` (+ integration test) | New: source read, compare-and-set write | T1 |
| `products/application/events.ts`, `infrastructure/event-payloads.ts` | `product_appearance_changed` | T1 |
| `products/application/create.ts`, `save-product.ts` | Publish | T1 |
| `src/composition/event-handlers.ts` | Register `tag-product` | T1 |
| `apps/core/scripts/tag-products.ts`, `package.json` (`products:tag`, `products:build-taxonomy`) | New batch | T1 |
| `orders/domain/reader/readings.ts`, `infrastructure/reader/stages/extraction/*` (v2 versions, parser, renderer, model-text files), `stages/resolution/*` (v2) | Vocabulary, tags | T2 |
| `orders/application/reader/run-reading.ts`, `orders/composition.ts`, `infrastructure/reader/runtime/reader-stages-from-env.ts` | Load the vocabulary; v2 defaults | T2 |
| `apps/core/evals/cases/*`, `evals/fixtures/*`, `evals/lib/metrics.ts`, `report.ts` | Synonym cases, a tagged fixture catalog, `mentionCandidateRecall` | T2 |
| `products/domain/screenshot-reading.ts`, `model-call.ts` (+ tests) | New | T3 |
| `products/application/identify-products-in-image.ts` (+ test) | New pipeline | T3 |
| `products/infrastructure/product-matching/product-locator.ts`, `openai-product-locator.ts`, `product-locator.contract.ts`, `crop-image.ts` | New | T3 |
| `products/infrastructure/product-matching/product-chooser.ts`, `openai-product-chooser.ts`, `product-chooser.contract.ts` | New input and answer | T3 |
| `products/infrastructure/product-matching/post-photo.ts` (+ test) | Deleted | T3 |
| `products/infrastructure/image-embeddings.ts` | `findFirstPhotos` | T3 |
| `orders/application/apply-chat-message.ts`, `domain/chat-message-outcome.ts`, `domain/suggested-question.ts`, `presentation/suggested-question-texts.ts`, `domain/reader/trace.ts` | `between`, hand-off, cost | T3 |
| `orders/infrastructure/recent-photo-products.ts` (+ integration test), migration `<ts>_chat_message_outcome_created_index` | New | T3 |
| `apps/core/evals/identification-image.eval.ts`, `evals/cases/identification.ts` | Screenshot fixtures with several products | T3 |
| `orders/domain/screenshot-case.ts`, `application/save-screenshot-case.ts`, `report-screenshot-cases.ts`, `delete-expired-screenshot-cases.ts` (+ tests) | New | T4 |
| `orders/infrastructure/screenshot-case-repository.ts` (+ integration test), migration `<ts>_screenshot_cases` | New | T4 |
| `orders/application/apply-chat-message.ts`, `edit-order.ts` (`writeItemsEdit`) | Case insert and fact statements | T4 |
| `orders/presentation/trace-cli.ts`, new `cases-cli.ts`, `package.json` (`cases:report`) | CLI | T4 |
| `src/composition/scheduled-jobs.ts` | Retention job | T4 |
| `apps/core/.env.example` | New variables of each task | T1–T4 |

`domain/` holds pure rules only. Adapters name the provider only in their file names and in composition. No `index.ts` is added.

## 13. Observability

| Event | Level | Where | Fields |
| --- | --- | --- | --- |
| `product_appearance_changed_publish_failed` | error | products composition | `["companyId","productId","errorCode"]` |
| `product_tagged` | info | tag-product handler | `["companyId","productId","outcome","levels","calls","costUsd","durationMs","queueLatencyMs","taxonomyVersion"]` |
| `product_tagging_skipped` | debug | handler | `["companyId","productId","reason"]` (`unchanged`, `superseded`, `product_gone`) |
| `product_tagging_failed` | warn (retryable, not last attempt) / error | handler | `["companyId","productId","errorCode","attempt","calls","costUsd"]` |
| `product_tagger_invalid_answer` | warn | tagger adapter | `["companyId","step","attempt"]` |
| `product_tag_vocabulary_read` | debug | vocabulary | `["companyId","entries","timedOut","durationMs"]` |
| `product_tag_vocabulary_unknown_ids` | warn | vocabulary | `["companyId","count","taxonomyVersion"]` |
| `message_candidates_found` (existing, extended) | info | text-candidates | adds `["tagMatchCount","mentionsWithTags"]` |
| `reader_tags_dropped` | info | extraction parser | `["companyId","messageId","count"]` |
| `product_visual_match_completed` (existing, reshaped) | info | cascade | `["companyId","result","reason","location","candidates","sources","choice","confidence","topDistance","calls","costUsd","durationMs"]` |
| `product_locator_invalid_answer` / `product_chooser_invalid_answer` | warn | adapters | `["companyId","attempt"]` |
| `screenshot_case_save_failed` | error | orders, after commit | `["companyId","messageId","errorCode"]` |
| `screenshot_cases_deleted` | info | retention job | `["companies","deleted","durationMs"]` |
| `screenshot_cases_reported` | info | CLI | `["reader","since","until","scope","cases"]` (`scope` is `company` or `all`, never the id) |
| `products_tag_batch_published` | info | `products:tag` | `["companies","published","taxonomyVersion"]` |

Never logged: images, crops, boxes, captions, buyer words, product names, tag labels, prompts, raw model answers, keys or tokens.

## 14. Tests

### Unit (core)

Products, domain:
- `test("offers the children of a node while its descendants exceed the option cap")`
- `test("offers every descendant flattened once they fit under the option cap")`
- `test("rejects a node choice that was not among the offered options")`
- `test("keeps only offered attribute values and drops unknown ones")`
- `test("builds an other tagging with no category or values")`
- `test("gives the same source hash for the same name and photo order and a different one when photos are reordered")`
- `test("rejects a crop box outside the image or with no area")`
- `test("puts at most two recent products first, then alternates image and tag candidates up to the cap")`
- `test("keeps every source of a candidate that two sources brought")`
- `test("accepts a chosen candidate at the minimum confidence and rejects it just under it")`
- `test("treats a choice outside the candidates as no match")`
- `test("accepts a doubt only between two and four distinct candidates")`

Products, application:
- `test("tags a product by branch, category and attributes and saves the result")`
- `test("skips a product whose name and photos were already tagged with the current taxonomy")`
- `test("reports superseded when the product changed while it was being tagged")`
- `test("returns a retryable error when the tagger is unavailable")`
- `test("fails permanently when the tagger answers invalidly twice")`
- `test("tags from the name alone when the product has no photos")`
- `test("publishes the appearance event on create and when the name or photo order changes")`
- `test("does not publish the appearance event when only the price, stock, categories or hidden flag change")`
- `test("a screenshot without QR is located, cropped and chosen among image, tag and recent candidates")`
- `test("a screenshot pointing at several products ends as several products without a choice call")`
- `test("a photo the locator sees no product in is not a product")`
- `test("an invalid locator answer ends as not found without failing the message")`
- `test("an invalid chooser answer ends as no visual match")`
- `test("a doubt between two candidates returns between with both products")`
- `test("a product QR still resolves without any locator or chooser call")`
- `test("a recent product that is no longer offered is not a candidate")`
- `test("the store vocabulary of a company with no tagged product is empty")`

Products, adapters (fake provider and recorded answers):
- `test("the tagger, locator and chooser adapters pass their provider contract suites")`
- `test("the chooser prompt pins its model text for version v2")`

Orders:
- `test("the extraction parser maps tag refs to taxonomy ids and drops refs outside the vocabulary")`
- `test("the extraction input lists the store vocabulary and pins its model text for v2")`
- `test("the resolution input shows each candidate's tags and pins its model text for v2")`
- `test("a product found only by tags is applied plain like a name match")`
- `test("a screenshot doubt between two products creates a product pending with one urgent notice and the which-product question")`
- `test("a screenshot pointing at several products reports not identified with the which-product-of-the-photo question")`
- `test("a several-products miss stays silent while the catalog is not ready")`
- `test("renders the which-product-of-the-photo question in Spanish and Portuguese")`
- `test("maps kept, quantity changed and not reviewed verdicts to kept and removed or undone to corrected")`
- `test("labels a doubt case resolved when its pending completed with a product")`
- `test("summarizes case counts by decision, label and mean cost")`
- `test("the case decision of each identification result")`

### Integration (core, real database)

Products:
- `test("product tags are isolated by company under forced row level security")`
- `test("saving tags replaces the previous tags of the product")`
- `test("saving tags is discarded when the product name changed after the tags were computed")`
- `test("deleting a product deletes its tagging and tags")`
- `test("a mention search finds a product that shares a tag and no word with the mention")`
- `test("a mention search still returns a name match whose tags do not match")`
- `test("a mention search ranks a product with name and tag matches above one with only the name")`
- `test("hidden products and products without active variants never enter through tags")`
- `test("the mention search with tags stays within its time budget on 10,000 products")`
- `test("the vocabulary lists only tags of offered products of the company, capped by product count")`
- `test("products for reading carry their tag labels and hidden products carry none")`
- `test("the tag-product handler tags a saved product end to end with the fake tagger")`
- `test("products:tag publishes for untagged, stale and other-version products of every company")`

Orders:
- `test("recent photo products include products another chat of the company added by photo in the window and exclude the same chat, other companies and older ones")`
- `test("a screenshot case is saved after the message commits and a re-run keeps the first case")`
- `test("undoing the message of a screenshot pick labels its case corrected in the report")`
- `test("an edit that removes the screenshot item and adds one other product records it as the right product")`
- `test("a review that adds one product after an undo fills the right product of the corrected case")`
- `test("completing a screenshot doubt pending by a later message records the resolved product")`
- `test("expired screenshot cases are deleted per company in batches")`
- `test("the case report counts only, per company or for all companies")`
- `test("trace read prints the message case and records the audit row")`
- `test("screenshot cases are isolated by company under forced row level security")`

### Web E2E

None: no screen changes.

### Evaluation (paid runs, `EVAL_PAID=1`)

- Interpretation suite: `mentionCandidateRecall` before (v1 prompts, no tags) and after (v2 with the tagged fixture catalog). The synonym cases («chompa» → «Suéter tejido», «vestido rojo largo» → «Modelo 015») are found after. No case right with v1 is wrong with v2.
- Identification image suite: every fixture that passes today still passes. New multi-product fixtures (a held product among others, a caption naming a color, two products circled) give the expected result. Mean cost per screenshot is reported and stays at or under US$0.006.

### Pending manual checks

- Run `products:tag` on staging with the real tagger. Observe tags of 20 varied products through a SQL read under the company role, and the mean cost per product in `product_tagged`.
- Send a real live screenshot with several products from a test buyer phone. Observe the added item, or the «Producto no claro» notice with the names-only question.

## 15. Limits and checks during implementation

- Check that no flow deletes `ChatMessage` rows or their images before 90 days. If one does, the case keeps working with a missing photo and the draft records it.
- Check the size of the generated taxonomy JSON (expected a few MB) and its load time and memory in the worker and web processes. Only products composition loads it, at startup, once.
- Check that the release pinned by the build script has Spanish labels for every included category, attribute and value. A missing label fails the build script, not the runtime.
- Measure the tag join in the mention search under forced RLS on 10,000 products. The 1 s budget and its timeout behavior are unchanged.
- Measure screenshot latency (two vision calls, one embedding). It must fit the 85 s attempt deadline with retries; record the p95 in the PR.
- The locator sees the store vocabulary only. A product type the store does not sell yet gives no tags, and image and name still find candidates.
- Candidates without any photo are not shown to the chooser, so a tag or recent product without photos never wins a screenshot.
- Known limit: a screenshot of a hidden product without its QR can match a visible look-alike, as today.
- Known limit: a caption on a screenshot that ends in a doubt is not read (open question 1).

## 16. Implementation plan

### Order and parallelism

```text
Wave 1: T0
Wave 2: T1, T2, T3   (in parallel, each after T0)
Wave 3: T4           (after T3)
```

5 tasks, and why not fewer: T0 is the schema, taxonomy and tag-aware search that T1, T2 and T3 all need, so it frees three parallel tasks. T1 (tagging job), T2 (reader text stages) and T3 (screenshot cascade) touch different folders and each is close to the 1,500-line ceiling, so merging any two goes over it. T4 needs T3's `ScreenshotReading` and edits the same `apply-chat-message.ts` that T3 changes, so it follows it. Merged into T3 it would pass 2,500 lines.

Shared files touched by more than one task (minimal edits, merged in wave order): `products/composition.ts` (T0, T1, T3), `orders/composition.ts` (T2, T3, T4), `apps/core/src/features/orders/application/apply-chat-message.ts` (T3, T4), `prisma/schema.prisma` (T0, T3, T4), `apps/core/package.json` (T1, T4), `apps/core/.env.example` (T1–T4).

### T0. Taxonomy, tag tables and tag-aware search

**Scope:** build script and committed Spanish taxonomy with its license; loader with Zod; `product-tags.ts` domain; `ProductTagging` and `ProductTag` with RLS (migration `_product_tags`); `findMentionCandidates` with `MentionQuery` and the tag score; `findTagVocabulary`; `ProductForReading.tags`; composition wiring with `TEXT_TAG_MATCH_WEIGHT`, `READER_TAG_VOCABULARY_MAX` and `READER_TAG_VOCABULARY_TIMEOUT_MS`. Orders callers of `findMentionCandidates` are adapted to pass `{ words, tagIds: [] }`, so behavior is unchanged until T2.
**Out of scope:** the tagger and the job (T1); extraction and resolution changes (T2); screenshot code (T3).
**Acceptance criteria:**
1. Tag rows inserted by a test for «Suéter tejido» (category sweaters): a mention `{ words: "chompa", tagIds: [sweaters] }` returns it; `{ words: "chompa", tagIds: [] }` does not.
2. «Polo básico» tagged as tank tops: the mention «polo básico» with the t-shirts tag still returns it, ranked after a product that matches both name and tag.
3. A hidden tagged product and another company's tagged product never appear, in the search or the vocabulary.
4. The vocabulary of a store with 2 tagged offered products lists only their tags, with Spanish labels.
5. Every existing reader and search test passes unchanged.
**Tests:** §14 products domain taxonomy and level titles; integration titles from «product tags are isolated…» to «products for reading carry their tag labels…».
**Files:** creates `apps/core/scripts/build-product-taxonomy.ts`, `products/infrastructure/product-tagging/{taxonomy.ts,taxonomy-es.<version>.json,LICENSE-taxonomy}`, `products/domain/product-tags.ts`, `products/application/find-tag-vocabulary.ts`, `products/infrastructure/tag-vocabulary.ts`, the migration; modifies `prisma/schema.prisma`, `products/infrastructure/text-candidates.ts`, `products/application/find-mention-candidates.ts`, `products/domain/reading-product.ts`, `products/infrastructure/reading-products.ts`, `products/composition.ts`, `orders/application/reader/run-reading.ts` (call shape only). Pattern: `products/infrastructure/text-candidates.ts` and the `MessageTrace` migration for RLS.
**Review:** own (new tenant tables with RLS, a search statement under RLS and its time budget).
**Depends on:** nothing.
**Implementation notes:**
- Tag matches run even when a mention has no searched words: `searchMentionsByCoverage` returns no rows today when there are no word pairs, and the screenshot path sends `words: ""` with tags. Pass the tags as a parallel `unnest(mention int[], tag text[])` like the words, count them in their own CTE over `"ProductTag"` with `"companyId" = $company AND "taxonomyId" = ANY(...)` (served by `ProductTag_companyId_taxonomyId_idx`), group by mention and product, and join that CTE to the word matches with a full outer join before `ranked`, with the same offered and sellable filters. It stays one statement in the same transaction and budget.
- The vocabulary is one aggregate statement per read: `"ProductTag"` joined to offered products on `("companyId", id)` with `"companyId" = $company` written explicitly, the active-variant `EXISTS`, `GROUP BY "taxonomyId" ORDER BY count(DISTINCT "productId") DESC, "taxonomyId" LIMIT $limit`. The 300 ms bound is a local `statement_timeout` plus a `maxWait` inside the same budget, as `searchMentionsByCoverage` does; never a timer that leaves the query running.
- `ProductForReading.tags` comes from one query over `"ProductTag"` with `"productId" = ANY(visible ids)`, next to the variants query in `reading-products.ts`; never one query per product.

### T1. Tagging products

**Scope:** `tagProduct` with the level ports; provider-neutral tagger prompt and schema, OpenAI and fake adapters, contract suite; tagging repository with compare-and-set; `product_appearance_changed` event, payload parser, publication in `createProduct` and `saveProduct`; `tag-product` handler and its policy; `products:tag` batch; model prices; env `PRODUCT_TAGGER_PROVIDER`, `_MODEL`, `_PHOTOS`, `_MAX_OPTIONS`, `_TIMEOUT_MS`; logs from §13.
**Out of scope:** using tags in the reader (T2) or the cascade (T3).
**Acceptance criteria:**
1. Creating «Modelo 015» with a red long strappy dress photo (fake tagger scripted to the dress path) stores category dresses with its ancestors and the values color red, length long, sleeve straps.
2. Saving it with blue photos retags it. Saving only a new price publishes nothing and leaves the tags.
3. Two saves in quick succession: the job of the first finds the hash changed and writes nothing. The second's tags remain.
4. A tagger that answers an id outside the options twice fails the job permanently, with one error log and no tags.
5. `products:tag` on a database with an untagged product and a product tagged with another taxonomy version publishes exactly those two.
**Tests:** §14 tag-product application titles, appearance event titles, tagger contract, «the tag-product handler tags a saved product end to end…», «products:tag publishes…».
**Files:** creates `products/application/tag-product.ts`, `products/infrastructure/product-tagging/{product-tagger.ts,openai-product-tagger.ts,fake-product-tagger.ts,product-tagger.contract.ts,tagging-repository.ts}`, `apps/core/scripts/tag-products.ts`; modifies `products/application/{events.ts,create.ts,save-product.ts}`, `products/infrastructure/event-payloads.ts`, `products/composition.ts`, `src/composition/event-handlers.ts`, `src/shared/infrastructure/model-prices.ts` (if a new model is used), `apps/core/package.json`, `.env.example`. Pattern: `products/application/index-product-photos.ts`, `product-matching/openai-product-chooser.ts`, `scripts/index-product-images.ts`.
**Review:** own (external model integration, background job retries and idempotency, compare-and-set transaction).
**Depends on:** T0.
**Implementation notes:**
- `products:tag` reads, per company, every product with its name, its photo ids (`array_agg("imageId" ORDER BY position)`) and its stored tagging (`LEFT JOIN "ProductTagging"`) in one query, computes `tagSourceHash` in code with the same pure function as the job, and publishes only the stale ones. Never one read per product.
- `readTaggingSource` is one round trip (name, ordered photo ids, stored tagging), and the `saveTagging` re-read takes the photo ids in one query ordered by position (served by the `ProductPhoto` primary key).
- `saveTagging` replaces tags with one `DELETE … WHERE "companyId" = $c AND "productId" = $p` and one multi-row insert, never one insert per tag. No model call or image read happens inside the transaction.

### T2. Buyer words to tags in the reader

**Scope:** vocabulary loaded in `runReading`; `ReadingInput.tagVocabulary`; `extraction-v2` and `extraction_confirm-v2` with `tags` per request, parser, renderer and pinned model-text files; `ProductMention.tagIds` passed to the search; `resolution-v2` rendering candidate tags; v2 as default versions; eval fixture catalog tags from a committed fixture file; synonym cases; `mentionCandidateRecall` metric.
**Out of scope:** photos (T3); tagging (T1).
**Acceptance criteria:**
1. With the fixture catalog tagged, «quiero la chompa» adds «Suéter tejido» as a plain item when it is the only candidate (fake stages and real search).
2. «el vestido rojo largo» has «Modelo 015» among the candidates.
3. An extraction that returns a ref outside the vocabulary keeps the request and drops only that tag.
4. A store with no tagged product renders no vocabulary, and its search equals today's.
5. A paid eval run reports `mentionCandidateRecall` for v1 and v2, and no v1-correct case becomes wrong.
**Tests:** §14 orders extraction, resolution and «found only by tags» titles; the evaluation items.
**Files:** modifies `orders/domain/reader/readings.ts`, `orders/application/reader/run-reading.ts`, `orders/infrastructure/reader/stages/extraction/*`, `orders/infrastructure/reader/stages/resolution/*`, `orders/infrastructure/reader/runtime/reader-stages-from-env.ts`, `orders/composition.ts`, `apps/core/evals/{cases,fixtures,lib/metrics.ts,lib/report.ts}`, `.env.example`. Pattern: `extraction_confirm.v1.ts` and its model-text test.
**Review:** own (external model integration: new prompt versions decide what the reader applies to orders).
**Depends on:** T0.

### T3. Screenshot identification

**Scope:** `screenshot-reading.ts` and `model-call.ts`; new cascade (locate, crop, candidates, choose); locator prompt, schema and adapters with contract suite; chooser changed in place; `sharp` crop; `findFirstPhotos`; post-photo deleted; orders `applyPhoto` for `between`, the hand-off and cost in the trace; `photoMiss`; `photo_which_product` question texts (es, pt); `findRecentPhotoProducts` and its concurrent index migration; env `PRODUCT_LOCATOR_PROVIDER`, `_MODEL`, `PRODUCT_MATCH_FINAL_CANDIDATES`, `READER_RECENT_PHOTO_MINUTES`; image eval fixtures. `ScreenshotReading` is returned to `applyPhoto`, but not stored.
**Out of scope:** storing cases and their labels (T4).
**Acceptance criteria:**
1. Five dresses, the seller holding a red one, caption «quiero el rojo» (fake locator and chooser): the red dress is added, one item.
2. Two similar red dresses with a `between` answer: a pending on both, one urgent notice, question «¿Cuál de estos quieres: Modelo 015 o Modelo 022?».
3. Two products circled (`several`): «Producto no reconocido» with «¿Cuál de los productos de la foto quieres? ¿Me mandas una foto solo de ese?» (pt: «Qual dos produtos da foto você quer? Pode me mandar uma foto só dele?»); nothing added.
4. A product QR photo makes no locator or chooser call. A payment screenshot (`not_product`) stays silent.
5. A product another chat added by photo 5 minutes ago is a candidate. At 20 minutes, or from the same chat, it is not.
6. The image eval suite keeps every fixture that passes today. Mean cost per screenshot is reported at or under US$0.006 and written to the trace photo.
**Tests:** §14 screenshot domain and cascade titles, orders screenshot outcome titles, «recent photo products include…», the image evaluation item.
**Files:** creates `products/domain/{screenshot-reading.ts,model-call.ts}`, `products/infrastructure/product-matching/{product-locator.ts,openai-product-locator.ts,product-locator.contract.ts,crop-image.ts}`, `orders/infrastructure/recent-photo-products.ts`, the index migration; modifies `products/application/identify-products-in-image.ts`, `products/infrastructure/product-matching/{product-chooser.ts,openai-product-chooser.ts,product-chooser.contract.ts}`, `products/infrastructure/image-embeddings.ts`, `products/domain/image-identification.ts`, `products/composition.ts`, `orders/application/apply-chat-message.ts`, `orders/domain/{chat-message-outcome.ts,suggested-question.ts,reader/trace.ts}`, `orders/presentation/suggested-question-texts.ts`, `orders/composition.ts`, `apps/core/evals/{identification-image.eval.ts,cases/identification.ts,fixtures}`, `prisma/schema.prisma`, `.env.example`; deletes `product-matching/post-photo.ts` and its test. Pattern: the current `identify-products-in-image.ts` and `openai-product-chooser.ts`.
**Review:** own (external model integration, a cross-chat read of the company, decides products added to orders).
**Depends on:** T0.
**Implementation notes:**
- `findRecentPhotoProducts` is one statement: `"ChatMessageOutcome" o JOIN "ChatMessage" m ON m."companyId" = o."companyId" AND m.id = o."messageId"`, `o."companyId" = $company` written explicitly, `o."createdAt" >= $since AND m."chatId" <> $chat ORDER BY o."createdAt" DESC LIMIT 200`. The limit bounds the rows parsed in code during a busy live, where text outcomes far outnumber photo ones. Declare `@@index([companyId, createdAt])` on `ChatMessageOutcome` in `schema.prisma` so Prisma does not drift from the hand-written `CONCURRENTLY` migration (pattern: `20261010115424_add_product_search_trigram_indexes`).
- `findFirstPhotos` is called once, after the mention search, with the recent and the tags+name ids together, and is one query (`DISTINCT ON ("productId") … ORDER BY "productId", position`, offered products only). Candidate images are read in parallel, as today.
- A photo with a caption reads the store vocabulary at most once per message: the cascade's read is reused by the caption's staged reading when both run.

### T4. Screenshot cases, labels and report

**Scope:** `ScreenshotCase` table, RLS, `SECURITY DEFINER` functions and migration; `saveScreenshotCase` after commit; `resolvedProductId` in the reader transaction; `correctedProductId` in `writeItemsEdit`; `caseLabel` and `summarizeScreenshotCases`; `cases:report` CLI; the case in `trace:read`; the retention job and env `SCREENSHOT_CASE_RETENTION_DAYS`, `SCREENSHOT_CASE_DELETE_BATCH`.
**Out of scope:** threshold tuning; any HTTP route.
**Acceptance criteria:**
1. A screenshot adds «Modelo 015». The seller undoes the message, then adds «Modelo 022» in the review. The case reads corrected with right product «Modelo 022», and `cases:report` counts one corrected sure pick.
2. A doubt case whose pending a later «el 015» completes counts as resolved with «Modelo 015».
3. A case 91 days old is deleted by the job; one 89 days old stays.
4. `cases:report --company <uuid>` prints only counts for that company, and without `--company` for all. A wrong token prints nothing.
5. A failing case insert leaves the message applied and logs `screenshot_case_save_failed`.
**Tests:** §14 orders case titles (unit and integration).
**Files:** creates `orders/domain/screenshot-case.ts`, `orders/application/{save-screenshot-case.ts,report-screenshot-cases.ts,delete-expired-screenshot-cases.ts}`, `orders/infrastructure/screenshot-case-repository.ts`, `orders/presentation/cases-cli.ts`, the migration; modifies `orders/application/apply-chat-message.ts`, `orders/application/edit-order.ts`, `orders/presentation/trace-cli.ts`, `orders/composition.ts`, `src/composition/scheduled-jobs.ts`, `prisma/schema.prisma`, `apps/core/package.json`, `.env.example`. Pattern: `MessageTrace` with `delete-expired-message-traces.ts`, `verdicts-cli.ts` and `verdict-counts.ts`.
**Review:** own (writes inside order-lock transactions, cross-company `SECURITY DEFINER` functions, audited access to buyer screenshots).
**Depends on:** T3.
**Implementation notes:**
- Inside the order-lock transactions, the `correctedProductId` statement runs only when `addedProductIds` has exactly one id, and the `resolvedProductId` statement only when the decided actions complete a pending. Otherwise no query is sent. Both name `"companyId" = $company` explicitly so the planner uses `("companyId", "orderId")` and `("companyId", "pendingId")` on `ScreenshotCase` and the `("companyId", "messageId", …)` unique index of `OrderItemChange` for the `EXISTS`.
- `screenshot_case_counts` takes the verdict through `LEFT JOIN LATERAL (… "OrderItemChange" WHERE "companyId" = c."companyId" AND "messageId" = c."messageId" AND kind = 'added' ORDER BY seq LIMIT 1)`, so a message with several change rows still counts as one case. The all-companies scope scans the table, which the 90-day retention bounds; the per-company scope uses `("companyId", "messageAt")`.
- The retention job deletes per company in batches of `SCREENSHOT_CASE_DELETE_BATCH` through `("companyId", "expiresAt")`, one short transaction per batch, exactly like `delete-expired-message-traces`.

### Final verification

- After deploy: run `products:tag` once, then check `product_tagged` counts against the number of products, and the mean cost per tagged product.
- On staging with real models: a live screenshot with several products from a test phone, and «quiero la chompa» against a store with «Suéter tejido». Record the outcomes and the screenshot p95 in the PR.
- Paid eval runs for T2 and T3, attached to the PR.

## 17. Open items and questions

Questions (answer with the option number):

1. When a screenshot ends in a doubt between 2 to 4 products, is its caption («quiero el rojo en M x2») read for the variant and quantity of the pending?
   (1) No: the pending holds the products only, quantity 1, and a later answer gives the variant as with any «Producto no claro». Recommended: it reuses the existing product-doubt pending without a reading step, at no extra cost.
   (2) Yes: the doubt runs one extraction and resolution against the candidates and keeps the values every candidate sells and the quantity. It costs about US$0.001 and 3 s more per doubtful screenshot, plus a new pending path in the reader.

Decided unless objected:
- Excluded taxonomy verticals: vehicles and parts, business and industrial, software, gift cards, bundles, religious and ceremonial, mature.
- Levels descend until the options fit in 300. Up to 3 photos per product. «Otro» is offered at every category level.
- Category tags include the ancestors below the vertical, so «Vestidos» matches a product tagged «Vestidos de fiesta».
- Tag score weight 0.5 per matched tag, added to the name score. The vocabulary is capped at 300 tags and 300 ms.
- The locator gets the store vocabulary, not the whole taxonomy.
- The post-photo row cut is removed. Dim brightening is applied to the crop.
- Candidates: up to 2 recent ones first, then image and tags+name alternating, 6 in total. Candidates without a photo are dropped.
- An invalid locate answer, or an invalid choose answer, ends as «Producto no reconocido» and never as «No pudimos revisar un mensaje».
- Recent boost comes from `ChatMessageOutcome` (`added` and `variant_missing` by `qr` or `visual`), with a new index on `(companyId, createdAt)`.
- The case references the message's image and caption, and stores the crop as a box. It lives in orders. Kept and corrected labels are derived from the existing verdicts; only the resolved and right products are stored.
- The right product of a corrected case is the single new product of the next edit or review of that order.
- `cases:report` uses the trace readers' token. The case is printed by `trace:read`.
- `tag-product` queue: concurrency 2, 5 retries from 30 s.
