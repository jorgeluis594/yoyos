import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { FreeDeliveryTerms, Promotion } from "@shared/discounts";
import type { VariantPricing } from "@shared/volume-prices";
import type { ActiveDiscountsError } from "@core/src/features/discounts/reads-composition";
import { linesToPrice, priceAppliedLines, productsToPromote, withOrder, type AppliedChatActions, type ChatOrderTarget, type PricedChatActions } from "@core/src/features/orders/domain/chat-order";
import { settleMessageDiscounts, type DiscountsBefore } from "@core/src/features/orders/domain/message-discounts";
import type { OrderChatSource } from "@core/src/features/orders/domain/message-order";
import type { OrderItemId } from "@core/src/features/orders/domain/order";
import type { OrderItemChanges } from "@core/src/features/orders/domain/order-edit";
import { deliveryPaymentOf, type OrderAggregate, type OrderDomainError } from "@core/src/features/orders/domain/order-state-machine";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

type PersistenceError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE"; message: string }>;
type InvalidStoredData = Readonly<{ code: "INVALID_STORED_DATA"; message: string }>;
type SellerUnavailable = Readonly<{ code: "SELLER_UNAVAILABLE"; message: string }>;
export type WriteChatOrderError = ActiveDiscountsError | PersistenceError | InvalidStoredData | OrderDomainError;

/** What pricing and saving a chat order needs; a buyer message and a seller's choice share it. */
export type WriteChatOrderDependencies = Readonly<{
  /** Sale price and tiers of the lines a message adds or changes, read once under the lock. */
  findVariantPricing: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, VariantPricing>, PersistenceError | InvalidStoredData>>;
  /** Discounts capabilities, joined to the transaction: promotions of the products brought in and the free deliveries the delivery can get. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<ReadonlyMap<ProductId, readonly Promotion[]>, ActiveDiscountsError>>;
  activeFreeDeliveries: () => Promise<Result<readonly FreeDeliveryTerms[], ActiveDiscountsError>>;
  newItemId: () => OrderItemId;
  saveNewOrder: (order: OrderAggregate, link: OrderChatSource) => Promise<Result<null, PersistenceError | SellerUnavailable>>;
  saveItemChanges: (order: OrderAggregate, changes: OrderItemChanges) => Promise<Result<null, PersistenceError>>;
}>;

export type WrittenChatOrder = Readonly<{ applied: AppliedChatActions; repricedLines: number;
  /** The discounts the change removed, to restore them on undo. */
  removed: DiscountsBefore | null }>;

/** Prices the lines the applied actions touched and removes the discounts the changed order can no longer carry. Nothing is saved. */
export async function writeChatOrder(before: ChatOrderTarget, applied: AppliedChatActions, read: ReadonlyMap<VariantId, VariantPricing>,
  deps: WriteChatOrderDependencies): Promise<Result<WrittenChatOrder, WriteChatOrderError>> {
  const priced = await priceTouchedLines(before, applied, read, deps);
  if (!priced.success) return priced;
  const settled = await settleDiscounts(before, priced.data.applied, deps);
  return settled.success ? ok({ ...settled.data, repricedLines: priced.data.repricedLines }) : settled;
}

/** Inserts the order the actions created, or saves the lines of the one they changed. */
export async function saveChatOrder(input: Readonly<{ createdOrder: OrderAggregate | null; link: OrderChatSource | null; changedOrder: OrderAggregate | null; changes: OrderItemChanges }>,
  deps: Pick<WriteChatOrderDependencies, "saveNewOrder" | "saveItemChanges">): Promise<Result<null, PersistenceError | SellerUnavailable>> {
  if (input.createdOrder && input.link) return deps.saveNewOrder(input.createdOrder, input.link);
  return input.changedOrder ? deps.saveItemChanges(input.changedOrder, input.changes) : ok(null);
}

/**
 * Reprices the lines the actions added or whose quantity they changed, with the pricing already read for variant changes and one read for the rest, and gives the
 * lines of products new to the order their active promotions. A new line whose variant vanished is retried by the handler.
 */
async function priceTouchedLines(before: ChatOrderTarget, applied: AppliedChatActions, read: ReadonlyMap<VariantId, VariantPricing>, deps: WriteChatOrderDependencies): Promise<Result<PricedChatActions, WriteChatOrderError>> {
  const ids = linesToPrice(before, applied);
  if (ids.length === 0) return ok({ applied, repricedLines: 0 });
  const rest = await readPricing(ids.filter((id) => !read.has(id)), deps);
  if (!rest.success) return rest;
  const products = productsToPromote(before, applied);
  const promotions = products.length > 0 ? await deps.activePromotions(products) : ok<ReadonlyMap<ProductId, readonly Promotion[]>>(new Map());
  if (!promotions.success) return promotions;
  const priced = priceAppliedLines(before, applied, new Map([...read, ...rest.data]), deps.newItemId, promotions.data);
  if (priced.success) return priced;
  return err(priced.error.code === "VARIANT_NOT_FOUND" ? { code: "PERSISTENCE_UNAVAILABLE", message: "A variant vanished before the message was applied" } : priced.error);
}

export const readPricing = async (ids: readonly VariantId[], deps: Pick<WriteChatOrderDependencies, "findVariantPricing">) =>
  ids.length > 0 ? deps.findVariantPricing(ids) : ok<ReadonlyMap<VariantId, VariantPricing>>(new Map());

/** Whether a line was added or removed, or changed its variant, quantity or price. Noting a mentioned price changes none. */
function changesLines(order: OrderAggregate, changes: AppliedChatActions["changes"]): boolean {
  const stored = new Map(order.items.map((item) => [item.id, item]));
  return changes.added.length + changes.removedItemIds.length > 0 || changes.updated.some((item) => {
    const was = stored.get(item.id);
    return was?.variantId !== item.variantId || was.quantity !== item.quantity || was.unitPrice.amount !== item.unitPrice.amount;
  });
}

/** Removes what the changed order can no longer carry of its discounts. A new order has none a person gave. */
async function settleDiscounts(before: ChatOrderTarget, applied: AppliedChatActions, deps: WriteChatOrderDependencies):
  Promise<Result<Readonly<{ applied: AppliedChatActions; removed: DiscountsBefore | null }>, WriteChatOrderError>> {
  if (before.kind !== "open" || applied.target.kind !== "open" || !changesLines(before.order, applied.changes)) return ok({ applied, removed: null });
  const { order } = applied.target;
  const coverable = deliveryPaymentOf(order.delivery) === "prepaid" && (order.deliveryCost?.amount ?? 0) > 0;
  const offers = coverable ? await deps.activeFreeDeliveries() : ok<readonly FreeDeliveryTerms[]>([]);
  if (!offers.success) return offers;
  const settled = settleMessageDiscounts(before.order, order, offers.data);
  if (!settled.success) return settled;
  return ok({ applied: withOrder(applied, settled.data.order), removed: settled.data.removed });
}
