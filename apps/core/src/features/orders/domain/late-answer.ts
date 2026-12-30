import { isRecognized, type ChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import type { LiveResolution, PendingResolutionId } from "@core/src/features/orders/domain/pending-resolution";
import type { KnownValues } from "@core/src/features/orders/domain/pending-transitions";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import { messageWords } from "@core/src/shared/domain/message-words";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

export type LateAnswer =
  /** Only a size or color of a product the seller decided about. `satisfied`: the order already has those values of it. */
  | Readonly<{ kind: "value_only"; resolutionId: PendingResolutionId; satisfied: boolean }>
  /** The first text that asks for what the seller added and the order still has. */
  | Readonly<{ kind: "repeat"; resolutionId: PendingResolutionId }>
  | Readonly<{ kind: "none" }>;

export type LateAnswerOrderItem = Readonly<{ productId: ProductId | null; variantId: VariantId; variantAttributes: KnownValues }>;

const none: LateAnswer = { kind: "none" };

type Words = readonly string[];
/** A value of an attribute found in the text, at these word positions. */
type Mention = Readonly<{ name: string; value: string; from: number; to: number }>;

const occurrences = (text: Words, words: Words): readonly number[] => (words.length === 0 ? []
  : text.flatMap((_word, start) => (words.every((word, offset) => text[start + offset] === word) ? [start] : [])));

/** The values of the product the text names; a value inside a longer one («Azul» in «Azul marino») is that longer one. */
function mentionsOf(text: Words, product: ProductForReading): readonly Mention[] {
  const found = product.attributes.flatMap(({ name, values }) => values.flatMap((value) => {
    const words = messageWords(value);
    return occurrences(text, words).map((from): Mention => ({ name, value, from, to: from + words.length }));
  }));
  return found.filter((mention) => !found.some((other) => other.from <= mention.from && other.to >= mention.to && other.to - other.from > mention.to - mention.from));
}

const attributeWords = (product: ProductForReading): ReadonlySet<string> => new Set(product.attributes.flatMap(({ name }) => messageWords(name)));

function allCovered(text: Words, mentions: readonly Mention[], words: ReadonlySet<string>): boolean {
  return text.every((word, index) => words.has(word) || mentions.some(({ from, to }) => index >= from && index < to));
}

/** The products a resolution decided about: the added one, or those of a declined pending. */
const productIdsOf = (resolution: LiveResolution): readonly ProductId[] => (resolution.kind === "added" ? [resolution.item.productId] : resolution.productIds);

const newestFirst = (resolutions: readonly LiveResolution[]) => [...resolutions].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());

function valueOnly(text: Words, resolutions: readonly LiveResolution[], products: ReadonlyMap<ProductId, ProductForReading>,
  orderItems: readonly LateAnswerOrderItem[]): LateAnswer {
  const found = newestFirst(resolutions).flatMap((resolution) => productIdsOf(resolution).flatMap((productId) => {
    const product = products.get(productId);
    if (!product) return [];
    const mentions = mentionsOf(text, product);
    if (mentions.length === 0 || !allCovered(text, mentions, attributeWords(product))) return [];
    const has = (attributes: KnownValues) => mentions.every(({ name, value }) => attributes[name] === value);
    if (!product.variants.some(({ variantAttributes }) => has(variantAttributes))) return [];
    return [{ resolutionId: resolution.id, satisfied: orderItems.some((item) => item.productId === productId && has(item.variantAttributes)) }];
  }));
  const chosen = found.find(({ satisfied }) => satisfied) ?? found[0];
  return chosen ? { kind: "value_only", ...chosen } : none;
}

/** The products an action acts on; null when it cannot be told. */
function touchedBy(action: ResolvedChatAction, productOfVariant: ReadonlyMap<VariantId, ProductId>): readonly ProductId[] | null {
  const ofVariant = (variantId: VariantId) => {
    const productId = productOfVariant.get(variantId);
    return productId ? [productId] : null;
  };
  switch (action.kind) {
    case "add": return [action.identification.productId];
    case "resolve_pending": return [action.productId];
    case "advance_pending": return [action.request.productId];
    case "draft_pending": return action.draft.subject.kind === "variant" ? [action.draft.subject.productId] : action.draft.subject.candidates;
    case "remove": case "set_quantity": case "increase_quantity": case "lower_quantity": case "set_mentioned_price": case "change_variant": case "change_unfound_item":
      return action.target.kind === "variant" ? ofVariant(action.target.variantId) : null;
    case "set_photo_item_quantity": return ofVariant(action.variantId);
    case "report": {
      const { outcome } = action;
      if (outcome.kind === "not_clear") return outcome.productIds;
      return "productId" in outcome && outcome.productId ? [outcome.productId] : null;
    }
    case "caption_doubt": return [action.productId];
    case "refuse_value": return action.outcome.kind === "variant_not_available" ? [action.outcome.productId] : null;
    case "change_pending_quantity": case "decline_pending": case "ready": return null;
  }
}

function repeat(text: Words, resolutions: readonly LiveResolution[], products: ReadonlyMap<ProductId, ProductForReading>, alive: readonly ChatPending[],
  orderItems: readonly LateAnswerOrderItem[], decided: readonly ResolvedChatAction[]): LateAnswer {
  const productOfVariant = new Map(orderItems.flatMap((item) => (item.productId ? [[item.variantId, item.productId] as const] : [])));
  const touched = decided.map((action) => touchedBy(action, productOfVariant));
  const pendingProducts = new Set(alive.filter(isRecognized).flatMap(({ subject }) => (subject.kind === "variant" ? [subject.productId] : subject.candidates)));
  const found = newestFirst(resolutions).find((resolution) => {
    if (resolution.kind !== "added" || resolution.repeatedAt || pendingProducts.has(resolution.item.productId)) return false;
    const { productId, variantId, productName, variantAttributes } = resolution.item;
    // Once the seller removed it, asking for it again is a new request.
    if (!orderItems.some((item) => item.variantId === variantId)) return false;
    const product = products.get(productId);
    if (!product) return false;
    const nameWords = new Set(messageWords(productName));
    // A value written with the product's own name is the name, not a choice of variant.
    const mentions = mentionsOf(text, product).filter(({ from, to }) => !text.slice(from, to).every((word) => nameWords.has(word)));
    if (!text.some((word) => nameWords.has(word))) return false;
    if (!allCovered(text, mentions, new Set([...nameWords, ...attributeWords(product)]))) return false;
    if (mentions.some(({ name, value }) => variantAttributes[name] !== value)) return false;
    if ([...nameWords].every((word) => text.includes(word))) return true;
    return touched.length > 0 && touched.every((products) => products !== null && products.length > 0 && products.every((id) => id === productId));
  });
  return found ? { kind: "repeat", resolutionId: found.id } : none;
}

/**
 * Whether a buyer's text answers something the seller already decided, from the words of the text, the live resolutions and the catalog alone.
 * No word list of any language is used: «otro», «quiero» or any word the catalog does not know falls to today's rules.
 */
export function lateAnswerOf(text: string, resolutions: readonly LiveResolution[], products: ReadonlyMap<ProductId, ProductForReading>,
  alive: readonly ChatPending[], orderItems: readonly LateAnswerOrderItem[], decided: readonly ResolvedChatAction[]): LateAnswer {
  const words = messageWords(text);
  if (words.length === 0 || resolutions.length === 0) return none;
  // A size or color goes to a pending that still waits for one.
  if (!alive.some(isRecognized)) {
    const value = valueOnly(words, resolutions, products, orderItems);
    if (value.kind !== "none") return value;
  }
  return repeat(words, resolutions, products, alive, orderItems, decided);
}

/** The products the rule needs from the catalog. */
export const productsOfResolutions = (resolutions: readonly LiveResolution[]): readonly ProductId[] => [...new Set(resolutions.flatMap(productIdsOf))];
