import type { PickerProduct } from "@mobile/features/orders/domain/variant-choice";
import type { CoreMessageId } from "@mobile/features/whatsapp/domain/ids";

/** The open order, and its latest change, that the seller saw when choosing. */
export type SeenChanges = Readonly<{ orderId: string; seq: number }>;

/** The oldest product to resolve of a chat, with what is needed to resolve it. */
export type CurrentPending = Readonly<{
  id: string; messageId: CoreMessageId; revision: string;
  kind: "product" | "variant" | "unrecognized" | "unavailable";
  /** Only for `unavailable`. */
  name: string | null;
  options: readonly PickerProduct[];
  /** What the buyer already said, by attribute name. */
  known: Readonly<Record<string, string>>;
  quantity: number;
  askedByYoyos?: true | undefined;
  question: string;
  seen: SeenChanges | null;
}>;

export type UndoRefusal = "order_moved_on" | "later_change" | "would_empty" | "not_sold" | "discounts_cover_products";

/** What a person decided about a product to resolve. */
export type PendingResolution = Readonly<{
  id: string; messageId: CoreMessageId; byMe: boolean;
  /** Null when the product was declined. */
  added: Readonly<{ productName: string; values: readonly string[]; quantity: number; createdOrder: Readonly<{ id: string; number: number }> | null }> | null;
  undo: Readonly<{ kind: "available" }> | Readonly<{ kind: "refused"; reason: UndoRefusal }> | Readonly<{ kind: "none" }>;
}>;

export type ChatPendings = Readonly<{
  /** Every product to resolve, oldest first. */
  pendings: readonly Readonly<{ id: string; messageId: CoreMessageId }>[];
  current: CurrentPending | null;
  resolutions: readonly PendingResolution[];
}>;
