import type { Currency } from "@shared/money";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { LastIncomingPhoto } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderItemId, PositiveInteger } from "@core/src/features/orders/domain/order";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { TagVocabularyEntry, TaxonomyId } from "@core/src/features/products/domain/product-tags";

import type { TakenWords } from "@core/src/features/orders/domain/taken-words";
import type { TakingDatum } from "@core/src/features/orders/domain/team-notice";
import type { Reception } from "@core/src/features/orders/domain/reception";
import type { BuyerLanguage, ContextMessageRef, ItemRef, PendingRef, ProductRef, QuoteId, RequestRef } from "@core/src/features/orders/domain/reader/refs";
import type { PhotoSearch, PhotoSearchProduct } from "@core/src/features/products/domain/photo-search";

export type { BuyerLanguage, ContextMessageRef, ItemRef, PendingRef, ProductRef, QuoteId, RequestRef };

/** `handover` is the extra call that reads a seller's message with the keyword. */
export type ReaderStage = "intent" | "extraction" | "resolution" | "reception" | "handover";
export type Reading = "primary" | "confirming";
export type ModelUsage = Readonly<{ inputTokens: number; cachedInputTokens: number; outputTokens: number; reasoningTokens: number }>;
/** What the trace stores for each stage call. It never carries prompt text. */
export type StageCall = Readonly<{ stage: ReaderStage; reading: Reading; provider: "openai" | "fake"; model: string; promptVersion: string;
  usage: ModelUsage | null; costUsd: number | null; durationMs: number; attempts: 1 | 2 }>;

export type Quote = Readonly<{ source: "current" } | { source: "context"; ref: ContextMessageRef }> & Readonly<{ text: string }>;
export type RequestKind = "add" | "remove" | "change_quantity" | "change_variant" | "complete_pending" | "decline"
  | "mention_price" | "ready" | "payment_request" | "not_allowed";
export type NoIntentReason = "greeting" | "thanks" | "question" | "payment_report" | "other";
/** What a message says about wanting its purchase billed to a business; anything but `no` counts as asked. */
export const invoiceRequestReadings = ["yes", "unsure", "no"] as const;
export type InvoiceRequestReading = (typeof invoiceRequestReadings)[number];
export type IntentReading = Readonly<{
  /** Whether the words could be about buying, price questions included; any doubt is true. Only a version that says so gives it: absent is false. */
  possiblePurchase?: boolean;
  /** Only the version with the reply facts gives it. */
  reply?: IntentReplyAnswer;
  /** Only the version that reads the data of an order taking gives it; `unavailable` is an invalid block, whose words are unknown. */
  taking?: TakenWords | "unavailable",
  /** Only the version with the reception block gives it: whether the buyer says they have the order. */
  reception?: Reception;
  /** Only the version with the invoice request block gives it. */
  invoiceRequested?: InvoiceRequestReading }> & (
  | Readonly<{ kind: "requests"; requests: readonly RequestIntent[]; language: BuyerLanguage; addresses: readonly AddressSpan[] }>
  | Readonly<{ kind: "no_intent"; reason: NoIntentReason; language: BuyerLanguage; addresses: readonly AddressSpan[] }>
  /** The message belongs to a conversation that is not about buying from the shop: it is silent, and stored apart from `no_intent`. */
  | Readonly<{ kind: "not_sales"; language: BuyerLanguage; addresses: readonly AddressSpan[] }>
  | Readonly<{ kind: "unsure"; language: BuyerLanguage; addresses: readonly AddressSpan[] }>);
/** What the appended block of the intent answer says, with any doubt as true; the pick is still unchecked. */
export type IntentReplyAnswer = Readonly<{
  facts: Readonly<{ otherLanguage: boolean; alsoForSeller: boolean; complaint: boolean; waitsForSeller: boolean }> | "unavailable";
  /** `request` is the 1-based position among the requests; `position` the line of the numbered list. */
  listChoice: Readonly<{ request: number; position: number; words: string }> | null;
}>;
export type RequestIntent = Readonly<{ id: RequestRef; kind: RequestKind; quote: Quote }>;
/** Only for messages marked unmasked. */
export type AddressSpan = Readonly<{ message: "current" | ContextMessageRef; text: string }>;

export type TargetReference =
  | Readonly<{ kind: "named"; words: Quote }>
  /** `named` null = the item was taken from context. */
  | Readonly<{ kind: "item"; ref: ItemRef; named: Quote | null }>
  | Readonly<{ kind: "pending"; ref: PendingRef; named: Quote | null }>
  | Readonly<{ kind: "photo_same_message" }>
  | Readonly<{ kind: "photo_just_sent" }>
  /** A product of a photo, by its reference; only a version that reads photo results gives it. */
  | Readonly<{ kind: "product"; ref: ProductRef }>
  | Readonly<{ kind: "context"; basis: "last_photo" | "mentioned_product" | "only_item"; ref: ContextMessageRef | ItemRef }>
  | Readonly<{ kind: "none" }>;
export type ExtractedValue = Readonly<{ attributeWords: Quote | null; valueWords: Quote }>;
export type ExtractedRequest = Readonly<{
  request: RequestRef; kind: RequestKind; target: TargetReference;
  values: readonly ExtractedValue[];
  quantity: Readonly<{ value: number; mode: "add" | "set" | "decrease"; quote: Quote }> | null;
  price: Readonly<{ amount: number; currency: "order" | "other"; basis: "unit" | "lot" | "not_explicit"; quote: Quote }> | null;
  changeVerb: Quote | null;
  /** The store tags the buyer's words for the product point at (taxonomy ids from the store vocabulary); empty for a version that reads no tags. */
  tags?: readonly TaxonomyId[];
}>;
/** `price` is the price the request states, so that the resolution can tell products apart by it; `units` is the quantity the request states (1 when none). */
export type MentionPrice = Readonly<{ amount: number; units: number; basis: "unit" | "lot" | "not_explicit" }>;
/**
 * `candidateIds` are the products the mention may be resolved to (from `assembleCandidates`); absent means any candidate listed with it.
 * `nameMatchedIds` are the candidates whose name matched words of the mention (the rest came only by tags); absent for a mention that was not searched.
 * `valuesOnly` marks a request that names no product by words but carries values: its target already fixes the candidates, and `words` repeats its first value words.
 * `fixed` marks a request that quotes a name for an order line or a pending: the target fixes the candidates, `words` is that quote and the resolution says whether it names one of them.
 */
export type ProductMention = Readonly<{ request: RequestRef; words: Quote; values: ExtractedRequest["values"]; tagIds?: readonly TaxonomyId[]; candidateIds?: readonly ProductId[]; nameMatchedIds?: readonly ProductId[]; valuesOnly?: boolean; fixed?: boolean; price?: MentionPrice;
  /** One asked value of the photo on one product: an answer of none means the words are not of that product. */
  asked?: true }>;
/** A buyer's value words mapped to a catalog value. */
export type ResolvedValue = Readonly<{ attribute: string; value: string; quote: Quote }>;
/** Value words that fit no value of the product. `attribute` is the option they are a value of (null: the product has none); absent from a version that does not say. */
export type UnmatchedValue = Quote & Readonly<{ attribute?: string | null }>;
export type ProductResolution =
  /** `unmatched` are the buyer's value words that fit no value of the product: the checks then report the value as not available instead of missing. */
  | Readonly<{ request: RequestRef; kind: "chosen"; productId: ProductId; values: readonly ResolvedValue[]; unmatched?: readonly UnmatchedValue[];
    /** False for a fixed mention whose words only point at the product (a pronoun, a demonstrative): its values still map, but the words do not name it. */
    namesProduct?: false }>
  /** Two to four products. `values` are the ones every candidate offers. */
  | Readonly<{ request: RequestRef; kind: "between"; productIds: readonly ProductId[]; values?: readonly ResolvedValue[];
    /** False for a fixed mention whose words only point at its candidates: it never counts as naming a line or pending. */
    namesProduct?: false }>
  | Readonly<{ request: RequestRef; kind: "none" }>;

/** A product of a photo as the stages read it: its reference and its current name in the catalog, never its identifier. */
export type NamedPhotoProduct = Readonly<{ ref: ProductRef; productId: ProductId; name: string }>;
/** What an earlier photo of the recent chat showed. */
export type ContextPhoto = Readonly<Pick<PhotoSearch, "seen" | "askedValues"> & { products: readonly NamedPhotoProduct[] }>;

export type ReadingPhotoProduct = NamedPhotoProduct & Pick<PhotoSearchProduct, "role" | "shows">;
/** What the search of this message's photo answered. */
export type ReadingPhoto = Readonly<Pick<PhotoSearch, "result" | "seen" | "askedValues"> & { products: readonly ReadingPhotoProduct[] }>;

/** What the three stages read: built by code from a bounded context, rendered into prompts by infrastructure. */
export type ReadingContextMessage = Readonly<{ ref: ContextMessageRef; direction: "incoming" | "outgoing"; kind: string; text: string | null; sentAt: Date;
  /** True once a mask is stored for the message; while it is false the intent stage reports the message's address spans. */
  masked: boolean;
  /** What the search of this message's photo answered; absent for a text and for a photo without a stored search. */
  photo?: ContextPhoto }>;
export type ReadingItem = Readonly<{ ref: ItemRef; itemId: OrderItemId; productId: ProductId | null; variantId: VariantId; productName: string;
  variantAttributes: Readonly<Record<string, string>>; quantity: PositiveInteger }>;
export type ReadingPending = Readonly<{ ref: PendingRef; pendingId: ChatPendingId; productIds: readonly ProductId[]; known: Readonly<Record<string, string>>;
  quantity: PositiveInteger; doubtful: boolean;
  /** The names of the pending's products (catalog data the stages read), in `productIds` order; absent when the catalog could not name them. */
  productNames?: readonly string[];
  /** For a pending on one product: each attribute its known values leave open, with the sellable values that fit what is known. */
  missing?: readonly Readonly<{ name: string; values: readonly string[] }>[] }>;
/** A pending that ended before this message was read (its order closed or it expired): listed so a detail that would have completed it is not read as nothing. */
export type ReadingEndedPending = Readonly<{ ref: PendingRef; pendingId: ChatPendingId; productIds: readonly ProductId[]; known: Readonly<Record<string, string>>;
  quantity: PositiveInteger; productNames?: readonly string[]; ended: "order_closed" | "expired" }>;
export type ReadingInput = Readonly<{
  current: Readonly<{ messageId: ChatMessageId; kind: string; text: string }>;
  context: readonly ReadingContextMessage[];
  items: readonly ReadingItem[];
  pendings: readonly ReadingPending[];
  /** The pendings that ended before this message, numbered after the alive ones; a request on one is never applied. */
  endedPendings?: readonly ReadingEndedPending[];
  photoMemory: LastIncomingPhoto | null;
  /** The photo of this message, when it has one. */
  photo: ReadingPhoto | null;
  /** The currency of the shop's prices (from the company's country); the extraction names it to the model so that a price in it counts as the order's. */
  currency?: Currency;
  /** The tags of the store's offered products, absent when empty. The intent reads its categories as what the shop sells; the extraction lists it to the model as refs T1..., which the parser maps back to ids. */
  tagVocabulary?: readonly TagVocabularyEntry[];
  /** Present only when the message is read with automatic replies on; `list` is the numbered list of products Yoyos last sent. */
  reply?: Readonly<{ list: readonly string[] | null }>;
  /** Present only while Yoyos takes the order of the chat; `asked` is the data its last message asked for. */
  taking?: Readonly<{ asked: readonly TakingDatum[] }>;
  /** Present only when the chat has an order that waits for delivery: the intent stage then says whether the buyer has it. */
  awaitsDelivery?: true;
  /** Present only while the business issues its documents by itself: the intent stage then says whether a business one is asked. */
  asksInvoice?: true;
}>;

/** What the handover stage reads: the seller's message, the purchase and the messages around it. Only the buyer's ones give data. */
export type HandoverInput = Readonly<{
  sellerText: string;
  purchase: Readonly<{ products: readonly string[]; lacking: readonly string[] }>;
  context: readonly Readonly<{ from: "buyer" | "store"; text: string }>[];
}>;
/** `language`: the buyer's; null when their messages do not tell or it is one Yoyos does not write. */
export type HandoverReading = Readonly<{ handsOver: "yes" | "no" | "unsure"; language: BuyerLanguage | null; words: TakenWords | "unavailable" }>;

/** Whether the message or one of its context has what a photo search answered: only then do the prompt versions that read it apply. */
export const hasPhotoResult = (input: ReadingInput): boolean => input.photo !== null || input.context.some((message) => message.photo !== undefined);
