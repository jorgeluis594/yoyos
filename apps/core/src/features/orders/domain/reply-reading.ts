import type { ChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import { normalizeValue, resolveVariant, type AttributeChoice, type KnownValues } from "@core/src/features/orders/domain/pending-transitions";
import { maxUnavailableValueLength, type ReplyReading, type UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import type { IntentReading } from "@core/src/features/orders/domain/reader/readings";
import type { ProductId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

/** `unavailable` covers an invalid answer and a caption nothing read; `no_text` is a photo alone. */
export function replyFactsOf(said: IntentReading | null, photoAlone: boolean): ReplyReading["facts"] {
  if (!said?.reply) return photoAlone ? "no_text" : "unavailable";
  const { facts } = said.reply;
  return facts === "unavailable" ? facts : { language: said.language, ...facts };
}

export const replyIntentOf = (said: IntentReading | null): ReplyReading["intent"] => (!said ? null : said.kind === "no_intent" ? said.reason : said.kind);

/** What the reading answered of one request on one product. */
export type AskedChoice = Readonly<{
  productId: ProductId;
  values: readonly AttributeChoice[];
  /** Value words no value of the product fits; `attribute` null: the product has no such option. */
  unmatched: readonly Readonly<{ attribute: string | null; text: string }>[];
  /** What the line or pending the request is about already holds. */
  base: KnownValues;
}>;

const notCatalogLike = /@|https?:|www\.|\p{Sc}|\bS\/\s?\d|[\p{L}\p{N}]\.[a-z]{2,}(?:\/|\b)/iu;
/** A value kept of the buyer's words: short, with no address, e-mail or currency. */
const keepable = (value: string, addresses: readonly string[]): boolean => value.trim() !== "" && value.length <= maxUnavailableValueLength
  && !notCatalogLike.test(value) && !addresses.some((address) => normalizeValue(address).includes(normalizeValue(value)) || normalizeValue(value).includes(normalizeValue(address)));

const attributeOf = (product: ProductForReading, name: string) => product.attributes.find((attribute) => normalizeValue(attribute.name) === normalizeValue(name));
const sells = (product: ProductForReading, attribute: string, value: string) =>
  attributeOf(product, attribute)?.values.some((candidate) => normalizeValue(candidate) === normalizeValue(value)) ?? false;

/** Each value exists, but no sellable variant has them together: the values in the product's order of options. */
function missingCombination(product: ProductForReading, choices: readonly AttributeChoice[]): UnavailableChoice | null {
  if (choices.length < 2 || resolveVariant(product, {}, choices).kind !== "not_offered") return null;
  const values = product.attributes.flatMap(({ name }) => {
    const choice = choices.findLast((candidate) => normalizeValue(candidate.name) === normalizeValue(name));
    return choice ? [{ attribute: name, value: choice.value }] : [];
  });
  return values.length > 1 ? { kind: "combination", productId: product.productId, values } : null;
}

function choicesOf(product: ProductForReading, asked: AskedChoice, addresses: readonly string[]): readonly UnavailableChoice[] {
  const unsold = asked.unmatched.flatMap(({ attribute, text }): UnavailableChoice[] => {
    const option = attribute === null ? undefined : attributeOf(product, attribute);
    return option && !sells(product, option.name, text) && keepable(text, addresses) ? [{ kind: "value", productId: product.productId, attribute: option.name, value: text }] : [];
  });
  if (asked.unmatched.length > 0 || asked.values.length === 0) return unsold;
  const alone = missingCombination(product, asked.values);
  const given = new Set(asked.values.map(({ name }) => normalizeValue(name)));
  const kept = Object.entries(asked.base).flatMap(([name, value]) => (given.has(normalizeValue(name)) ? [] : [{ name, value }]));
  const combination = alone ?? missingCombination(product, [...kept, ...asked.values]);
  return combination ? [combination] : [];
}

/**
 * What the message asked that the store does not sell, each once, for the outcomes that say so. A value of an option the product does not have, or
 * one that is not catalog-like, is left to the seller.
 */
export function unavailableChoices(input: Readonly<{
  outcomes: readonly ChatMessageOutcome[];
  asked: readonly AskedChoice[];
  products: readonly ProductForReading[];
  /** The values the caption asks that its photo contradicts, with the kind of option the search named. */
  photoAsked: readonly Readonly<{ attribute: string; value: string }>[];
  addresses: readonly string[];
}>): readonly UnavailableChoice[] {
  const found = input.outcomes.flatMap((outcome): readonly UnavailableChoice[] => {
    if (outcome.kind === "asked_variant_not_found") {
      return input.photoAsked.filter(({ value }) => keepable(value, input.addresses)).map(({ value }) => ({ kind: "photo_model", value }));
    }
    if (outcome.kind !== "variant_not_available") return [];
    const product = input.products.find(({ productId }) => productId === outcome.productId);
    if (!product) return [];
    const read = input.asked.filter(({ productId }) => productId === product.productId).flatMap((asked) => choicesOf(product, asked, input.addresses));
    if (read.length) return read;
    return input.photoAsked.flatMap(({ attribute, value }) => choicesOf(product, { productId: product.productId, values: [], unmatched: [{ attribute, text: value }], base: {} }, input.addresses));
  });
  return [...new Map(found.map((choice) => [JSON.stringify(choice), choice])).values()];
}
