import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { ChatMessageId } from "@core/src/features/chats/domain/mobile-message";
import type { ChatMessageOutcomes } from "@core/src/features/orders/domain/chat-message-outcome";
import { isRecognized, pendingLife, type ChatPendings } from "@core/src/features/orders/domain/chat-pendings";
import type { ChatOrderTarget } from "@core/src/features/orders/domain/chat-order-target";
import type { ChatId } from "@core/src/features/orders/domain/message-order";
import type { OrderId } from "@core/src/features/orders/domain/order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { BuyerLanguage } from "@core/src/features/orders/domain/reader/refs";
import type { ReplyOrderLine, ReplyOrdersState, ReplyProductState, ReplyVariantName } from "@core/src/features/orders/domain/reply-state";
import { paymentStandingOf } from "@core/src/features/orders/domain/payment-standing";
import { parseStockQuantity } from "@core/src/features/orders/domain/stock-deduction";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { ProductForReading } from "@core/src/features/products/domain/reading-product";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";
import type { OrderClosing } from "@core/src/features/orders/domain/order-closing";
import { readPendingLifeFacts, type FindDocumentClosedOrderIds } from "@core/src/features/orders/application/pending-life-facts";

type Failure = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type ReadReplyStateDependencies = Readonly<{
  findOutcomes: (messageIds: readonly ChatMessageId[]) => Promise<Result<ReadonlyMap<ChatMessageId, ChatMessageOutcomes>, Failure>>;
  findOrderClosing: () => Promise<Result<OrderClosing, Failure>>;
  findDocumentClosedOrderIds: FindDocumentClosedOrderIds<Failure>;
  findChatOrderTarget: (chatId: ChatId, closing: OrderClosing) => Promise<Result<ChatOrderTarget, Failure>>;
  findChatPendings: (chatId: ChatId) => Promise<Result<ChatPendings, Failure>>;
  findChatOrdersOpenedSince: (chatId: ChatId, after: Date) => Promise<Result<readonly OrderAggregate[], Failure>>;
  findProductIdsOfVariants: (ids: readonly VariantId[]) => Promise<Result<ReadonlyMap<VariantId, ProductId>, Failure>>;
  findProducts: (ids: readonly ProductId[]) => Promise<Result<readonly ProductForReading[], Failure>>;
  /** The warehouse the order takes its stock from, or a new one of the chat would. */
  findWarehouse: (orderId: OrderId | null) => Promise<Result<WarehouseId, Failure>>;
  findVariantStock: (warehouseIds: readonly WarehouseId[], variantIds: readonly VariantId[]) => Promise<Result<ReadonlyMap<WarehouseId, ReadonlyMap<VariantId, unknown>>, Failure>>;
  findLink: (orderId: OrderId) => Promise<Result<string | null, Failure>>;
  findCountryLanguage: () => Promise<Result<BuyerLanguage, Failure>>;
  clock: () => Date;
  pendingTtlMs: number;
}>;

const variantsOf = (outcomes: Iterable<ChatMessageOutcomes>): readonly VariantId[] => [...outcomes].flatMap((list) => list.flatMap((outcome): VariantId[] => {
  if (outcome.kind === "added" || outcome.kind === "removed" || outcome.kind === "quantity_lowered" || outcome.kind === "quantity_changed") return [outcome.variantId];
  return outcome.kind === "variant_changed" ? [outcome.fromVariantId, outcome.toVariantId] : [];
}));

const productsNamed = (outcomes: Iterable<ChatMessageOutcomes>): readonly ProductId[] => [...outcomes].flatMap((list) => list.flatMap((outcome): readonly ProductId[] => {
  if (outcome.kind === "not_clear" || outcome.kind === "asked_variant_not_found") return outcome.productIds;
  return outcome.kind === "variant_missing" || outcome.kind === "variant_not_available" ? [outcome.productId] : [];
}));

/** What a reply can be about, read in one query of each kind however many lines and pendings the chat has. Writes nothing. */
export async function readReplyState(chatId: ChatId, messageIds: readonly ChatMessageId[], deps: ReadReplyStateDependencies): Promise<Result<ReplyOrdersState, Failure>> {
  const outcomes = await deps.findOutcomes(messageIds);
  if (!outcomes.success) return outcomes;
  const closing = await deps.findOrderClosing();
  if (!closing.success) return closing;
  const target = await deps.findChatOrderTarget(chatId, closing.data);
  if (!target.success) return target;
  const stored = await deps.findChatPendings(chatId);
  if (!stored.success) return stored;
  const orderless = stored.data.pendings.filter((pending) => !pending.order);
  const opened = orderless.length === 0 ? ok<readonly OrderAggregate[]>([])
    : await deps.findChatOrdersOpenedSince(chatId, new Date(Math.min(...orderless.map((pending) => pending.lastChangedAt.getTime()))));
  if (!opened.success) return opened;
  const facts = await readPendingLifeFacts(stored.data.pendings, target.data, opened.data, closing.data, deps.findDocumentClosedOrderIds);
  if (!facts.success) return facts;
  const { alive } = pendingLife(stored.data, facts.data, deps.clock(), deps.pendingTtlMs);
  const recognized = alive.filter(isRecognized).sort((one, other) => one.lastChangedAt.getTime() - other.lastChangedAt.getTime() || one.id.localeCompare(other.id));
  const order = target.data.kind === "open" ? target.data.order : null;

  const lineVariants = order?.items.map((item) => item.variantId) ?? [];
  const named = [...new Set([...variantsOf(outcomes.data.values()), ...lineVariants])];
  const owners = named.length === 0 ? ok<ReadonlyMap<VariantId, ProductId>>(new Map()) : await deps.findProductIdsOfVariants(named);
  if (!owners.success) return owners;
  const productIds = [...new Set([...owners.data.values(), ...productsNamed(outcomes.data.values()),
    ...recognized.flatMap((pending) => pending.subject.kind === "variant" ? [pending.subject.productId] : pending.subject.candidates)])];
  const read = productIds.length === 0 ? ok<readonly ProductForReading[]>([]) : await deps.findProducts(productIds);
  if (!read.success) return read;

  const warehouse = await deps.findWarehouse(order?.id ?? null);
  if (!warehouse.success) return warehouse;
  const variantIds = [...new Set([...lineVariants, ...read.data.flatMap((product) => product.variants.map((variant) => variant.variantId))])];
  const stock = variantIds.length === 0 ? ok(new Map<WarehouseId, ReadonlyMap<VariantId, unknown>>()) : await deps.findVariantStock([warehouse.data], variantIds);
  if (!stock.success) return stock;
  const quantities = new Map<VariantId, number>();
  for (const [variantId, raw] of stock.data.get(warehouse.data) ?? []) {
    const quantity = parseStockQuantity(raw);
    if (!quantity.success) return err(quantity.error);
    quantities.set(variantId, quantity.data);
  }

  const products = new Map(read.data.map((product): [ProductId, ReplyProductState] => [product.productId, { productId: product.productId, name: product.name,
    options: product.attributes, variants: product.variants.map((variant) => ({ variantId: variant.variantId, attributes: variant.variantAttributes, stock: quantities.get(variant.variantId) ?? 0 })) }]));
  /** The values of a variant in the order of the product's options. */
  const valuesOf = (productId: ProductId, attributes: Readonly<Record<string, string>>): readonly string[] => {
    const position = new Map((products.get(productId)?.options ?? []).map((option, index) => [option.name.toLowerCase(), index]));
    return Object.entries(attributes).sort(([one], [other]) => (position.get(one.toLowerCase()) ?? 0) - (position.get(other.toLowerCase()) ?? 0)).map(([, value]) => value);
  };
  const variants = new Map<VariantId, ReplyVariantName>();
  for (const product of read.data) for (const variant of product.variants) {
    variants.set(variant.variantId, { productId: product.productId, product: product.name, values: valuesOf(product.productId, variant.variantAttributes) });
  }
  const lines = order?.items.map((item): ReplyOrderLine => {
    const productId = owners.data.get(item.variantId)!;
    const name = { productId, product: item.productName, values: valuesOf(productId, item.variantAttributes) };
    variants.set(item.variantId, name);
    return { variantId: item.variantId, ...name, quantity: item.quantity, undeducted: item.quantity - item.stockDeductedQuantity, stock: quantities.get(item.variantId) ?? 0 };
  }) ?? [];

  const standing = order ? paymentStandingOf(order) : null;
  if (standing && !standing.success) return err({ code: "INVALID_STORED_DATA", message: standing.error.message });

  const link = order ? await deps.findLink(order.id) : ok(null);
  if (!link.success) return link;
  const countryLanguage = await deps.findCountryLanguage();
  if (!countryLanguage.success) return countryLanguage;
  return ok({
    outcomes: outcomes.data,
    order: order && standing ? { orderId: order.id, lines, total: order.total, confirmed: order.checkoutConfirmedAt !== null, standing: standing.data } : null,
    pendings: recognized.map((pending) => ({ id: pending.id, subject: pending.subject, known: pending.known, quantity: pending.quantity, refused: pending.refusedOptions !== undefined })),
    unrecognized: alive.length - recognized.length,
    products, variants, link: link.data, countryLanguage: countryLanguage.data,
  });
}
