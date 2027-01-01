import { err, ok } from "@shared/functional";
import type { Result } from "@shared/result";
import type { CompanyId, UserId } from "@shared/identity";
import type { OrderId } from "@core/src/features/orders";
import { personName } from "@core/src/features/users/person-name-composition";
import type { ProductAccess } from "@core/src/features/products/application/repository";
import type { ProductId, VariantId } from "@core/src/features/products/domain/product";
import type { StockMovementId, StockMovementKind } from "@core/src/features/products/domain/stock-movement";
import type { WarehouseId } from "@core/src/features/products/domain/warehouse";

export type MovementVariant = Readonly<{ id: VariantId; productId: ProductId; productName: string; optionValues: readonly string[]; status: string; productHidden: boolean }>;
export type StoredMovementRow = Readonly<{
  id: StockMovementId; createdAt: Date; kind: StockMovementKind; variant: MovementVariant; quantity: number; resultingStock: number;
  orderId: OrderId | null; userId: UserId | null; note: string | null; warehouseId: WarehouseId;
}>;
export type MovementCriteria = Readonly<{ variantId: VariantId | null; kind: StockMovementKind | null; page: number; pageSize: number }>;
export type OrderSource = "catalog" | "whatsapp" | "manual" | "in_store";
export type OrderReference = Readonly<{ number: number; source: OrderSource; sellerId: UserId | null }>;

export type ListStockMovementsInput = Readonly<{ variantId: VariantId | null; kind: StockMovementKind | null; page: number }>;
export type ListStockMovementsError = Readonly<{ code: "PERSISTENCE_UNAVAILABLE" | "INVALID_STORED_DATA"; message: string }>;

export type MovementActor = Readonly<{ kind: "user"; userId: UserId; name: string }> | Readonly<{ kind: "deleted_account" }> | Readonly<{ kind: "customer" }> | Readonly<{ kind: "none" }>;
export type StockMovementView = Readonly<{
  id: StockMovementId; createdAt: Date; kind: StockMovementKind; saleOrigin: OrderSource | null; variant: MovementVariant;
  quantity: number; resultingStock: number; note: string | null; actor: MovementActor; order: Readonly<{ id: OrderId; number: number }> | null;
  /** The resulting stock is this warehouse's. */
  warehouseId: WarehouseId;
}>;
export type StockMovementPage = Readonly<{ items: readonly StockMovementView[]; page: number; pageSize: number; total: number; variant: MovementVariant | null }>;

export type ListStockMovementsDependencies = Readonly<{
  /** Movements per page; the composition reads it from the shared contract. */
  pageSize: number;
  /** One read snapshot: the page, the total of the filter, and the filtered variant (null without a filter or when it does not exist). */
  readMovementPage: (criteria: MovementCriteria, companyId: CompanyId) => Promise<Result<Readonly<{ rows: readonly StoredMovementRow[]; total: number; variant: MovementVariant | null }>, ListStockMovementsError>>;
  findOrderReferences: (orderIds: readonly OrderId[]) => Promise<Result<ReadonlyMap<OrderId, OrderReference>, ListStockMovementsError>>;
  findUserNames: (userIds: readonly UserId[]) => Promise<Result<ReadonlyMap<UserId, string>, ListStockMovementsError>>;
}>;

/** A manual or in-store sale was typed by the business; a catalog or WhatsApp one by its buyer. */
const typedBySeller = (order: OrderReference) => order.source === "manual" || order.source === "in_store";

/**
 * Who is shown for a movement: a sale shows the order's seller when the seller typed it and «Cliente» when the buyer did; an order edit without a user
 * came from a buyer's message and shows «Cliente»; other kinds show the user who acted.
 */
export function describeMovementActor(row: Pick<StoredMovementRow, "kind" | "userId">, order: OrderReference | undefined, names: ReadonlyMap<UserId, string>): MovementActor {
  const user = (userId: UserId | null): MovementActor => {
    const name = userId ? names.get(userId) : undefined;
    if (!userId || name === undefined) return { kind: "none" };
    const person = personName(name);
    return person.kind === "known" ? { kind: "user", userId, name: person.name } : { kind: "deleted_account" };
  };
  if (row.kind === "order_edit" && row.userId === null) return { kind: "customer" };
  if (row.kind !== "sale") return user(row.userId);
  if (!order) return { kind: "none" };
  return typedBySeller(order) ? user(order.sellerId) : { kind: "customer" };
}

export async function listStockMovements(input: ListStockMovementsInput, access: ProductAccess, deps: ListStockMovementsDependencies): Promise<Result<StockMovementPage, ListStockMovementsError>> {
  const read = await deps.readMovementPage({ ...input, pageSize: deps.pageSize }, access.companyId);
  if (!read.success) return read;
  const orderIds = [...new Set(read.data.rows.flatMap((row) => row.orderId ? [row.orderId] : []))];
  const orders = orderIds.length > 0 ? await deps.findOrderReferences(orderIds) : ok<ReadonlyMap<OrderId, OrderReference>>(new Map());
  if (!orders.success) return orders;
  const userIds = new Set<UserId>();
  for (const row of read.data.rows) {
    if (row.kind !== "sale" && row.userId) userIds.add(row.userId);
    const order = row.orderId ? orders.data.get(row.orderId) : undefined;
    if (row.kind === "sale" && order && typedBySeller(order) && order.sellerId) userIds.add(order.sellerId);
  }
  const names = userIds.size > 0 ? await deps.findUserNames([...userIds]) : ok<ReadonlyMap<UserId, string>>(new Map());
  if (!names.success) return names;
  const items = read.data.rows.map((row): StockMovementView => {
    const order = row.orderId ? orders.data.get(row.orderId) : undefined;
    const actor = describeMovementActor(row, order, names.data);
    return { id: row.id, createdAt: row.createdAt, kind: row.kind, saleOrigin: row.kind === "sale" && order ? order.source : null, variant: row.variant,
      quantity: row.quantity, resultingStock: row.resultingStock, note: row.note, warehouseId: row.warehouseId, actor, order: row.orderId && order ? { id: row.orderId, number: order.number } : null };
  });
  if (items.some((item, index) => item.actor.kind === "none" && read.data.rows[index]!.kind !== "sale" && read.data.rows[index]!.userId))
    return err({ code: "INVALID_STORED_DATA", message: "A movement's user is missing" });
  return ok({ items, page: input.page, pageSize: deps.pageSize, total: read.data.total, variant: read.data.variant });
}
