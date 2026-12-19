import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ImageReadError } from "@core/src/shared/images/application/images";
import type { ImageId, ProductId } from "@core/src/features/products/domain/product";
import type { ImageBytes } from "@core/src/features/products/domain/image-identification";
import type { ModelCallSummary } from "@core/src/features/products/domain/model-call";
import type { ProductTagging, Taxonomy, TaxonomyAttribute, TaxonomyId, TaxonomyOption } from "@core/src/features/products/domain/product-tags";
import { categoryPathLabel } from "@core/src/features/products/domain/product-tags";
import { attributesToAsk, buildProductTagging, optionsAt, parseAttributeChoice, parseNodeChoice, tagSourceHash, type NodeChoice, type TaggedValues } from "@core/src/features/products/domain/tagging-levels";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;

/** Retry policy of the `tag-product` job (initial values, adjustable); this module stays free of runtime imports so event-handlers can read it while loading. */
export const tagProductPolicy = { concurrency: 2, retries: 5, retryDelaySeconds: 30, exponentialBackoff: true, retryDelayMaxSeconds: 600, expireInSeconds: 180 } as const;

export type TaggingSubject = Readonly<{ name: string; photos: readonly ImageBytes[] }>;
export type TaggerError = Readonly<{ code: "TAGGER_UNAVAILABLE" | "INVALID_TAGGER_RESPONSE"; call: ModelCallSummary | null; message: string }>;
export type ChooseTaxonomyNode = (subject: TaggingSubject, options: readonly TaxonomyOption[], signal: AbortSignal) =>
  Promise<Result<Readonly<{ choice: string; call: ModelCallSummary }>, TaggerError>>;
export type ChooseAttributeValues = (subject: TaggingSubject, category: TaxonomyOption, attributes: readonly TaxonomyAttribute[], signal: AbortSignal) =>
  Promise<Result<Readonly<{ values: readonly Readonly<{ attributeId: string; valueIds: readonly string[] }>[]; call: ModelCallSummary }>, TaggerError>>;

/** What tagging reads of a product: its name, its photos in position order and the tagging it already has. */
export type TaggingSource = Readonly<{ name: string; photoIds: readonly ImageId[]; stored: Readonly<{ sourceHash: string; taxonomyVersion: string }> | null }>;

export type TagProductInput = Readonly<{ productId: ProductId }>;
export type TagProductError = Readonly<{
  code: "PERSISTENCE_UNAVAILABLE" | "IMAGE_STORAGE_UNAVAILABLE" | "TAGGER_UNAVAILABLE" | "INVALID_TAGGER_RESPONSE" | "INVALID_STORED_DATA";
  message: string;
  /** The model calls made before the failure, so the handler can log their cost. */
  calls: readonly ModelCallSummary[];
}>;
export type TagProductOutcome = Readonly<{ kind: "tagged" | "other" | "unchanged" | "superseded" | "product_gone"; calls: readonly ModelCallSummary[] }>;
export type TagProductDependencies = Readonly<{
  taxonomy: Taxonomy;
  readTaggingSource: (id: ProductId) => Promise<Result<TaggingSource | null, PersistenceError | InvalidStoredData>>;
  readImage: (id: ImageId) => Promise<Result<ImageBytes, ImageReadError>>;
  chooseTaxonomyNode: ChooseTaxonomyNode;
  chooseAttributeValues: ChooseAttributeValues;
  /** Compare-and-set on the source hash: `superseded` when the product changed while it was being tagged. */
  saveTagging: (productId: ProductId, tagging: ProductTagging) => Promise<Result<"saved" | "superseded" | "product_gone", PersistenceError | InvalidStoredData>>;
  maxOptions: number;
  /** Attributes with more values than this are not asked (the provider caps the choices of one question). */
  maxAttributeValues: number;
  photosPerProduct: number;
}>;

const fail = (code: TagProductError["code"], message: string, calls: readonly ModelCallSummary[]) => err<TagProductError>({ code, message, calls });

async function readPhotos(ids: readonly ImageId[], deps: TagProductDependencies): Promise<Result<readonly ImageBytes[], Readonly<{ code: TagProductError["code"]; message: string }>>> {
  const photos: ImageBytes[] = [];
  for (const id of ids.slice(0, deps.photosPerProduct)) {
    const image = await deps.readImage(id);
    if (image.success) photos.push(image.data);
    else if (image.error.code !== "IMAGE_NOT_FOUND") return err({ code: image.error.code === "PERSISTENCE_UNAVAILABLE" ? "PERSISTENCE_UNAVAILABLE" : "IMAGE_STORAGE_UNAVAILABLE", message: image.error.message });
  }
  return ok(photos);
}

type LevelFailure = Readonly<{ code: TagProductError["code"]; message: string }>;

/** One level: asks the tagger and rejects an id that was not offered; one more ask is allowed for such an answer before it is permanent. */
async function chooseLevel(subject: TaggingSubject, options: readonly TaxonomyOption[], deps: TagProductDependencies, signal: AbortSignal, calls: ModelCallSummary[]): Promise<Result<NodeChoice, LevelFailure>> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const answer = await deps.chooseTaxonomyNode(subject, options, signal);
    if (!answer.success) {
      if (answer.error.call) calls.push(answer.error.call);
      return err({ code: answer.error.code, message: answer.error.message });
    }
    calls.push(answer.data.call);
    const choice = parseNodeChoice(options, answer.data.choice);
    if (choice) return ok(choice);
  }
  return err({ code: "INVALID_TAGGER_RESPONSE", message: "The tagger answered a category that was not offered" });
}

async function chooseCategory(subject: TaggingSubject, deps: TagProductDependencies, signal: AbortSignal, calls: ModelCallSummary[]): Promise<Result<NodeChoice, LevelFailure>> {
  let node: TaxonomyId | null = null;
  for (;;) {
    const level = optionsAt(deps.taxonomy, node, deps.maxOptions);
    const choice = await chooseLevel(subject, level.options, deps, signal, calls);
    if (!choice.success || choice.data === "other" || level.flattened) return choice;
    // Choosing the node itself, or a node with nothing below it, ends the descent.
    if (choice.data === node || !deps.taxonomy.nodes.get(choice.data)?.children.length) return choice;
    node = choice.data;
  }
}

async function chooseValues(subject: TaggingSubject, category: TaxonomyId, deps: TagProductDependencies, signal: AbortSignal, calls: ModelCallSummary[]): Promise<Result<TaggedValues, LevelFailure>> {
  const attributes = attributesToAsk(deps.taxonomy, category, deps.maxAttributeValues);
  if (!attributes.length) return ok([]);
  const option = { id: category, label: categoryPathLabel(deps.taxonomy, category) ?? category };
  const answer = await deps.chooseAttributeValues(subject, option, attributes, signal);
  if (!answer.success) {
    if (answer.error.call) calls.push(answer.error.call);
    return err({ code: answer.error.code, message: answer.error.message });
  }
  calls.push(answer.data.call);
  return ok(parseAttributeChoice(deps.taxonomy, category, answer.data.values));
}

/** Tags one product: descends the taxonomy level by level, picks the category's attribute values and saves the result unless the product changed meanwhile. */
export async function tagProduct(input: TagProductInput, deps: TagProductDependencies, signal: AbortSignal): Promise<Result<TagProductOutcome, TagProductError>> {
  const calls: ModelCallSummary[] = [];
  const read = await deps.readTaggingSource(input.productId);
  if (!read.success) return fail(read.error.code, read.error.message, calls);
  const source = read.data;
  if (!source) return ok({ kind: "product_gone", calls });
  const sourceHash = tagSourceHash(source.name, source.photoIds);
  if (source.stored?.sourceHash === sourceHash && source.stored.taxonomyVersion === deps.taxonomy.version) return ok({ kind: "unchanged", calls });
  const photos = await readPhotos(source.photoIds, deps);
  if (!photos.success) return fail(photos.error.code, photos.error.message, calls);
  const subject: TaggingSubject = { name: source.name, photos: photos.data };
  const choice = await chooseCategory(subject, deps, signal, calls);
  if (!choice.success) return fail(choice.error.code, choice.error.message, calls);
  const values = choice.data === "other" ? ok([] as TaggedValues) : await chooseValues(subject, choice.data, deps, signal, calls);
  if (!values.success) return fail(values.error.code, values.error.message, calls);
  const tagging = buildProductTagging(deps.taxonomy, choice.data, values.data, { sourceHash, taxonomyVersion: deps.taxonomy.version });
  const saved = await deps.saveTagging(input.productId, tagging);
  if (!saved.success) return fail(saved.error.code, saved.error.message, calls);
  return ok({ kind: saved.data === "saved" ? tagging.kind : saved.data, calls });
}
