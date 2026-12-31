import type { Money } from "@shared/money";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import type { ChatPendingId, RecognizedSubject } from "@core/src/features/orders/domain/chat-pendings";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { PaymentStanding } from "@core/src/features/orders/domain/payment-standing";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** A line of the open order with the units its warehouse has of the variant. */
export type ReplyOrderLine = Readonly<{ variantId: VariantId; productId: ProductId; product: string; values: readonly string[]; quantity: number;
  /** The units not taken from stock yet: the only ones that can be short. */ undeducted: number; stock: number }>;
export type ReplyOrderState = Readonly<{ orderId: OrderId; lines: readonly ReplyOrderLine[]; total: Money;
  /** The buyer already confirmed it. */ confirmed: boolean; standing: PaymentStanding }>;
/** A product on sale: its options and values in the store's order, and the stock of each of its variants. A hidden one has neither. */
export type ReplyProductState = Readonly<{
  productId: ProductId; name: string;
  options: readonly Readonly<{ name: string; values: readonly string[] }>[];
  variants: readonly Readonly<{ variantId: VariantId; attributes: Readonly<Record<string, string>>; stock: number }>[];
}>;
export type ReplyPendingState = Readonly<{ id: ChatPendingId; subject: RecognizedSubject; known: Readonly<Record<string, string>>; quantity: number;
  /** A value the buyer asked of it is not sold, so no other one is asked. */ refused: boolean }>;
export type ReplyVariantName = Readonly<{ productId: ProductId; product: string; values: readonly string[] }>;

export type ReplyOrdersState = Readonly<{
  outcomes: ReadonlyMap<ChatMessageId, ChatMessageOutcomes>;
  order: ReplyOrderState | null;
  /** Alive and recognized, oldest change first. */
  pendings: readonly ReplyPendingState[];
  /** Alive products core does not recognize. */
  unrecognized: number;
  /** The products of the lines, the pendings and what the outcomes name. */
  products: ReadonlyMap<ProductId, ReplyProductState>;
  /** The variants the outcomes name, for the changes to tell. */
  variants: ReadonlyMap<VariantId, ReplyVariantName>;
  /** Null while the store has no link. */
  link: string | null;
  countryLanguage: BuyerLanguage;
}>;
