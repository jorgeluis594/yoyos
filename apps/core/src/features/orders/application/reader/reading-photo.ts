import { comparableValue, soldAsWritten } from "@core/src/features/orders/domain/reader/choose-photo-product";
import { numberPhotoProducts } from "@core/src/features/orders/domain/reader/photo-refs";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductMention, ReadingInput, ReadingPhoto, RequestRef } from "@core/src/features/orders/domain/reader/readings";
import type { PhotoSearch } from "@core/src/features/products/domain/photo-search";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

/** What the search of the message's photo answered, with the catalog data of the products it names. */
export type MessagePhoto = Readonly<{ search: PhotoSearch; products: readonly ProductForReading[] }>;

/** A same-model product may be added or mapped only from this certainty on. */
const certain = 0.8;
const maxSameModelMentions = 3;

/**
 * The reading input with the message's photo. The references are numbered again over all photos, the message's own first, so that a product has one
 * reference wherever it appears. A product the catalog no longer offers gets none.
 */
export function withPhoto(input: ReadingInput, photo: MessagePhoto | null): ReadingInput {
  const current: ReadingPhoto | null = photo && {
    result: photo.search.result, seen: photo.search.seen, askedValues: photo.search.askedValues,
    products: photo.search.products.flatMap(({ productId, role, shows }) => {
      const product = photo.products.find((candidate) => candidate.productId === productId);
      return product && !product.hidden ? [{ ref: "P1" as const, productId, name: product.name, role, shows }] : [];
    }) as unknown as ReadingPhoto["products"],
  };
  const [own, ...others] = numberPhotoProducts([current, ...input.context.map((message) => message.photo ?? null)]);
  return { ...input, photo: own as ReadingPhoto | null,
    context: input.context.map((message, index) => (others[index] ? { ...message, photo: others[index] as NonNullable<typeof message.photo> } : message)) };
}

const shownOf = (photo: MessagePhoto): ProductForReading | null => {
  const id = photo.search.products.find(({ role }) => role === "shown")?.productId;
  return photo.products.find((product) => product.productId === id) ?? null;
};

/** Whether the caption asks for a value the photo's product may not have, which needs an answer even when no request carries it. */
export function asksValues(photo: MessagePhoto | null): boolean {
  if (!photo || (photo.search.result !== "found" && photo.search.result !== "not_found")) return false;
  const shown = shownOf(photo);
  return photo.search.askedValues.some(({ value, inPhoto }) => inPhoto === "no" || (inPhoto === "unknown" && shown !== null && !soldAsWritten(shown, value)));
}

const has = (product: ProductForReading, shows: readonly number[], position: number, value: string): boolean => shows.includes(position)
  || soldAsWritten(product, value) !== null || ` ${comparableValue(product.name)} `.includes(` ${comparableValue(value)} `);

/** The same-model products a request about the photo could end up on: certain, and with some value the caption asks and the photo does not show. */
export function sameModelChoices(photo: MessagePhoto | null): readonly Readonly<{ product: ProductForReading; shows: readonly number[] }>[] {
  if (!photo) return [];
  return photo.search.products.flatMap(({ productId, role, confidence, shows }) => {
    const product = photo.products.find((candidate) => candidate.productId === productId);
    if (!product || product.hidden || role !== "same_model" || (confidence ?? 0) < certain) return [];
    const asked = photo.search.askedValues.some(({ value, inPhoto }, position) => inPhoto !== "yes" && has(product, shows, position, value));
    return asked ? [{ product, shows }] : [];
  }).slice(0, maxSameModelMentions);
}

const quoteOf = (text: string) => ({ source: "current" as const, text });

/** `V1…` for each asked value the catalog does not settle letter by letter on the shown product, and `V1s…` for the same value on the same model it could go to. */
export function askedMentions(photo: MessagePhoto | null): readonly ProductMention[] {
  if (!photo) return [];
  const shown = shownOf(photo);
  if (!shown) return [];
  const choices = sameModelChoices(photo);
  const mention = (request: string, value: string, productId: ProductId): ProductMention => ({ request: request as RequestRef, words: quoteOf(value),
    values: [{ attributeWords: null, valueWords: quoteOf(value) }], candidateIds: [productId], valuesOnly: true, asked: true });
  const unsettled = photo.search.askedValues.map(({ value }, position) => ({ value, position })).filter(({ value }) => !soldAsWritten(shown, value));
  return [
    ...unsettled.map(({ value, position }) => mention(`V${position + 1}`, value, shown.productId)),
    ...unsettled.flatMap(({ value, position }) => {
      const same = choices.find(({ product, shows }) => has(product, shows, position, value));
      return same ? [mention(`V${position + 1}s`, value, same.product.productId)] : [];
    }),
  ];
}

/** `R1s1…`: the values of a request that points at the photo or names a product, on each same model it could go to. */
export function sameModelMentions(requests: readonly VerifiedRequest[], photo: MessagePhoto | null): readonly ProductMention[] {
  const choices = sameModelChoices(photo);
  return requests.flatMap(({ request }) => {
    const [first] = request.values;
    if (!first || (request.target.kind !== "photo_same_message" && request.target.kind !== "named")) return [];
    return choices.map(({ product }, index): ProductMention => ({ request: `${request.request}s${index + 1}` as RequestRef, words: first.valueWords,
      values: request.values, candidateIds: [product.productId], valuesOnly: true }));
  });
}
