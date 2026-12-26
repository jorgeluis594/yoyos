import type { BranchId } from "@core/src/features/branches/domain/branch";
import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import { buildCatalogOrder, cartPricesChanged, checkCartAvailability, priceCartLines, type CartLine, type CatalogPromotions, type LineIssue, type OfferedVariant } from "@core/src/features/orders/domain/catalog-order";
import type { OrderAggregate } from "@core/src/features/orders/domain/order-state-machine";
import type { CompanyId, OrderId, OrderItemId } from "@core/src/features/orders/domain/order";
import type { OrderNumber } from "@core/src/features/orders/domain/checkout";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";

export type CreateCatalogOrderInput = Readonly<{ id: OrderId; lines: readonly CartLine[] }>;
export type CatalogOrderAccess = Readonly<{ companyId: CompanyId }>;
export type CreateCatalogOrderError =
  | Readonly<{ code: "LINES_UNAVAILABLE"; message: string; issues: readonly LineIssue[] }>
  | Readonly<{ code: "PRICES_CHANGED" | "ORDER_ID_CONFLICT" | "ORDER_NUMBER_EXHAUSTED" | "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;
export type CreateCatalogOrderDependencies = Readonly<{
  transaction: <T>(companyId: CompanyId, work: () => Promise<Result<T, CreateCatalogOrderError>>) => Promise<Result<T, CreateCatalogOrderError>>;
  findOrder: (id: OrderId) => Promise<Result<OrderAggregate | null, CreateCatalogOrderError>>;
  findOfferedVariants: (ids: readonly VariantId[]) => Promise<Result<readonly OfferedVariant[], CreateCatalogOrderError>>;
  /** Discounts capability: the promotions active today for these products, in one read. */
  activePromotions: (productIds: readonly ProductId[]) => Promise<Result<CatalogPromotions, CreateCatalogOrderError>>;
  /** A catalog order has no person: it belongs to the main branch. */
  mainBranchId: (companyId: CompanyId) => Promise<Result<BranchId, CreateCatalogOrderError>>;
  allocateNumber: (companyId: CompanyId) => Promise<Result<OrderNumber, CreateCatalogOrderError>>;
  /** Fails with ORDER_ID_CONFLICT when the id is already stored, in this company or, invisible under RLS, in another one. */
  saveCatalogOrder: (order: OrderAggregate) => Promise<Result<null, CreateCatalogOrderError>>;
  newItemId: () => OrderItemId;
  clock: () => Date;
}>;

const conflict: CreateCatalogOrderError = { code: "ORDER_ID_CONFLICT", message: "Order id is already in use" };

/**
 * The same cart id returns the order it already created, with no price comparison: a changed price gives the cart a new id. A rejected cart,
 * also one that showed other prices, writes nothing and allocates no number.
 */
export async function createCatalogOrder(input: CreateCatalogOrderInput, access: CatalogOrderAccess, deps: CreateCatalogOrderDependencies): Promise<Result<OrderAggregate, CreateCatalogOrderError>> {
  const created = await deps.transaction(access.companyId, () => createInTransaction(input, access, deps));
  if (created.success || created.error.code !== "ORDER_ID_CONFLICT") return created;
  // A simultaneous Continuar with the same id won the insert; ours rolled back, number included.
  const stored = await deps.transaction(access.companyId, () => deps.findOrder(input.id));
  if (!stored.success) return stored;
  return stored.data?.fromCatalog ? ok(stored.data) : err(conflict);
}

async function createInTransaction(input: CreateCatalogOrderInput, access: CatalogOrderAccess, deps: CreateCatalogOrderDependencies): Promise<Result<OrderAggregate, CreateCatalogOrderError>> {
  const existing = await deps.findOrder(input.id);
  if (!existing.success) return existing;
  if (existing.data) return existing.data.fromCatalog ? ok(existing.data) : err(conflict);
  const branchId = await deps.mainBranchId(access.companyId);
  if (!branchId.success) return branchId;
  const variants = await deps.findOfferedVariants(input.lines.map((line) => line.variantId));
  if (!variants.success) return variants;
  const issues = checkCartAvailability(input.lines, variants.data);
  if (issues.length) return err({ code: "LINES_UNAVAILABLE", message: "Some cart lines are not available", issues });
  // Read before the number: allocating it locks the company's row until the commit.
  const promotions = await deps.activePromotions([...new Set(variants.data.map((variant) => variant.productId as ProductId))]);
  if (!promotions.success) return promotions;
  const lines = priceCartLines(input.lines, variants.data, promotions.data);
  if (cartPricesChanged(input.lines, lines)) return err({ code: "PRICES_CHANGED", message: "The cart showed other prices" });
  const number = await deps.allocateNumber(access.companyId);
  if (!number.success) return number;
  const built = buildCatalogOrder({ id: input.id, companyId: access.companyId, branchId: branchId.data, number: number.data, lines,
    itemIds: input.lines.map(() => deps.newItemId()), now: deps.clock() });
  if (!built.success) return err({ code: "INVALID_STORED_DATA", message: built.error.message });
  const saved = await deps.saveCatalogOrder(built.data);
  return saved.success ? built : saved;
}
