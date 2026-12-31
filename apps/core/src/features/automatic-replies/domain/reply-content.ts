import type { Money } from "@shared/money";
import type { UnavailableChoice } from "@core/src/features/orders/domain/reply-facts";
import type { ChatPendingId } from "@core/src/features/orders/domain/chat-message-outcome";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

/** A line of the order as a complete reply lists it: «1 × Polo básico · Negro · M». */
export type ReplyLine = Readonly<{ variantId: VariantId; product: string; values: readonly string[]; quantity: number }>;

export type ReplyQuestion =
  /** An option with empty `values` has too many to list, so only the option is asked. */
  | Readonly<{ kind: "options"; pendingId: ChatPendingId; quantity: number; product: string; known: Readonly<Record<string, string>>; options: readonly Readonly<{ name: string; values: readonly string[] }>[] }>
  | Readonly<{ kind: "which_product"; pendingId: ChatPendingId; products: readonly Readonly<{ productId: ProductId; name: string }>[] }>;

export type LinkPurpose = "confirm" | "pay" | "see";

export type ReplyContent = Readonly<{
  /** Of the fixed text: the country's with `otherLanguage`; without text, the buyer's last known, then the country's. */
  language: BuyerLanguage;
  changes: readonly (ReplyLine & Readonly<{ kind: "added" | "changed" | "removed" }>)[];
  unavailable: readonly (UnavailableChoice & Readonly<{ product: string | null }>)[];
  /** A product with options missing, or a doubtful one as the names of its candidates. */
  stillMissing: readonly (Readonly<{ product: string; options: readonly string[] }> | Readonly<{ candidates: readonly string[] }>)[];
  question: ReplyQuestion | null;
  complete: Readonly<{ orderId: OrderId; lines: readonly ReplyLine[]; total: Money; link: string;
    /** Only with a confirmed payment and no receipt to review. */ payment: Readonly<{ paid: Money; balance: Money }> | null;
    /** What the buyer is asked to do with the link. */ linkPurpose: LinkPurpose }> | null;
}>;
