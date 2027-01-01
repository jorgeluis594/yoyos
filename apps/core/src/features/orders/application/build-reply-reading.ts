import { ok } from "@shared/functional";
import type { AppError, Result } from "@shared/result";
import type { Promotion } from "@shared/discounts";
import type { VariantPricing } from "@shared/volume-prices";
import { asksLowerPrice, cheapestUnitPrice } from "@core/src/features/orders/domain/lower-price";
import { takingMaskOf } from "@core/src/features/orders/domain/reader/masking";
import { replyFactsOf, replyIntentOf, unavailableChoices, type AskedChoice } from "@core/src/features/orders/domain/reply-reading";
import type { ReplyReading } from "@core/src/features/orders/domain/reply-facts";
import { conflictsWithKnown, type KnownValues } from "@core/src/features/orders/domain/pending-transitions";
import type { ResolvedChatAction } from "@core/src/features/orders/domain/chat-order";
import type { ChatMessageOutcome } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatPendingId, StoredChatPending } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderItem } from "@core/src/features/orders/domain/order";
import type { CheckedAction } from "@core/src/features/orders/domain/reader/check-requests";
import type { IntentReading, ProductResolution, ReadingInput } from "@core/src/features/orders/domain/reader/readings";
import type { VerifiedRequest } from "@core/src/features/orders/domain/reader/quotes";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";

/** What the stages read and answered of the message, for the facts only the transaction can finish. */
export type ReadEvidence = Readonly<{
  input: ReadingInput;
  requests: readonly VerifiedRequest[];
  resolutions: readonly ProductResolution[];
  products: readonly ProductForReading[];
}>;

export type BuildReplyReadingInput = Readonly<{
  /** What the intent stage answered; null when nothing read the text. */
  said: IntentReading | null;
  photoAlone: boolean;
  payment: ReplyReading["payment"];
  evidence: ReadEvidence | null;
  photoAsked: readonly Readonly<{ attribute: string; value: string }>[];
  decided: readonly Readonly<{ checked: CheckedAction }>[];
  outcomes: readonly ChatMessageOutcome[];
  /** The order's lines after the message and the product of each. */
  lines: readonly OrderItem[];
  productIds: ReadonlyMap<VariantId, ProductId>;
  /** The pendings before the message, and after it. */
  pendings: readonly StoredChatPending[];
  pendingsAfter: readonly StoredChatPending[];
}>;

export type BuildReplyReadingDependencies<E extends AppError> = Readonly<{
  findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, E>>;
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, E>>;
}>;

const pendingById = (input: BuildReplyReadingInput, id: ChatPendingId) =>
  input.pendings.find((pending) => pending.id === id) ?? input.pendingsAfter.find((pending) => pending.id === id);
const productsOf = (pending: StoredChatPending): readonly ProductId[] => (pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates);

/** The values the line or pending a request points at already holds, for one of its products. */
function baseOf(input: BuildReplyReadingInput, evidence: ReadEvidence, ref: string, productId: ProductId): KnownValues {
  const request = evidence.requests.find((entry) => entry.request.request === ref)?.request;
  const target = request?.target;
  if (target?.kind === "item") return evidence.input.items.find((item) => item.ref === target.ref)?.variantAttributes ?? {};
  if (target?.kind === "pending") {
    const pendingId = evidence.input.pendings.find((entry) => entry.ref === target.ref)?.pendingId;
    return (pendingId && pendingById(input, pendingId)?.known) || {};
  }
  const [only, ...more] = input.pendings.filter((pending) => productsOf(pending).includes(productId));
  return only && more.length === 0 ? only.known : {};
}

function askedOf(input: BuildReplyReadingInput): readonly AskedChoice[] {
  const { evidence } = input;
  if (!evidence) return [];
  return evidence.resolutions.flatMap((resolution): AskedChoice[] => {
    if (resolution.kind === "none") return [];
    const values = (resolution.values ?? []).map(({ attribute, value }) => ({ name: attribute, value }));
    const unmatched = resolution.kind === "chosen" ? (resolution.unmatched ?? []).map(({ attribute, text }) => ({ attribute: attribute ?? null, text })) : [];
    const productIds = resolution.kind === "chosen" ? [resolution.productId] : resolution.productIds;
    return productIds.map((productId) => ({ productId, values, unmatched, base: baseOf(input, evidence, resolution.request, productId) }));
  });
}

/** What a priced request is about: a line of the order, or the products and values of a pending. */
type Priced = Readonly<{ variantId: VariantId }> | Readonly<{ productIds: readonly ProductId[]; known: KnownValues; quantity: number | null }>;

function pricedOf(input: BuildReplyReadingInput, evidence: ReadEvidence, ref: string, action: ResolvedChatAction | undefined): Priced | null {
  const values = (): KnownValues => {
    const resolution = evidence.resolutions.find(({ request }) => request === ref);
    return resolution?.kind === "chosen" ? Object.fromEntries(resolution.values.map(({ attribute, value }) => [attribute, value])) : {};
  };
  const ofPending = (pendingId: ChatPendingId, extra: KnownValues = {}, productId?: ProductId): Priced | null => {
    const pending = pendingById(input, pendingId);
    return pending ? { productIds: productId ? [productId] : productsOf(pending), known: { ...pending.known, ...extra }, quantity: pending.quantity } : null;
  };
  switch (action?.kind) {
    case "add": return { variantId: action.item.variantId };
    case "change_variant": return action.to.kind === "resolved" ? { variantId: action.to.item.variantId } : null;
    case "remove": case "set_quantity": case "increase_quantity": case "lower_quantity": case "set_mentioned_price":
      return action.target.kind === "variant" ? { variantId: action.target.variantId } : null;
    case "set_photo_item_quantity": return { variantId: action.variantId };
    case "change_pending_quantity": return ofPending(action.pendingId);
    case "advance_pending": return ofPending(action.request.pendingId, Object.fromEntries(action.request.values.map(({ name, value }) => [name, value])), action.request.productId);
    case "draft_pending": return { productIds: action.draft.subject.kind === "variant" ? [action.draft.subject.productId] : action.draft.subject.candidates, known: action.draft.known, quantity: action.draft.quantity };
    default: {
      // A change to a variant that does not exist is reported: the price is about the line that stays.
      if (action?.kind === "report" && action.outcome.kind === "variant_not_available") {
        const { productId } = action.outcome;
        return { productIds: [productId], known: baseOf(input, evidence, ref, productId), quantity: null };
      }
      const resolution = evidence.resolutions.find(({ request }) => request === ref);
      return resolution?.kind === "chosen" ? { productIds: [resolution.productId], known: values(), quantity: null } : null;
    }
  }
}

const fits = (attributes: Readonly<Record<string, string>>, known: KnownValues) => !conflictsWithKnown(attributes, Object.entries(known).map(([name, value]) => ({ name, value })));

/** Whether one of the prices this message said is below what the order charges, or would charge, for the same units. */
async function lowerPriceOf<E extends AppError>(input: BuildReplyReadingInput, deps: BuildReplyReadingDependencies<E>): Promise<Result<boolean, E>> {
  const { evidence } = input;
  if (!evidence) return ok(false);
  for (const { request } of evidence.requests) {
    const { price, quantity } = request;
    if (!price || price.currency !== "order") continue;
    const stated = { amount: price.amount, per: price.basis };
    const priced = pricedOf(input, evidence, request.request, input.decided.find(({ checked }) => checked.request === request.request)?.checked.action);
    if (!priced) continue;
    const lines = "variantId" in priced ? input.lines.filter((line) => line.variantId === priced.variantId)
      : input.lines.filter((line) => priced.productIds.includes(input.productIds.get(line.variantId)!) && fits(line.variantAttributes, priced.known));
    const [line] = [...lines].sort((a, b) => a.unitPrice.amount - b.unitPrice.amount);
    if (line) {
      if (asksLowerPrice(stated, quantity?.value ?? line.quantity, line.unitPrice)) return ok(true);
      continue;
    }
    if ("variantId" in priced) continue;
    const units = quantity?.value ?? priced.quantity ?? 1;
    const variants = evidence.products.filter(({ productId }) => priced.productIds.includes(productId))
      .flatMap((product) => product.variants.filter((variant) => fits(variant.variantAttributes, priced.known)).map(({ variantId }) => ({ variantId, productId: product.productId })));
    if (!variants.length) continue;
    const pricing = await deps.findVariantPricing(variants.map(({ variantId }) => variantId));
    if (!pricing.success) return pricing;
    const promotions = await deps.activePromotions([...new Set(variants.map(({ productId }) => productId))]);
    if (!promotions.success) return promotions;
    const cheapest = cheapestUnitPrice(variants.flatMap(({ variantId, productId }) => {
      const found = pricing.data.get(variantId);
      return found ? [{ pricing: found, promotions: promotions.data.get(productId) ?? [] }] : [];
    }), units);
    if (cheapest && asksLowerPrice(stated, units, cheapest)) return ok(true);
  }
  return ok(false);
}

/** The reading a turn keeps, built from the applied state inside the message's transaction. */
export async function buildReplyReading<E extends AppError>(input: BuildReplyReadingInput, deps: BuildReplyReadingDependencies<E>): Promise<Result<ReplyReading, E>> {
  const lowerPrice = await lowerPriceOf(input, deps);
  if (!lowerPrice.success) return lowerPrice;
  const taking = takingMaskOf(input.said, null);
  return ok({
    facts: replyFactsOf(input.said, input.photoAlone),
    intent: replyIntentOf(input.said),
    payment: input.payment,
    lowerPrice: lowerPrice.data,
    // What a taking read as data is never kept among the choices; with an invalid data block those words are unknown, so nothing is.
    unavailable: taking.withheld ? [] : unavailableChoices({ outcomes: input.outcomes, asked: askedOf(input), products: input.evidence?.products ?? [], photoAsked: input.photoAsked,
      addresses: [...input.said?.addresses.map(({ text }) => text) ?? [], ...taking.words] }),
  });
}
