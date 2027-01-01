import type { OrderId } from "@core/src/features/orders/domain/order";
import type { ProductId } from "@core/src/features/products/domain/product";

/** What a handover is about: the open order of the chat, else its pendings, else its latest closed order. */
export type TakingPurchase = Readonly<{
  /** Null while there is no order. */
  orderId: OrderId | null;
  closed: boolean;
  /** A payment of the order, confirmed or under review. */
  hasPayment: boolean;
  /** Product names, for the handover reading. */
  products: readonly string[];
  /** Products that still lack an option. */
  lacking: readonly string[];
  /** Whether one product is known, with or without all its options. */
  hasClearProduct: boolean;
  /** A product the takings do not ask about: one not recognized, or a second doubtful one. */
  leftOut: boolean;
  /** The first product without stock for what was asked. */
  withoutStock: ProductId | null;
  /** When the purchase started, set only when the chat had another order since the asked time. */
  since: Date | null;
}>;
